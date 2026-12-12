// API MN Consulting Engineering pour Cloudflare (Pages Functions + D1).
// Mêmes routes, validations et réponses que server/src (Express + PostgreSQL).
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { ZodTypeAny, z } from "zod";
import {
  all,
  apiError,
  emptyToNull,
  first,
  insert,
  rateLimit,
  readToken,
  remove,
  resolveSlug,
  signToken,
  slugify,
  update,
  verifyPassword,
  verifyTurnstile,
  type AppEnv,
} from "./lib";
import {
  MessageStatus,
  ProjectCategory,
  QuoteStatus,
  loginSchema,
  messageCreateSchema,
  messageStatusSchema,
  projectCreateSchema,
  projectUpdateSchema,
  quoteCreateSchema,
  quoteStatusSchema,
  serviceCreateSchema,
  serviceUpdateSchema,
  teamCreateSchema,
  teamUpdateSchema,
  testimonialCreateSchema,
  testimonialUpdateSchema,
} from "./schemas";

type Ctx = Context<AppEnv>;

/* ---------------------------- Middlewares ---------------------------- */

const optionalAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header("Authorization");
  if (header?.startsWith("Bearer ")) {
    const user = await readToken(c.env, header.slice(7));
    if (user) c.set("user", user);
  }
  await next();
};

const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header("Authorization");
  if (!header?.startsWith("Bearer ")) throw apiError(401, "Authentification requise.");
  const user = await readToken(c.env, header.slice(7));
  if (!user) throw apiError(401, "Session invalide ou expirée.");
  c.set("user", user);
  await next();
};

const limiter = (name: string, limit: number, windowMs: number, message: string): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const ip = c.req.header("CF-Connecting-IP") ?? "inconnu";
    if (!(await rateLimit(c.env.DB, `${name}:${ip}`, limit, windowMs))) throw apiError(429, message);
    await next();
  };

const loginLimiter = limiter("login", 10, 15 * 60 * 1000, "Trop de tentatives de connexion. Réessayez dans quelques minutes.");
const formLimiter = limiter("form", 20, 10 * 60 * 1000, "Trop de demandes envoyées. Réessayez dans quelques minutes.");

// Le client envoie le jeton Turnstile dans l'en-tête X-Turnstile-Token.
const requireHuman: MiddlewareHandler<AppEnv> = async (c, next) => {
  const secret = c.env.TURNSTILE_SECRET_KEY;
  if (secret) {
    const token = c.req.header("X-Turnstile-Token");
    if (!token || !(await verifyTurnstile(secret, token, c.req.header("CF-Connecting-IP")))) {
      throw apiError(403, "La vérification anti-robot a échoué. Cochez la case de vérification puis réessayez.");
    }
  }
  await next();
};

async function body<S extends ZodTypeAny>(c: Ctx, schema: S): Promise<z.infer<S>> {
  const raw = await c.req.json().catch(() => undefined);
  const result = schema.safeParse(raw);
  if (!result.success) throw apiError(422, "Données invalides.", result.error.flatten());
  return result.data;
}

const isIn = (values: Record<string, string>, v: unknown): v is string =>
  typeof v === "string" && Object.values(values).includes(v);

/* ------------------------------- Routes ------------------------------ */

const api = new Hono<AppEnv>();

api.get("/health", async (c) => {
  try {
    await c.env.DB.prepare("SELECT 1").first();
    return c.json({ status: "ok", database: "up", timestamp: new Date().toISOString() });
  } catch {
    return c.json({ status: "degraded", database: "down", timestamp: new Date().toISOString() }, 503);
  }
});

// Authentification
api.post("/auth/login", loginLimiter, async (c) => {
  const { email, password } = await body(c, loginSchema);
  const user = await first(c.env.DB, "User", `SELECT * FROM "User" WHERE "email" = ?`, email.toLowerCase());
  if (!user || !(await verifyPassword(password, String(user.password)))) {
    throw apiError(401, "E-mail ou mot de passe incorrect.");
  }
  const authUser = { id: String(user.id), email: String(user.email), role: String(user.role) };
  return c.json({
    token: await signToken(c.env, authUser),
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  });
});

