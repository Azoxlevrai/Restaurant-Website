# Template_resto

Site web de restaurant complet avec back-office d'administration : menu, galerie photo, click & collect avec paiement en ligne, reservations, newsletter et statistiques de visite.

> Projet realise a but de demonstration et de portfolio.

## Fonctionnalites

### Cote visiteur
- **Accueil** avec contenu editable (titre, sous-titre, image)
- **Menu** organise en categories, avec photos des plats
- **Galerie photo** avec visionneuse plein ecran et format AVIF avec repli PNG
- **Click & Collect** : panier, commande et paiement en ligne via Stripe
- **Reservations** de table
- **Page contact** avec formulaire
- Pages legales : mentions legales, politique de confidentialite, cookies

### Cote administration (interface protegee)
- Gestion du menu (ajout, modification, suppression de plats)
- Upload et suppression de photos de la galerie (redimensionnement automatique en 1920x1080 et conversion AVIF via Sharp)
- Consultation et export des reservations et des commandes
- Statistiques de visite (metriques, graphiques)
- Gestion des emails de la newsletter et des modeles d'email (Nodemailer)
- Parametres du restaurant (horaires, textes, configuration Stripe)

## Stack technique

| Domaine | Technologie |
|---|---|
| Serveur | Node.js, Express 5 (HTTP ou HTTPS selon la presence de certificats) |
| Base de donnees | SQLite (better-sqlite3) |
| Sessions | express-session avec stockage SQLite |
| Temps reel | Socket.IO |
| Paiement | Stripe |
| Emails | Nodemailer |
| Images | Sharp (redimensionnement, conversion AVIF) |
| Taches planifiees | node-cron |
| Securite | Helmet, sessions signees, routes admin protegees |
| Front | HTML / CSS / JavaScript vanilla, design responsive |

## Structure du projet

```
Template_resto/
├── server.js              # Point d'entree : serveur Express et routes API
├── setup.js               # Installation initiale (.env, bases de donnees, admin)
├── database.js            # Initialisation et acces a la base SQLite
├── login.js               # Authentification administrateur
├── payment.js             # Integration Stripe (checkout Click & Collect)
├── email.js               # Envoi d'emails (Nodemailer)
├── metric.js              # Collecte de metriques de visite
├── clickcollect.js        # Logique Click & Collect
├── archive.js             # Archivage des donnees
├── sitemap_generator.js   # Generation du sitemap.xml
├── public/                # Front-end servi par Express
│   ├── index.html         # Page d'accueil
│   ├── menu.html          # Carte du restaurant
│   ├── galerie.html       # Galerie photo
│   ├── reservations.html  # Reservations de table
│   ├── admin.html         # Back-office administrateur
│   ├── assets/            # Images et contenus editables
│   └── styles/            # Feuille de style principale
└── private/               # (non versionne) Bases SQLite et notes internes
```

> **Note :** le dossier `private/` est volontairement absent du depot (donnees sensibles, voir `.gitignore`). Il est cree automatiquement au premier demarrage, ainsi que les bases `restaurant.db` et `sessions.db`. Rien a faire manuellement.

## Demarrage rapide

### Prerequis
- Node.js 18 ou superieur
- npm

### Installation

```bash
# 1. Cloner le depot
git clone <url-du-depot>
cd Template_resto

# 2. Installer les dependances
npm install

# 3. Lancer l'installation initiale
node setup.js
```

Le script `setup.js` cree le fichier `.env` (avec des `SESSION_SECRET` et `MASTER_KEY` aleatoires), le dossier `private/`, les bases SQLite avec toutes leurs tables, et demande l'email administrateur. Tout est idempotent : le relancer n'ecrase rien.

### Variables d'environnement

Le fichier `.env` est genere par `node setup.js` a partir de `.env.example`. Vous pouvez y ajuster :

| Variable | Description |
|---|---|
| `PORT` | Port d'ecoute du serveur (defaut : 3000) |
| `SESSION_SECRET` | Secret de signature des cookies de session (chaine aleatoire longue) |
| `MASTER_KEY` | Cle d'acces a l'interface d'administration |

### Lancement

```bash
node server.js
```

Le serveur demarre en **HTTPS** si les fichiers `ssl/cert.pem` et `ssl/key.pem` sont presents, sinon en **HTTP**. Ouvrir ensuite `https://localhost:3000`.

L'interface d'administration est accessible via la page de connexion du site, protegee par la `MASTER_KEY`.

### Premiere configuration

Au premier demarrage, le dossier `private/`, les bases SQLite et toutes les tables sont crees automatiquement (voir `database.js` et `node setup.js`). Il reste ensuite a :

1. **Configurer le SMTP** dans le back-office (params email) pour activer l'envoi d'emails
2. **Configurer Stripe** dans le back-office pour activer le Click & Collect payant
3. **Ajouter le contenu** : plats du menu (dossier `public/assets/Menu/`) et photos de la galerie, via le back-office

## Notes de securite

- `.env`, les bases SQLite (`private/`) et les certificats (`ssl/`) sont exclus du depot via `.gitignore`.
- Ne jamais commiter de vraies cles Stripe, mots de passe ou donnees clients.
- Pour la production, utiliser un vrai certificat TLS (par exemple via Let's Encrypt) dans le dossier `ssl/`.

## Licence

Ce projet est sous licence - voir le fichier [LICENSE](LICENSE).

## Contact

For any questions, bugs, or issues related to the app, contact me at azoxlevrai@gmail.com
