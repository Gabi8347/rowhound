# Spike #6: two sessions on one SQLite or Zova file

Each editor tab gets its own session in its own Worker. This spike checks what
happens when two of them write to the same file.

## What it does

`spike.ts` starts two Workers (`session.ts`), A and B, on the same file. Each
opens its own connection with a 1000 ms busy timeout:

- SQLite through `bun:sqlite`, with `PRAGMA busy_timeout`;
- Zova through `zova-js` 1.6.0, with `busyTimeoutMs`.

Then:

1. A runs `BEGIN IMMEDIATE` and an `INSERT`, and keeps the transaction open.
2. B reads (`SELECT count(*)`).
3. B writes (`INSERT`).
4. A commits: either only after B's write returns ("never"), or 300 ms after
   B starts writing.

The spike runs this for both engines, in rollback-journal (`delete`) and WAL
mode.

```sh
cd spikes/two-sessions
bun install
bun spike.ts        # prints a table and writes results-<platform>.json
```

## Results

Bun 1.4.5. The raw numbers are in `results-win32-x64.json` and
`results-linux-x64.json`.

| Engine | Mode | A commits | B reads | B writes: Windows x64 | B writes: Linux x64 |
|---|---|---|---|---|---|
| SQLite | delete | never | ok | `SQLITE_BUSY` after 1178 ms | `SQLITE_BUSY` after 1003 ms |
| SQLite | delete | after 300 ms | ok | ok after 326 ms | ok after 348 ms |
| SQLite | wal | never | ok | `SQLITE_BUSY` after 1171 ms | `SQLITE_BUSY` after 1002 ms |
| SQLite | wal | after 300 ms | ok | ok after 319 ms | ok after 341 ms |
| Zova | delete | never | ok | `ZOVA_BUSY` after 1179 ms | `ZOVA_BUSY` after 1003 ms |
| Zova | delete | after 300 ms | ok | ok after 327 ms | ok after 348 ms |
| Zova | wal | never | ok | `ZOVA_BUSY` after 1158 ms | `ZOVA_BUSY` after 1003 ms |
| Zova | wal | after 300 ms | ok | ok after 329 ms | ok after 345 ms |

The errors B gets:

- SQLite: `SQLiteError`, `code: "SQLITE_BUSY"`, `errno: 5`, "database is locked".
- Zova: `ZovaError`, `code: "ZOVA_BUSY"`, `status: 10`, "ZOVA_BUSY: database is locked".

What the results show:

- **Both engines behave the same on both platforms.** While A holds a write
  transaction, B's write waits for its busy timeout and then fails with
  `busy`. If A commits before the timeout runs out, B's write goes through.
- **B can still read**, in both modes, while A holds the write lock.
- **On Windows the wait runs over by about 160–180 ms**: about 1170 ms for a
  1000 ms timeout, against about 1003 ms on Linux.

## Not covered

- macOS: not run. I don't have a Mac.
- Linux ran in Docker (`oven/bun:1.4.5`, overlay filesystem), not on a Linux
  desktop.
- This is plain `bun spike.ts`, not a `bun build --compile` executable (that is
  #3).
