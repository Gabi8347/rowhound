// One database session in its own Worker, as Rowhound runs each editor tab (#6).
// The main thread sends commands; every reply carries what happened and how long it took.
import { Database as SqliteDatabase } from "bun:sqlite";
import { Database as ZovaDatabase } from "zova-js";

declare const self: Worker;

type Engine = "sqlite" | "zova";

interface Conn {
  exec(sql: string): void;
  close(): void;
}

let conn: Conn | null = null;

function open(engine: Engine, path: string, busyTimeoutMs: number): Conn {
  if (engine === "sqlite") {
    const db = new SqliteDatabase(path);
    db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    return { exec: (sql) => db.exec(sql), close: () => db.close() };
  }
  const db = ZovaDatabase.open(path, { busyTimeoutMs });
  return { exec: (sql) => db.exec(sql), close: () => db.close() };
}

function errorInfo(e: unknown) {
  const err = e as { code?: unknown; errno?: unknown; status?: unknown; name?: string; message?: string };
  return {
    name: err.name,
    code: err.code === undefined ? undefined : String(err.code),
    errno: err.errno === undefined ? err.status : err.errno,
    message: err.message,
  };
}

self.onmessage = (event: MessageEvent) => {
  const { id, op, engine, path, busyTimeoutMs, sql } = event.data;
  const started = performance.now();
  try {
    if (op === "open") conn = open(engine, path, busyTimeoutMs);
    else if (op === "exec") conn?.exec(sql);
    else if (op === "close") {
      conn?.close();
      conn = null;
    }
    self.postMessage({ id, ok: true, ms: Math.round(performance.now() - started) });
  } catch (e) {
    self.postMessage({ id, ok: false, ms: Math.round(performance.now() - started), error: errorInfo(e) });
  }
};
