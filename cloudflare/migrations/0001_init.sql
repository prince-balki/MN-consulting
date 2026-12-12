-- Schéma D1 (SQLite) équivalent à server/prisma/schema.prisma.
-- Les listes (images, features) sont stockées en JSON, les booléens en 0/1,
-- les dates en texte ISO 8601.

CREATE TABLE "User" (
  "id" TEXT PRIMARY KEY,
  "email" TEXT NOT NULL UNIQUE,
  "password" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'ADMIN' CHECK ("role" IN ('ADMIN', 'EDITOR')),
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE "Project" (
  "id" TEXT PRIMARY KEY,
  "slug" TEXT NOT NULL UNIQUE,
  "title" TEXT NOT NULL,
  "category" TEXT NOT NULL CHECK ("category" IN ('BATIMENT', 'INFRASTRUCTURE', 'VOIRIE', 'HYDRAULIQUE', 'INDUSTRIEL', 'TOPOGRAPHIE')),
  "location" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "client" TEXT,
  "budget" TEXT,
  "surface" TEXT,
  "description" TEXT NOT NULL,
  "coverImage" TEXT NOT NULL,
  "images" TEXT NOT NULL DEFAULT '[]',
  "featured" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'PUBLISHED' CHECK ("status" IN ('DRAFT', 'PUBLISHED')),
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX "Project_featured_status_idx" ON "Project" ("featured", "status");
CREATE INDEX "Project_category_idx" ON "Project" ("category");

CREATE TABLE "Service" (
  "id" TEXT PRIMARY KEY,
  "slug" TEXT NOT NULL UNIQUE,
  "title" TEXT NOT NULL,
  "excerpt" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "icon" TEXT NOT NULL,
  "features" TEXT NOT NULL DEFAULT '[]',
  "order" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE "Testimonial" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "company" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "rating" INTEGER NOT NULL DEFAULT 5,
  "published" INTEGER NOT NULL DEFAULT 1,
  "order" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE "TeamMember" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "bio" TEXT NOT NULL,
  "photo" TEXT,
  "linkedin" TEXT,
  "order" INTEGER NOT NULL DEFAULT 0,
  "published" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE "Message" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT,
  "subject" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'NEW' CHECK ("status" IN ('NEW', 'READ', 'ARCHIVED')),
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX "Message_status_createdAt_idx" ON "Message" ("status", "createdAt");

CREATE TABLE "QuoteRequest" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT,
  "company" TEXT,
  "projectType" TEXT NOT NULL,
  "budget" TEXT,
  "timeline" TEXT,
  "description" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'NEW' CHECK ("status" IN ('NEW', 'IN_REVIEW', 'PROPOSAL_SENT', 'WON', 'LOST')),
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX "QuoteRequest_status_createdAt_idx" ON "QuoteRequest" ("status", "createdAt");

-- Limitation de débit (connexion, formulaires) partagée entre toutes les instances.
CREATE TABLE "RateLimit" (
  "key" TEXT PRIMARY KEY,
  "count" INTEGER NOT NULL,
  "resetAt" INTEGER NOT NULL
);
