// Base PostgreSQL locale embarquée pour le développement (sans Docker ni droits admin).
// - lit DATABASE_URL dans server/.env ;
// - initialise le cluster dans .pgdata/ au premier lancement ;
// - crée la base, applique les migrations Prisma et lance le seed la première fois ;
// - si le port est déjà occupé (Docker, PostgreSQL installé...), ne fait rien.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverDir = path.join(root, "server");
const dataDir = path.join(root, ".pgdata");

function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envFile = path.join(serverDir, ".env");
  if (!fs.existsSync(envFile)) {
    console.error("server/.env introuvable : copiez server/.env.example vers server/.env.");
    process.exit(1);
  }
  const line = fs
    .readFileSync(envFile, "utf8")
    .split(/\r?\n/)
    .find((l) => /^\s*DATABASE_URL\s*=/.test(l));
  if (!line) {
    console.error("DATABASE_URL absent de server/.env.");
    process.exit(1);
  }
  return line.replace(/^\s*DATABASE_URL\s*=\s*/, "").trim().replace(/^["']|["']$/g, "");
}

const url = new URL(readDatabaseUrl());
const host = url.hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  console.log(`DATABASE_URL pointe vers ${host} : aucune base locale à démarrer.`);
  process.exit(0);
}
const port = Number(url.port || 5432);
const user = decodeURIComponent(url.username || "postgres");
const password = decodeURIComponent(url.password || "postgres");
const database = decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres";

function isPortInUse(p) {
  return new Promise((resolve) => {
    const socket = net.connect({ port: p, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

function runServer(args) {
  // Arguments fixes et internes : une seule chaîne évite l'avertissement DEP0190.
  const result = spawnSync(`npx ${args.join(" ")}`, {
    cwd: serverDir,
    stdio: "inherit",
    shell: true,
  });
  if (result.status !== 0) throw new Error(`Échec de : npx ${args.join(" ")}`);
}

if (await isPortInUse(port)) {
  console.log(`Port ${port} déjà utilisé : une base PostgreSQL tourne déjà, rien à démarrer.`);
  process.exit(0);
}

const postgres = new EmbeddedPostgres({
  databaseDir: dataDir,
  port,
  user,
  password,
  persistent: true,
  onLog: () => {},
  onError: (e) => console.error(e),
});

const firstRun = !fs.existsSync(path.join(dataDir, "PG_VERSION"));
if (firstRun) {
  console.log("Initialisation du cluster PostgreSQL dans .pgdata/ ...");
  await postgres.initialise();
}

await postgres.start();

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await postgres.stop().catch(() => {});
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGHUP", shutdown);

try {
  const client = new pg.Client({ host: "127.0.0.1", port, user, password, database: "postgres" });
  await client.connect();
  const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
  const created = rowCount === 0;
  if (created) await client.query(`CREATE DATABASE ${client.escapeIdentifier(database)}`);
  await client.end();

  runServer(["prisma", "migrate", "deploy"]);
  if (created) {
    console.log("Base neuve : chargement des données de démonstration (seed)...");
    runServer(["prisma", "db", "seed"]);
  }
  console.log(`PostgreSQL prêt sur postgresql://${user}@localhost:${port}/${database}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  await shutdown();
  process.exit(1);
}
