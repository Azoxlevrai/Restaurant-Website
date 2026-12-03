/**
 * Script d'installation initiale du projet.
 * Usage : node setup.js
 *
 * Ce script :
 *   1. Cree le fichier .env a partir de .env.example (avec des secrets aleatoires)
 *   2. Cree le dossier private/ et les bases SQLite avec toutes les tables
 *   3. Demande l'email administrateur et l'enregistre dans la configuration
 *
 * A executer apres `npm install`, avant le premier `node server.js`.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline/promises');

const ROOT = __dirname;

function generateSecret() {
    return crypto.randomBytes(32).toString('hex');
}

async function prompt(question, fallback) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
        const answer = (await rl.question(question)).trim();
        return answer === '' ? fallback : answer;
    } finally {
        rl.close();
    }
}

// --- 1. Fichier .env ---
async function setupEnv() {
    const envPath = path.join(ROOT, '.env');
    const examplePath = path.join(ROOT, '.env.example');

    if (fs.existsSync(envPath)) {
        console.log('[ok] .env existe deja, conserve tel quel.');
        return;
    }

    let content = fs.readFileSync(examplePath, 'utf8');
    content = content.replace(/^(SESSION_SECRET)=.*$/m, `$1=${generateSecret()}`);
    content = content.replace(/^(MASTER_KEY)=.*$/m, `$1=${generateSecret()}`);
    fs.writeFileSync(envPath, content);
    console.log('[ok] .env cree avec des SESSION_SECRET et MASTER_KEY aleatoires.');
    console.log('     -> Vous pouvez les modifier dans .env si besoin.');
}

// --- 2. Bases de donnees et tables ---
function setupDatabase() {
    const Database = require('better-sqlite3');
    const privateDir = path.join(ROOT, 'private');
    if (!fs.existsSync(privateDir)) fs.mkdirSync(privateDir, { recursive: true });

    // Requirer database.js cree restaurant.db, toutes les tables
    // et les configurations par defaut (CREATE TABLE IF NOT EXISTS).
    require('./database.js');
    console.log('[ok] private/restaurant.db cree avec toutes les tables.');

    // sessions.db : creee vide, sa table est geree par better-sqlite3-session-store
    const sessionsPath = path.join(privateDir, 'sessions.db');
    if (!fs.existsSync(sessionsPath)) {
        new Database(sessionsPath).close();
        console.log('[ok] private/sessions.db cree.');
    } else {
        console.log('[ok] private/sessions.db existe deja.');
    }
}

// --- 3. Email administrateur ---
async function setupAdmin() {
    const db = require('./database.js');
    const adminConfig = db.getConfig('admin_config') || {};

    const current = adminConfig.ownerEmail || '';
    console.log(`\nEmail administrateur actuel : ${current || '[non defini]'}`);
    const email = await prompt('Nouvel email administrateur (Entree pour conserver) : ', current);

    if (email === current) {
        console.log('[ok] Email administrateur conserve.');
        return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        console.log('[avertissement] Email invalide, admin_config non modifie. Vous pourrez le regler plus tard.');
        return;
    }

    adminConfig.ownerEmail = email;
    db.setConfig('admin_config', adminConfig);
    console.log(`[ok] Email administrateur enregistre : ${email}`);
}

async function main() {
    console.log('=== Installation de Template_resto ===\n');

    await setupEnv();

    // database.js lit process.env.SESSION_SECRET au chargement (chiffrement SMTP).
    require('dotenv').config();

    setupDatabase();
    await setupAdmin();

    console.log('\n=== Installation terminee ===');
    console.log('Prochaines etapes :');
    console.log('  1. node server.js');
    console.log('  2. Configurer le SMTP et Stripe dans le back-office');
    console.log('  3. Ajouter plats et photos via le back-office');
}

main().catch((err) => {
    console.error('[erreur] Installation interrompue :', err.message);
    process.exit(1);
});
