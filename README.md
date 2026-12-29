# Smashboard

Leaderboard non officiel pour clubs de badminton. Node 22, base SQLite/Turso.

- `npm install`
- `npm run demo` : club fictif sur http://localhost:3210 (code et mot de passe dans `demo.js`)
- `npm start` : site sur http://localhost:3000, données dans `data/smashboard.db`
- `npm test` : tests

Règles de points et badges : `scoring.js`. Les points ne sont pas stockés : ils sont recalculés à chaque affichage, et chaque match garde les cotes de ses joueurs (`matches.cotes`), donc un changement de règle peut s'appliquer aux anciens matchs.

## Lecture de MyFFBaD

Faute d'API ouverte, `ffbad.js` lit les pages publiques de MyFFBaD : clubs, joueurs, licences et cotes. Ce n'est pas un accès officiel et la FFBaD ne l'a pas validé.

- Une requête à la fois, seulement à la demande, sans connexion. Aucun e-mail, téléphone ou photo n'est repris.
- La liste des joueurs d'un club est lue à sa création, gardée en base, puis relue quand le créateur le demande.
- Après un refus ou une panne, pause de 10 minutes. Aucun contournement.
- Si MyFFBaD change ou bloque, les clubs déjà créés restent utilisables avec leur liste de joueurs enregistrée ; le créateur peut saisir les cotes sur la fiche des joueurs. On ne peut plus créer de club ni resynchroniser la liste.

## Mise en ligne gratuite (Render + Turso)

1. Sur [Turso](https://turso.tech), créer une base en Europe, puis copier son URL (`libsql://…`) et créer un jeton d'accès en lecture et écriture.
2. Sur [Render](https://dashboard.render.com), choisir New > Blueprint et ce dépôt. `render.yaml` règle le reste.
3. Quand Render les demande, coller `TURSO_DATABASE_URL` et `TURSO_AUTH_TOKEN`. Ne jamais les mettre dans le dépôt.

Les tables se créent au premier démarrage. Le site refuse de démarrer en production sans ces deux valeurs.
L'offre gratuite met le site en veille après 15 minutes sans visite ; le réveil prend environ une minute.

## Super admin

`SUPERADMIN_PASSWORD` (facultatif, 16 caractères minimum, à saisir dans Render > Environment) ouvre la page `#/superadmin`. Elle permet de voir la liste des clubs, de créer un lien de réinitialisation du mot de passe d'un club (24 h, usage unique) et de supprimer un club. Sans cette valeur, la fonction est coupée.