api.get("/auth/me", requireAuth, async (c) => {
  const user = await first(c.env.DB, "User", `SELECT "id", "name", "email", "role" FROM "User" WHERE "id" = ?`, c.get("user")!.id);
  if (!user) throw apiError(404, "Utilisateur introuvable.");
  return c.json(user);
});

// Réalisations
api.get("/projects", optionalAuth, async (c) => {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!c.get("user")) where.push(`"status" = 'PUBLISHED'`);
  if (c.req.query("featured") === "true") where.push(`"featured" = 1`);
  const category = c.req.query("category");
  if (isIn(ProjectCategory, category)) {
    where.push(`"category" = ?`);
    params.push(category);
  }
  const limit = Math.min(Number(c.req.query("limit")) || 50, 100);
  const sql = `SELECT * FROM "Project" ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY "featured" DESC, "year" DESC, "createdAt" DESC LIMIT ?`;
  return c.json(await all(c.env.DB, "Project", sql, ...params, limit));
});

api.get("/projects/:slug", optionalAuth, async (c) => {
  const draft = c.get("user") ? "" : `AND "status" = 'PUBLISHED'`;
  const project = await first(c.env.DB, "Project", `SELECT * FROM "Project" WHERE "slug" = ? ${draft}`, c.req.param("slug"));
  if (!project) throw apiError(404, "Réalisation introuvable.");
  return c.json(project);
});

api.post("/projects", requireAuth, async (c) => {
  const data = emptyToNull(await body(c, projectCreateSchema), ["client", "budget", "surface"]);
  const slug = await resolveSlug(c.env.DB, "Project", data.slug ?? slugify(data.title));
  return c.json(await insert(c.env.DB, "Project", { ...data, slug, images: data.images ?? [] }), 201);
});

api.put("/projects/:id", requireAuth, async (c) => {
  const id = c.req.param("id");
  const data = emptyToNull(await body(c, projectUpdateSchema), ["client", "budget", "surface"]);
  if (data.slug) data.slug = await resolveSlug(c.env.DB, "Project", data.slug, id);
  return c.json(await update(c.env.DB, "Project", id, data));
});

api.delete("/projects/:id", requireAuth, async (c) => {
  await remove(c.env.DB, "Project", c.req.param("id"));
  return c.body(null, 204);
});

// Expertises
api.get("/services", async (c) =>
  c.json(await all(c.env.DB, "Service", `SELECT * FROM "Service" ORDER BY "order" ASC, "createdAt" ASC`)),
);

api.post("/services", requireAuth, async (c) => {
  const data = await body(c, serviceCreateSchema);
  const slug = await resolveSlug(c.env.DB, "Service", data.slug ?? slugify(data.title));
  return c.json(await insert(c.env.DB, "Service", { ...data, slug, features: data.features ?? [] }), 201);
});

api.put("/services/:id", requireAuth, async (c) => {
  const id = c.req.param("id");
  const data = await body(c, serviceUpdateSchema);
  if (data.slug) data.slug = await resolveSlug(c.env.DB, "Service", data.slug, id);
  return c.json(await update(c.env.DB, "Service", id, data));
});

api.delete("/services/:id", requireAuth, async (c) => {
  await remove(c.env.DB, "Service", c.req.param("id"));
  return c.body(null, 204);
});

