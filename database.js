const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto'); // AJOUT DU MODULE DE SÉCURITÉ

const PRIVATE_DIR = path.join(__dirname, 'private');
if (!fs.existsSync(PRIVATE_DIR)) fs.mkdirSync(PRIVATE_DIR, { recursive: true });

const db = new Database(path.join(PRIVATE_DIR, 'restaurant.db'));

// Instance exportée pour le store de session
module.exports.dbInstance = db;

// --- 1. CRÉATION DES TABLES ---
db.exec(`
    -- Table des réservations
    CREATE TABLE IF NOT EXISTS reservations (
        id TEXT PRIMARY KEY,
        lastName TEXT,
        email TEXT,
        partySize INTEGER,
        phone TEXT,
        time TEXT,
        year INTEGER,
        date TEXT,
        reminderSent INTEGER DEFAULT 0,
        reviewSent INTEGER DEFAULT 0,
        status TEXT
    );

    -- Table pour la newsletter
    CREATE TABLE IF NOT EXISTS marketing_emails (
        email TEXT PRIMARY KEY,
        lastName TEXT,
        consentDate TEXT
    );

    -- Table de sécurité (IPs bannies)
    CREATE TABLE IF NOT EXISTS bad_ips (
        ip TEXT PRIMARY KEY,
        failedAttempts INTEGER,
        cooldownUntil INTEGER,
        bannedUntil INTEGER,
        lastRequestTime INTEGER
    );

    -- Table simple Clé/Valeur pour les configurations (Settings, Admin, SMTP, etc.)
    CREATE TABLE IF NOT EXISTS config_store (
        key TEXT PRIMARY KEY,
        value TEXT
    );

    -- Table des commandes Click & Collect
    CREATE TABLE IF NOT EXISTS click_collect_orders (
        id TEXT PRIMARY KEY,
        customerName TEXT,
        customerEmail TEXT,
        orderDetails TEXT,
        status TEXT,
        createdAt TEXT,
        pickupDate TEXT,
        pickupTime TEXT,
        reviewSent INTEGER DEFAULT 0
    );
    
    -- Table des métriques de trafic
    CREATE TABLE IF NOT EXISTS metrics (
        id TEXT PRIMARY KEY,
        totalPageViews INTEGER DEFAULT 0,
        sessionCount INTEGER DEFAULT 0,
        totalTimeSeconds INTEGER DEFAULT 0,
        pagesViewed TEXT DEFAULT '{}',
        totalClicks TEXT DEFAULT '{}'
    );
`);

// --- MIGRATION AUTOMATIQUE ---
// Ces lignes permettent de rajouter les colonnes nécessaires à votre base existante sans rien casser !
try { db.exec("ALTER TABLE click_collect_orders ADD COLUMN pickupDate TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE click_collect_orders ADD COLUMN pickupTime TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE click_collect_orders ADD COLUMN reviewSent INTEGER DEFAULT 0;"); } catch(e) {}

// --- 2. INITIALISATION DES CONFIGURATIONS PAR DÉFAUT ---
const initConfig = (key, defaultVal) => {
    db.prepare('INSERT OR IGNORE INTO config_store (key, value) VALUES (?, ?)').run(key, JSON.stringify(defaultVal));
};

initConfig('settings', { totalSeats: 30, avgDuration: 90 });
initConfig('schedule', { weekly: {}, special: {} });
initConfig('smtp', { email: '' });
initConfig('admin_config', { ownerEmail: "admin@votre-restaurant.com", senderEmail: "ne-pas-repondre@votre-restaurant.com", senderPass: "votre_mot_de_passe", emailTemplate: "Code : {code}" });
initConfig('menu_sections', [{id: "default", name: "Nos Plats"}]);


// --- 3. FONCTIONS D'ACCÈS AUX DONNÉES (CRUD) ---

