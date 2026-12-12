// Crée ou met à jour le compte administrateur dans la base D1 de production.
// Usage : npm run cf:admin            (demande le mot de passe, sans l'afficher)
//         ADMIN_EMAIL=... npm run cf:admin
// Option --local pour la base D1 locale de `wrangler pages dev`.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const email = (process.env.ADMIN_EMAIL ?? "admin@mnconsulting.cg").trim().toLowerCase();
const target = process.argv.includes("--local") ? "--local" : "--remote";

async function askHidden(prompt) {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  process.stdout.write(prompt);
  const stdin = process.stdin;
  stdin.setRawMode?.(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let value = "";
    stdin.on("data", (ch) => {
      if (ch === "\r" || ch === "\n") {
        stdin.setRawMode?.(false);
        stdin.pause();
        process.stdout.write("\n");
        resolve(value);
      } else if (ch === "\u0003") process.exit(1);
      else if (ch === "\u0008" || ch === "\u007f") value = value.slice(0, -1);
      else value += ch;
    });
  });
}

const password = await askHidden(`Nouveau mot de passe pour ${email} : `);
if (password.length < 12) {
  console.error("Mot de passe trop court : 12 caractères minimum.");
  process.exit(1);
}
if (password === "Admin@2026!") {
  console.error("Le mot de passe de démonstration est interdit en production.");
  process.exit(1);
}

// Même format que cloudflare/api/lib.ts (PBKDF2-SHA256, 100 000 itérations).
const salt = crypto.randomBytes(16);
const hash = crypto.pbkdf2Sync(password, salt, 100_000, 32, "sha256");
const stored = `pbkdf2$100000$${salt.toString("base64")}$${hash.toString("base64")}`;
const now = new Date().toISOString();
const esc = (s) => s.replace(/'/g, "''");

const sql = `INSERT INTO "User" ("id", "email", "password", "name", "role", "createdAt", "updatedAt")
VALUES ('${crypto.randomUUID()}', '${esc(email)}', '${stored}', 'Administrateur MN Consulting Engineering', 'ADMIN', '${now}', '${now}')
ON CONFLICT("email") DO UPDATE SET "password" = excluded."password", "updatedAt" = excluded."updatedAt";`;

const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mn-admin-")), "admin.sql");
fs.writeFileSync(file, sql);
const result = spawnSync(`npx wrangler d1 execute mn-consulting ${target} --file "${file}" -y`, {
  cwd: path.join(root, "client"),
  stdio: ["ignore", "inherit", "inherit"],
  shell: true,
});
fs.rmSync(path.dirname(file), { recursive: true, force: true });
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`Compte administrateur prêt : ${email}`);
