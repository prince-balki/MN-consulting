# Déploiement et vérification avant publication

Le site se compose de deux applications distinctes : le client React/Vite, qui
peut être servi comme fichiers statiques, et l'API Express, qui doit tourner
dans un environnement Node.js. Les formulaires et le back-office ont besoin
de l'API et de PostgreSQL. Le site public peut afficher son contenu de secours
sans ces services.

## Préparer la production

1. Choisir une URL HTTPS stable pour le site et une URL HTTPS pour l'API.
2. Créer une base PostgreSQL, puis déployer le schéma avec
   `npm run db:deploy` depuis un environnement qui possède `DATABASE_URL`.
3. Déployer l'API Node.js. Configurer `DATABASE_URL`, `JWT_SECRET`,
   `JWT_EXPIRES_IN=12h`, `CLIENT_ORIGINS` (origine exacte du site, sans chemin)
   et `ADMIN_PASSWORD` (secret fort). Vérifier `/api/health`.
4. Construire le client avec `VITE_API_URL=https://<api>/api`.
5. Exécuter `npm run db:seed` avec `NODE_ENV=production` et le même
   `ADMIN_PASSWORD` pour créer ou mettre à jour le compte administrateur.
6. Vérifier les formulaires, l'authentification et le tableau de bord depuis
   l'origine de production.

Ne jamais publier les secrets dans Git, dans le client, ni dans les journaux.
Une URL `VITE_API_URL` est intégrée au JavaScript public et ne doit contenir
aucun secret.

Production actuelle : site, API et base sur Cloudflare.

Le site, l’API et la base sont hébergés sur Cloudflare (projet Pages
mn-consulting, adresse https://mn-consulting.pages.dev) :
    site      fichiers statiques de client/dist ;
    API       Pages Functions : client/functions/api/[[route]].ts charge
              l’application Hono de cloudflare/api/ (mêmes routes que server/) ;
    base      Cloudflare D1 « mn-consulting » (SQLite), schéma dans
              cloudflare/migrations/ ; configuration dans client/wrangler.toml.
Le site et l’API partagent le même domaine : VITE_API_URL=/api, sans CORS.
Les mots de passe sont hachés en PBKDF2-SHA256 (bcrypt dépasserait le temps
de calcul autorisé par Cloudflare). Le secret JWT_SECRET est un secret Pages.

Commandes (depuis la racine, wrangler connecté au compte Cloudflare) :

    npm run cf:deploy    compile le client et déploie site + API
    npm run cf:migrate   applique les nouvelles migrations à D1 (production)
    npm run cf:content   recopie le contenu éditorial (expertises, réalisations,
                         témoignages, équipe) de la base PostgreSQL locale vers D1 ;
                         remplace le contenu en ligne, sans toucher aux messages,
                         devis ni comptes
    npm run cf:admin     crée le compte admin ou change son mot de passe
                         (saisie masquée, 12 caractères minimum)
    npm run cf:dev       teste site + API Cloudflare en local (D1 locale)

Modifier le schéma : ajouter un fichier cloudflare/migrations/000N_nom.sql,
répercuter le changement dans server/prisma/schema.prisma, puis lancer
npm run cf:migrate. Garder server/src/validators/schemas.ts et
cloudflare/api/schemas.ts synchronisés. L’API Express (server/) et
PostgreSQL restent utilisés pour le développement local (npm run dev).
Pour changer le secret JWT (déconnecte tous les administrateurs) :
    cd client && npx wrangler pages secret put JWT_SECRET --project-name mn-consulting

## GitHub Pages

GitHub Pages peut héberger le client, jamais l'API ni la base. L'API Node.js
reste nécessaire aux formulaires et à l'administration. Ce projet utilise des
URLs d'assets à partir de la racine ; pour éviter les images et scripts cassés,
utiliser un domaine personnalisé à la racine (recommandé) ou le dépôt
`<compte>.github.io`, plutôt qu'une URL de projet imbriquée.

1. Ajouter la variable de dépôt `VITE_API_URL` dans **Settings → Secrets and
   variables → Actions → Variables** avec `https://<api>/api`.
2. Dans **Settings → Pages**, choisir **GitHub Actions** comme source.
3. Après autorisation de mise en ligne, lancer manuellement depuis l’onglet
   **Actions → GitHub Pages → Run workflow**. Un push ne déclenche pas ce workflow.
   Le workflow
   `.github/workflows/github-pages.yml` construit le client, prépare le
   fallback SPA `404.html` et publie `client/dist`.
4. Ajouter l'origine GitHub Pages ou le domaine personnalisé dans
   `CLIENT_ORIGINS` côté API.

Un domaine personnalisé racine est préférable pour les routes React, les
assets absolus, les URL canoniques et le sitemap. Tant que l'API n'est pas
déployée et autorisée par CORS, le contenu public reste consultable avec ses
données de secours mais les formulaires et le back-office ne fonctionneront
pas.

## Serveur Node.js

`server/` est l'application Node.js de l'API. Sur un hébergeur Node (Render,
VPS ou équivalent), depuis la racine du dépôt :

```bash
npm ci
npm run db:generate
npm run build:server
npm run db:deploy
npm run start -w server
```

Définir les variables listées dans `server/.env.example` dans le gestionnaire
de secrets de l'hébergeur. Le processus écoute le port fourni par `PORT` (4000
en local). Configurer HTTPS, les redémarrages automatiques, les sauvegardes de
la base et un health check sur `/api/health`. `render.yaml` contient une
configuration de départ pour Render.

