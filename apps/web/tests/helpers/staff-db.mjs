import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

// Real SQLite, including uniqueness constraints and transaction rollback. This
// exercises D1's query semantics rather than matching mocked SQL strings.
export function staffDb() {
  const sqlite = new DatabaseSync(":memory:");
  const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url)));
  for (const entry of journal.entries) sqlite.exec(readFileSync(new URL(`../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      let args = [];
      const run = () => { const result = statement.run(...args); return { meta: { changes: Number(result.changes) } }; };
      return {
        bind(...values) { args = values; return this; },
        async first() { return statement.get(...args) || null; },
        async all() { return { results: statement.all(...args) }; },
        async run() { return run(); },
        _run: () => /^\s*SELECT\b/i.test(sql) ? { results: statement.all(...args), meta: { changes: 0 } } : run(),
      };
    },
    async batch(statements) {
      sqlite.exec("BEGIN IMMEDIATE");
      try { const results = statements.map(statement => statement._run()); sqlite.exec("COMMIT"); return results; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    },
  };
  return { db, sqlite };
}
