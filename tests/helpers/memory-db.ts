/**
 * A stand-in for the Cloudflare D1 database the visit counter uses, backed by
 * the SQLite that ships with Node. Same SQL, same answers, in memory.
 */
import type { Database, Statement } from "../../src/server/visits.ts";

interface Sqlite {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      run(...values: unknown[]): { changes: number | bigint };
      all(...values: unknown[]): Record<string, unknown>[];
    };
  };
}

/** A statement that can also be run on the spot, which is how a group runs its statements. */
type Immediate = Statement & { now(): { meta: { changes: number } } };

export function memoryDb(): Database & {
  rows(sql: string): Record<string, unknown>[];
  failing: boolean;
  failBatch: number | null;
  failOn: string | null;
} {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as unknown as Sqlite;
  const raw = new DatabaseSync(":memory:");
  const db = {
    /** Set to make every query fail, as an unavailable database would. */
    failing: false,
    /** Set to make one group of statements fail: 1 for the next group sent, 2 for the one after, and so on. */
    failBatch: null as number | null,
    /** Set to a piece of SQL to make the one statement containing it fail, part of the way through its group. */
    failOn: null as string | null,
    prepare: (sql: string) => statement(sql, []),
    async batch(statements: Statement[]) {
      if (db.failBatch !== null) {
        db.failBatch -= 1;
        if (db.failBatch === 0) {
          db.failBatch = null;
          throw new Error("database unavailable");
        }
      }
      // As on D1, a group is one transaction: if a statement fails, none of the group is kept.
      // It runs without a pause, so two groups sent at the same moment cannot interleave.
      raw.exec("BEGIN");
      try {
        const out = statements.map((s) => (s as Immediate).now());
        raw.exec("COMMIT");
        return out;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
    rows: (sql: string) => raw.prepare(sql).all(),
  };
  function statement(sql: string, values: unknown[]): Immediate {
    const now = () => {
      if (db.failing || (db.failOn !== null && sql.includes(db.failOn))) throw new Error("database unavailable");
      return { meta: { changes: Number(raw.prepare(sql).run(...values).changes) } };
    };
    return {
      bind: (...next: unknown[]) => statement(sql, next),
      now,
      async run() {
        return now();
      },
      async all<T>() {
        if (db.failing) throw new Error("database unavailable");
        return { results: raw.prepare(sql).all(...values) as T[] };
      },
    };
  }
  return db;
}
