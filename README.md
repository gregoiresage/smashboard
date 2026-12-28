# Smashboard

Leaderboard non officiel pour clubs de badminton. Node 22.13 ou plus, aucune dépendance.

- `npm run demo` : club fictif sur http://localhost:3210 (code et mot de passe dans `demo.js`)
- `npm start` : site réel sur http://localhost:3000, données dans `data/smashboard.db` (`PORT` pour changer de port)
- `npm test` : tests

En ligne, servir en HTTPS avec `NODE_ENV=production` (cookies sécurisés) et sauvegarder `data/`.
Derrière un proxy, les limites de tentatives voient l'adresse du proxy : limiter aussi côté proxy.

Règles de points et badges : `scoring.js`. Annuaire des clubs : `clubs-api.js`.