// Témoignages et équipe
for (const [path, table, create, patch, nullable] of [
  ["testimonials", "Testimonial", testimonialCreateSchema, testimonialUpdateSchema, []],
  ["team", "TeamMember", teamCreateSchema, teamUpdateSchema, ["photo", "linkedin"]],
] as const) {
  api.get(`/${path}`, optionalAuth, async (c) => {
    const filter = c.get("user") ? "" : `WHERE "published" = 1`;
    return c.json(await all(c.env.DB, table, `SELECT * FROM "${table}" ${filter} ORDER BY "order" ASC, "createdAt" ASC`));
  });
  api.post(`/${path}`, requireAuth, async (c) =>
    c.json(await insert(c.env.DB, table, emptyToNull(await body(c, create), [...nullable])), 201),
  );
  api.put(`/${path}/:id`, requireAuth, async (c) =>
    c.json(await update(c.env.DB, table, c.req.param("id"), emptyToNull(await body(c, patch), [...nullable]))),
  );
  api.delete(`/${path}/:id`, requireAuth, async (c) => {
    await remove(c.env.DB, table, c.req.param("id"));
    return c.body(null, 204);
  });
}

// Messages de contact
api.post("/messages", formLimiter, requireHuman, async (c) => {
  const data = await body(c, messageCreateSchema);
  const message = await insert(c.env.DB, "Message", {
    name: data.name,
    email: data.email,
    phone: data.phone || null,
    subject: data.subject,
    message: data.message,
  });
  return c.json(
    { id: message.id, createdAt: message.createdAt, message: "Votre message a bien été envoyé. Nous vous répondrons rapidement." },
    201,
  );
});

// Demandes de devis
api.post("/quotes", formLimiter, requireHuman, async (c) => {
  const data = await body(c, quoteCreateSchema);
  const quote = await insert(c.env.DB, "QuoteRequest", {
    name: data.name,
    email: data.email,
    phone: data.phone || null,
    company: data.company || null,
    projectType: data.projectType,
    budget: data.budget || null,
    timeline: data.timeline || null,
    description: data.description,
  });
  return c.json(
    {
      id: quote.id,
      createdAt: quote.createdAt,
      message:
        "Votre demande de devis a bien été reçue. Notre équipe étudiera les informations transmises et vous recontactera.",
    },
    201,
  );
});

for (const [path, table, statuses, statusSchema] of [
  ["messages", "Message", MessageStatus, messageStatusSchema],
  ["quotes", "QuoteRequest", QuoteStatus, quoteStatusSchema],
] as const) {
  api.get(`/${path}`, requireAuth, async (c) => {
    const status = c.req.query("status");
    return isIn(statuses, status)
      ? c.json(await all(c.env.DB, table, `SELECT * FROM "${table}" WHERE "status" = ? ORDER BY "createdAt" DESC`, status))
      : c.json(await all(c.env.DB, table, `SELECT * FROM "${table}" ORDER BY "createdAt" DESC`));
  });
  api.patch(`/${path}/:id/status`, requireAuth, async (c) => {
    const { status } = await body(c, statusSchema);
    return c.json(await update(c.env.DB, table, c.req.param("id"), { status }));
  });
  api.delete(`/${path}/:id`, requireAuth, async (c) => {
    await remove(c.env.DB, table, c.req.param("id"));
    return c.body(null, 204);
  });
}

// Tableau de bord
api.get("/stats", requireAuth, async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT
      (SELECT COUNT(*) FROM "Project") AS projects,
      (SELECT COUNT(*) FROM "Service") AS services,
      (SELECT COUNT(*) FROM "Testimonial") AS testimonials,
      (SELECT COUNT(*) FROM "TeamMember") AS team,
      (SELECT COUNT(*) FROM "Message") AS messages,
      (SELECT COUNT(*) FROM "Message" WHERE "status" = 'NEW') AS newMessages,
      (SELECT COUNT(*) FROM "QuoteRequest") AS quotes,
      (SELECT COUNT(*) FROM "QuoteRequest" WHERE "status" = 'NEW') AS newQuotes`,
  ).first();
  return c.json(row);
});

/* ----------------------------- Application --------------------------- */

export const app = new Hono<AppEnv>().basePath("/api");

app.use("*", secureHeaders());
app.route("/", api);

app.notFound((c) => c.json({ message: `Route introuvable : ${c.req.method} ${new URL(c.req.url).pathname}` }, 404));

app.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  console.error(error);
  return c.json({ message: "Erreur interne du serveur." }, 500);
});
