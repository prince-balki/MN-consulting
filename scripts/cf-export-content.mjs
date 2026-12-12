// Exporte le contenu éditorial de la base PostgreSQL locale vers cloudflare/content.sql,
// à importer dans D1 : npm run cf:content
// Ne copie ni les utilisateurs, ni les messages, ni les devis.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = fs.readFileSync(path.join(root, "server", ".env"), "utf8");
const url = (process.env.DATABASE_URL ?? /^\s*DATABASE_URL\s*=\s*(.+)$/m.exec(envFile)?.[1] ?? "")
  .trim()
  .replace(/^["']|["']$/g, "");

const TABLES = {
  Service: { json: ["features"] },
  Project: { json: ["images"], bool: ["featured"] },
  Testimonial: { bool: ["published"] },
  TeamMember: { bool: ["published"] },
};

const lit = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (v instanceof Date) return `'${v.toISOString()}'`;
  if (typeof v === "number") return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
};

const client = new pg.Client({ connectionString: url.replace(/\?schema=\w+$/, "") });
await client.connect();

const lines = ["-- Généré par scripts/cf-export-content.mjs. Remplace le contenu éditorial."];
for (const [table, { json = [], bool = [] }] of Object.entries(TABLES)) {
  lines.push(`DELETE FROM "${table}";`);
  const { rows } = await client.query(`SELECT * FROM "${table}"`);
  for (const row of rows) {
    for (const f of json) row[f] = JSON.stringify(row[f] ?? []);
    for (const f of bool) row[f] = row[f] ? 1 : 0;
    const cols = Object.keys(row);
    lines.push(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((c) => lit(row[c])).join(", ")});`);
  }
  console.log(`${table} : ${rows.length} ligne(s)`);
}
await client.end();

fs.writeFileSync(path.join(root, "cloudflare", "content.sql"), lines.join("\n") + "\n");
console.log("Écrit : cloudflare/content.sql");