// Config Store (Settings, Schedule, SMTP, etc.)
function getConfig(key) {
    const row = db.prepare('SELECT value FROM config_store WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : null;
}
function setConfig(key, value) {
    db.prepare('INSERT OR REPLACE INTO config_store (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
}

// Réservations
function getReservations() {
    const rows = db.prepare('SELECT * FROM reservations').all();
    return rows.map(r => ({ ...r, reminderSent: !!r.reminderSent, reviewSent: !!r.reviewSent }));
}
function getReservation(id) {
    const r = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id.toString());
    return r ? { ...r, reminderSent: !!r.reminderSent, reviewSent: !!r.reviewSent } : null;
}
function addReservation(r) {
    db.prepare(`INSERT INTO reservations (id, lastName, email, partySize, phone, time, year, date, reminderSent, reviewSent, status) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        r.id.toString(), r.lastName, r.email, r.partySize, r.phone, r.time, r.year, r.date, 
        r.reminderSent ? 1 : 0, r.reviewSent ? 1 : 0, r.status
    );
}
function updateReservation(r) {
    db.prepare(`UPDATE reservations SET lastName=?, email=?, partySize=?, phone=?, time=?, year=?, date=?, reminderSent=?, reviewSent=?, status=? WHERE id=?`).run(
        r.lastName, r.email, r.partySize, r.phone, r.time, r.year, r.date, 
        r.reminderSent ? 1 : 0, r.reviewSent ? 1 : 0, r.status, r.id.toString()
    );
}
function deleteReservation(id) {
    db.prepare('DELETE FROM reservations WHERE id = ?').run(id.toString());
}

// Emails Marketing
function getMarketingEmails() {
    return db.prepare('SELECT * FROM marketing_emails').all();
}
function addMarketingEmail(e) {
    db.prepare('INSERT OR IGNORE INTO marketing_emails (email, lastName, consentDate) VALUES (?, ?, ?)').run(e.email, e.lastName, e.consentDate);
}

// Click & Collect
function addClickCollectOrder(orderData) {
    db.prepare(`INSERT INTO click_collect_orders (id, customerName, customerEmail, orderDetails, status, createdAt, pickupDate, pickupTime, reviewSent) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        orderData.id, orderData.customerName, orderData.customerEmail, orderData.orderDetails, orderData.status, orderData.createdAt, orderData.pickupDate, orderData.pickupTime, orderData.reviewSent ? 1 : 0
    );
}

function getClickCollectOrders() {
    // Renvoie les commandes triées par date de retrait et heure
    return db.prepare('SELECT * FROM click_collect_orders ORDER BY pickupDate ASC, pickupTime ASC').all();
}

function updateClickCollectOrderStatus(id, newStatus) {
    db.prepare('UPDATE click_collect_orders SET status = ? WHERE id = ?').run(newStatus, id);
}

function updateClickCollectOrder(o) {
    db.prepare('UPDATE click_collect_orders SET customerName=?, customerEmail=?, status=?, pickupDate=?, pickupTime=?, reviewSent=? WHERE id=?').run(
        o.customerName, o.customerEmail, o.status, o.pickupDate, o.pickupTime, o.reviewSent ? 1 : 0, o.id
    );
}

function deleteClickCollectOrder(id) {
    db.prepare('DELETE FROM click_collect_orders WHERE id = ?').run(id);
}

// Sécurité / IPs
function getIpState(ip) {
    const row = db.prepare('SELECT * FROM bad_ips WHERE ip = ?').get(ip);
    return row || { failedAttempts: 0, cooldownUntil: 0, bannedUntil: 0, lastRequestTime: 0 };
}
function saveIpState(ip, state) {
    db.prepare('INSERT OR REPLACE INTO bad_ips (ip, failedAttempts, cooldownUntil, bannedUntil, lastRequestTime) VALUES (?, ?, ?, ?, ?)').run(
        ip, state.failedAttempts, state.cooldownUntil, state.bannedUntil, state.lastRequestTime
    );
}

// --- 4. SÉCURITÉ : CHIFFREMENT DES MOTS DE PASSE (AES-256-CBC) ---
const ENCRYPTION_KEY = crypto.scryptSync(process.env.SESSION_SECRET || 'restaurant-secret-key-fallback', 'salt', 32);
const IV_LENGTH = 16; 

function encrypt(text) {
    if (!text) return text;
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv('aes-256-cbc', ENCRYPTION_KEY, iv);
    let encrypted = cipher.update(text);
    encrypted = Buffer.concat([encrypted, cipher.final()]);
    return iv.toString('hex') + ':' + encrypted.toString('hex');
}

function decrypt(text) {
    if (!text || !text.includes(':')) return text; 
    
    try {
        const textParts = text.split(':');
        const iv = Buffer.from(textParts.shift(), 'hex');
        const encryptedText = Buffer.from(textParts.join(':'), 'hex');
        const decipher = crypto.createDecipheriv('aes-256-cbc', ENCRYPTION_KEY, iv);
        let decrypted = decipher.update(encryptedText);
        decrypted = Buffer.concat([decrypted, decipher.final()]);
        return decrypted.toString();
    } catch (e) {
        console.error("Erreur de déchiffrement du mot de passe SMTP : La clé secrète a pu changer.");
        return null;
    }
}

module.exports = {
    getConfig, setConfig,
    getReservations, getReservation, addReservation, updateReservation, deleteReservation,
    getMarketingEmails, addMarketingEmail,
    addClickCollectOrder, getClickCollectOrders, updateClickCollectOrderStatus, updateClickCollectOrder, deleteClickCollectOrder,
    getIpState, saveIpState,
    encrypt, decrypt,
    dbInstance: db
};