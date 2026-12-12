// Point d'entrée Cloudflare Pages Functions : toutes les requêtes /api/* vont vers l'API Hono.
import { handle } from "hono/cloudflare-pages";
import { app } from "../../../cloudflare/api/app";

export const onRequest = handle(app);