## Vérifications avant déploiement

### Ordinateur, téléphone et réseaux

- Contrôler les pages principales en largeur mobile et ordinateur, en portrait
  et paysage : navigation, textes, boutons, cartes, formulaires et photos.
- Tester une vraie connexion Wi-Fi puis les données mobiles ; vérifier le
  temps de chargement, l'accès aux images et la stabilité des formulaires.
- Vérifier les liens téléphone, e-mail, WhatsApp et carte sur un téléphone.
- Vérifier le focus clavier, les libellés de formulaires, le contraste et la
  préférence `prefers-reduced-motion`.
- Refaire ces contrôles sur les URL publiées : le serveur local ne permet pas
  de valider le DNS, le certificat HTTPS, le CORS de production ou l'accès
  mobile depuis l'extérieur.

### Rapidité et fiabilité

- Lancer `npm run typecheck` et `npm run build`.
- Vérifier que les images de production sont locales ou sous contrôle du
  cabinet, avec des tailles adaptées, un texte alternatif utile et le
  chargement différé sous la ligne de flottaison.
- Mesurer les pages publiées avec Lighthouse sur mobile et ordinateur ;
  corriger les erreurs de performance, accessibilité et SEO avant lancement.
- Vérifier les réponses API, CORS, erreurs réseau, formulaire de contact,
  demande de devis, connexion admin et health check.
- Vérifier les en-têtes HTTPS, la mise en cache des assets, les journaux et la
  procédure de restauration PostgreSQL.

### Indexation et moteurs de recherche

- Garder une URL canonique HTTPS cohérente dans `SITE.url`, `client/index.html`,
  les JSON-LD, `client/public/robots.txt` et `client/public/sitemap.xml`.
- Vérifier que le sitemap ne référence que des pages publiques en ligne et que
  les routes profondes renvoient l'application SPA.
- Contrôler titres, descriptions, langue française, liens internes, données
  structurées et image Open Graph sur les pages publiées.
- Déclarer le sitemap dans Google Search Console et Bing Webmaster Tools ;
  demander une exploration après publication. L'indexation par les moteurs
  dépend de leurs robots et ne peut pas être garantie par un build.

## Commandes de validation

```bash
npm run typecheck
npm run build
```
