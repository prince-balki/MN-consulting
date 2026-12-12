import type { D1Database } from "@cloudflare/workers-types";
import { HTTPException } from "hono/http-exception";
import { sign, verify } from "hono/jwt";

export type Bindings = {
  DB: D1Database;
  JWT_SECRET: string;
  JWT_EXPIRES_IN?: string;
  /** Clé secrète Turnstile (anti-robot). Absente : vérification désactivée (dev local). */
  TURNSTILE_SECRET_KEY?: string;
};

export type AuthUser = { id: string; email: string; role: string };
export type AppEnv = { Bindings: Bindings; Variables: { user?: AuthUser } };

export function apiError(status: number, message: string, details?: unknown): HTTPException {
  return new HTTPException(status as 400, {
    res: new Response(JSON.stringify({ message, ...(details ? { details } : {}) }), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }),
  });
}

/* ----------------------------- Lignes D1 ----------------------------- */

type Table = "User" | "Project" | "Service" | "Testimonial" | "TeamMember" | "Message" | "QuoteRequest";

const JSON_FIELDS: Partial<Record<Table, string[]>> = {
  Project: ["images"],
  Service: ["features"],
};
const BOOL_FIELDS: Partial<Record<Table, string[]>> = {
  Project: ["featured"],
  Testimonial: ["published"],
  TeamMember: ["published"],
};

type Row = Record<string, unknown>;

export function fromRow(table: Table, row: Row | null): Row | null {
  if (!row) return null;
  const out: Row = { ...row };
  for (const f of JSON_FIELDS[table] ?? []) out[f] = JSON.parse(String(out[f] ?? "[]"));
  for (const f of BOOL_FIELDS[table] ?? []) out[f] = Boolean(out[f]);
  return out;
}

function toColumns(table: Table, data: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (JSON_FIELDS[table]?.includes(k)) out[k] = JSON.stringify(v ?? []);
    else if (BOOL_FIELDS[table]?.includes(k)) out[k] = v ? 1 : 0;
    else out[k] = v;
  }
  return out;
}

const q = (name: string) => `"${name.replace(/"/g, "")}"`;

function rethrowConstraint(error: unknown): never {
  if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
    throw apiError(409, "Cette valeur est déjà utilisée.");
  }
  throw error;
}

export async function all(db: D1Database, table: Table, sql: string, ...params: unknown[]) {
  const { results } = await db.prepare(sql).bind(...params).all<Row>();
  return results.map((r) => fromRow(table, r));
}

export async function first(db: D1Database, table: Table, sql: string, ...params: unknown[]) {
  return fromRow(table, await db.prepare(sql).bind(...params).first<Row>());
}

export async function insert(db: D1Database, table: Table, data: Row) {
  const now = new Date().toISOString();
  const cols = toColumns(table, { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...data });
  const keys = Object.keys(cols);
  const sql = `INSERT INTO ${q(table)} (${keys.map(q).join(", ")}) VALUES (${keys.map(() => "?").join(", ")}) RETURNING *`;
  try {
    return fromRow(table, await db.prepare(sql).bind(...Object.values(cols)).first<Row>())!;
  } catch (error) {
    rethrowConstraint(error);
  }
}

export async function update(db: D1Database, table: Table, id: string, data: Row) {
  const cols = toColumns(table, { ...data, updatedAt: new Date().toISOString() });
  delete cols.id;
  const keys = Object.keys(cols);
  const sql = `UPDATE ${q(table)} SET ${keys.map((k) => `${q(k)} = ?`).join(", ")} WHERE "id" = ? RETURNING *`;
  let row: Row | null;
  try {
    row = await db.prepare(sql).bind(...Object.values(cols), id).first<Row>();
  } catch (error) {
    rethrowConstraint(error);
  }
  if (!row) throw apiError(404, "Ressource introuvable.");
  return fromRow(table, row)!;
}

export async function remove(db: D1Database, table: Table, id: string) {
  const result = await db.prepare(`DELETE FROM ${q(table)} WHERE "id" = ?`).bind(id).run();
  if (!result.meta.changes) throw apiError(404, "Ressource introuvable.");
}

export async function resolveSlug(db: D1Database, table: "Project" | "Service", desired: string, currentId?: string) {
  const existing = await db.prepare(`SELECT "id" FROM ${q(table)} WHERE "slug" = ?`).bind(desired).first<{ id: string }>();
  if (existing && existing.id !== currentId) return `${desired}-${Date.now().toString(36)}`;
  return desired;
}

export function slugify(value: string): string {
  const slug = value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "projet";
}

export function emptyToNull<T extends Row>(data: T, keys: string[]): T {
  const out: Row = { ...data };
  for (const k of keys) if (out[k] === "") out[k] = null;
  return out as T;
}

/* --------------------------- Mots de passe --------------------------- */
// PBKDF2-SHA256 natif (WebCrypto) : bcrypt dépasserait le temps CPU des Workers.
// Format : pbkdf2$<itérations>$<sel base64>$<hash base64>

const ITERATIONS = 100_000; // maximum accepté par Cloudflare Workers
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(await derive(password, salt, ITERATIONS))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split("$");
  if (scheme !== "pbkdf2" || !iter || !salt || !hash) return false;
  const actual = new Uint8Array(await derive(password, unb64(salt), Number(iter)));
  const expected = unb64(hash);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

/* -------------------------------- JWT -------------------------------- */

function expiresInSeconds(value = "12h"): number {
  const m = /^(\d+)\s*([smhd])$/.exec(value.trim());
  if (!m) return 12 * 3600;
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as "s" | "m" | "h" | "d"];
}

export async function signToken(env: Bindings, user: AuthUser): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    { sub: user.id, email: user.email, role: user.role, iat: now, exp: now + expiresInSeconds(env.JWT_EXPIRES_IN) },
    env.JWT_SECRET,
    "HS256",
  );
}

export async function readToken(env: Bindings, token: string): Promise<AuthUser | null> {
  try {
    const p = await verify(token, env.JWT_SECRET, "HS256");
    return { id: String(p.sub), email: String(p.email), role: String(p.role) };
  } catch {
    return null;
  }
}

/* ------------------------- Turnstile (anti-robot) -------------------- */

export async function verifyTurnstile(secret: string, token: string, ip?: string): Promise<boolean> {
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

/* ------------------------ Limitation de débit ------------------------ */

export async function rateLimit(db: D1Database, key: string, limit: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const row = await db
    .prepare(
      `INSERT INTO "RateLimit" ("key", "count", "resetAt") VALUES (?1, 1, ?2)
       ON CONFLICT("key") DO UPDATE SET
         "count" = CASE WHEN "resetAt" <= ?3 THEN 1 ELSE "count" + 1 END,
         "resetAt" = CASE WHEN "resetAt" <= ?3 THEN ?2 ELSE "resetAt" END
       RETURNING "count"`,
    )
    .bind(key, now + windowMs, now)
    .first<{ count: number }>();
  return (row?.count ?? 0) <= limit;
}
