// Spike #6: two sessions on one SQLite or Zova file.
//
// Session A and session B each run in their own Worker on the same file. A opens a write transaction and holds it;
// B then reads, then tries to write with a busy timeout. Run for SQLite (bun:sqlite) and Zova (zova-js), in
// rollback-journal (`delete`) and WAL mode, and once more with A committing before B's timeout runs out.
//
//   bun spike.ts            prints a table and writes results-<platform>.json
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database as SqliteDatabase } from "bun:sqlite";
import { Database as ZovaDatabase } from "zova-js";

type Engine = "sqlite" | "zova";
type Mode = "delete" | "wal";

interface Reply {
  ok: boolean;
  ms: number;
  error?: { name?: string; code?: string; errno?: unknown; message?: string };
}

const BUSY_TIMEOUT_MS = 1000;

class Session {
  private worker = new Worker(new URL("./session.ts", import.meta.url));
  private next = 0;
  private waiting = new Map<number, (r: Reply) => void>();
  constructor() {
    this.worker.onmessage = (e: MessageEvent) => {
      this.waiting.get(e.data.id)?.(e.data);
      this.waiting.delete(e.data.id);
    };
  }
  send(msg: Record<string, unknown>): Promise<Reply> {
    const id = this.next++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.worker.postMessage({ id, ...msg });
    });
  }
  terminate() {
    this.worker.terminate();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function createFile(engine: Engine, mode: Mode, path: string) {
  if (engine === "sqlite") {
    const db = new SqliteDatabase(path, { create: true });
    db.exec(`PRAGMA journal_mode = ${mode}`);
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    db.exec("INSERT INTO t (v) VALUES ('seed')");
    db.close();
    return;
  }
  const db = ZovaDatabase.create(path);
  db.setJournalMode(mode);
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
  db.exec("INSERT INTO t (v) VALUES ('seed')");
  db.close();
}

const show = (r: Reply) => (r.ok ? `ok after ${r.ms} ms` : `${r.error?.code ?? r.error?.name} after ${r.ms} ms`);

/** A holds a write transaction; B reads, then writes. `releaseAfterMs` set: A commits that long after B starts writing. */
async function scenario(engine: Engine, mode: Mode, releaseAfterMs: number | null) {
  const dir = mkdtempSync(join(tmpdir(), "rowhound-spike6-"));
  const path = join(dir, engine === "sqlite" ? "test.sqlite" : "test.zova");
  createFile(engine, mode, path);
  const a = new Session();
  const b = new Session();
  try {
    await a.send({ op: "open", engine, path, busyTimeoutMs: BUSY_TIMEOUT_MS });
    await b.send({ op: "open", engine, path, busyTimeoutMs: BUSY_TIMEOUT_MS });
    const aBegin = await a.send({ op: "exec", sql: "BEGIN IMMEDIATE; INSERT INTO t (v) VALUES ('from A');" });
    const read = await b.send({ op: "exec", sql: "SELECT count(*) FROM t" });
    const writing = b.send({ op: "exec", sql: "INSERT INTO t (v) VALUES ('from B')" });
    let aCommit: Reply | null = null;
    if (releaseAfterMs !== null) {
      await sleep(releaseAfterMs);
      aCommit = await a.send({ op: "exec", sql: "COMMIT" });
    }
    const write = await writing;
    if (aCommit === null) aCommit = await a.send({ op: "exec", sql: "COMMIT" });
    await a.send({ op: "close" });
    await b.send({ op: "close" });
    return {
      engine,
      mode,
      a_releases: releaseAfterMs === null ? "never (holds)" : `after ${releaseAfterMs} ms`,
      a_begin: show(aBegin),
      b_read: show(read),
      b_write: show(write),
      a_commit: show(aCommit),
      b_write_error: write.error ?? null,
    };
  } finally {
    a.terminate();
    b.terminate();
    await sleep(50);
    rmSync(dir, { recursive: true, force: true });
  }
}

const results = [];
for (const engine of ["sqlite", "zova"] as const) {
  for (const mode of ["delete", "wal"] as const) {
    results.push(await scenario(engine, mode, null));
    results.push(await scenario(engine, mode, 300));
  }
}

const platform = `${process.platform}-${process.arch}`;
console.log(`platform ${platform}, Bun ${Bun.version}, busy timeout ${BUSY_TIMEOUT_MS} ms`);
console.table(results.map(({ b_write_error, ...r }) => r));
for (const r of results) {
  if (r.b_write_error) console.log(`${r.engine}/${r.mode}: B's write error:`, JSON.stringify(r.b_write_error));
}
writeFileSync(
  join(import.meta.dir, `results-${platform}.json`),
  `${JSON.stringify({ platform, bun: Bun.version, busy_timeout_ms: BUSY_TIMEOUT_MS, results }, null, 2)}\n`,
);
process.exit(0);
