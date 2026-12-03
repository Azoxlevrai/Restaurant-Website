require('dotenv').config();
const express = require('express');
const session = require('express-session');
const SqliteStore = require('better-sqlite3-session-store')(session); // INTÉGRATION STORE SQLITE
const Database = require('better-sqlite3'); // NÉCESSAIRE POUR LE STORE
const fs = require('fs');
const path = require('path');
const https = require('https'); 
const { Server } = require('socket.io');

// Nouveaux modules de sécurité, de performance et d'image
const helmet = require('helmet');
const compression = require('compression');
const sharp = require('sharp'); // INTÉGRATION DE SHARP (CDN Local / AVIF)

const emailHandler = require('./email');
const loginHandler = require('./login'); 
const db = require('./database'); // INTÉGRATION SQLITE
const archive = require('./archive'); // INTÉGRATION DE L'ARCHIVAGE LÉGAL
const metricsHandler = require('./metric'); // SYSTÈME DE MÉTRIQUES BDD
const clickCollectRouter = require('./clickcollect'); // INTÉGRATION CLICK & COLLECT
const paymentRouter = require('./payment'); // INTÉGRATION DES WEBHOOKS STRIPE

const app = express();

// --- SÉCURITÉ ET PERFORMANCES ---
app.use(helmet({
    contentSecurityPolicy: false, 
}));
app.use(compression()); 

// --- CONFIGURATION SSL ---
let server;
try {
    const options = {
        key: fs.readFileSync(path.join(__dirname, 'ssl', 'key.pem')),
        cert: fs.readFileSync(path.join(__dirname, 'ssl', 'cert.pem'))
    };
    server = https.createServer(options, app);
    console.log("Démarrage du serveur en mode HTTPS...");
} catch (err) {
    console.error("Certificats SSL non trouvés. Repli sur le mode HTTP pour les tests locaux.");
    const http = require('http');
    server = http.createServer(app);
}

const io = new Server(server);
const PORT = process.env.PORT || 3000;

// --- ROUTE WEBHOOK STRIPE ---
// IMPORTANT : Doit être déclaré AVANT app.use(express.json())
app.use('/api/payment', paymentRouter);

app.use(express.json({ limit: '10mb' }));

// CORRECTION FUITE DE MÉMOIRE : Remplacement de MemoryStore par SqliteStore
const PRIVATE_DIR = path.join(__dirname, 'private');
if (!fs.existsSync(PRIVATE_DIR)) fs.mkdirSync(PRIVATE_DIR, { recursive: true });

const sessionDb = new Database(path.join(PRIVATE_DIR, 'sessions.db'));
const sessionStore = new SqliteStore({
    client: sessionDb,
    expired: {
        clear: true,
        intervalMs: 15 * 60 * 1000 // Nettoyage automatique des sessions expirées toutes les 15 minutes
    }
});

app.use(session({
    store: sessionStore,
    secret: process.env.SESSION_SECRET || 'restaurant-secret-key-fallback',
    resave: false,
    saveUninitialized: false,
    cookie: { 
        maxAge: 24 * 60 * 60 * 1000, 
        httpOnly: true,
        secure: true 
    }
}));

// --- MIDDLEWARE DE PROTECTION DES ROUTES ADMIN ---
const protectedRoutes = ['/admin', '/admin.html', '/email', '/email.html', '/horaire', '/horaire.html', '/metric', '/metric.html', '/stripe_settings.html', '/settings', '/settings.html'];

app.use((req, res, next) => {
    if (protectedRoutes.includes(req.path)) {
        if (!req.session.isAdmin) {
            return res.redirect('/login');
        }
    }
    next();
});

// --- MIDDLEWARE D'INJECTION DE TRACKING ---
app.use((req, res, next) => {
    let filePath = '';
    
    if (req.path === '/') {
        filePath = path.join(__dirname, 'public', 'index.html');
    } else if (req.path.endsWith('.html')) {
        filePath = path.join(__dirname, 'public', req.path);
    } else {
        const potentialPath = path.join(__dirname, 'public', req.path + '.html');
        if (fs.existsSync(potentialPath)) {
            filePath = potentialPath;
        }
    }

    if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        fs.readFile(filePath, 'utf8', (err, data) => {
            if (err) return next(); 
            
            if (data.includes('</body>')) {
                const script = metricsHandler.getTrackingScript();
                const injectedData = data.replace('</body>', script + '\n</body>');
                res.type('html').send(injectedData);
            } else {
                res.type('html').send(data);
            }
        });
    } else {
        next(); 
    }
});

// --- FICHIERS STATIQUES (Correction du cache pour les images) ---
app.use(express.static('public', { 
    extensions: ['html'],
    setHeaders: (res, filePath) => {
        // Désactive le cache pour le dossier assets afin que les nouvelles images s'affichent instantanément
        if (filePath.includes('/assets/')) {
            res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        }
    }
}));

// --- ROUTE CLICK & COLLECT ---
app.use('/api/click-collect', clickCollectRouter);

// --- ROUTE DE TRACKING DES MÉTRIQUES (ANONYME) ---
app.post('/api/metrics/track', express.text({ type: '*/*' }), (req, res) => {
    let data = req.body;
    if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch (e) { data = null; }
    }
    if (data) {
        metricsHandler.track(data);
    }
    res.sendStatus(204); 
});

// --- ROUTE ADMIN POUR VOIR LES STATS (CONNECTÉ À LA DB) ---
app.get('/api/admin/metrics', async (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    try {
        const metrics = await metricsHandler.getMetrics();
        res.json(metrics);
    } catch (e) {
        res.status(500).json({ message: "Erreur lors de la récupération des statistiques" });
    }
});

// --- DOSSIERS ---
const MENU_DIR = path.join(__dirname, 'public', 'assets', 'menu');
if (!fs.existsSync(MENU_DIR)) fs.mkdirSync(MENU_DIR, { recursive: true });

const GALLERY_DIR = path.join(__dirname, 'public', 'assets', 'galerie');
if (!fs.existsSync(GALLERY_DIR)) fs.mkdirSync(GALLERY_DIR, { recursive: true });

// --- ROUTE CAPTCHA ---
app.get('/api/admin/captcha', (req, res) => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; 
    let captchaText = '';
    for(let i=0; i<5; i++) captchaText += chars.charAt(Math.floor(Math.random() * chars.length));
    
    req.session.captcha = captchaText;
    
    const svg = `
    <svg width="150" height="50" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="#ecf0f1"/>
        <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="monospace" font-size="26" font-weight="bold" fill="#2c3e50" letter-spacing="4">${captchaText}</text>
        <line x1="10" y1="20" x2="140" y2="30" stroke="#7f8c8d" stroke-width="2" opacity="0.6"/>
        <line x1="20" y1="40" x2="130" y2="10" stroke="#95a5a6" stroke-width="2" opacity="0.6"/>
    </svg>`;
    
    res.type('svg').send(svg);
});

function getClientIp(req) {
    return req.headers['x-forwarded-for'] || req.socket.remoteAddress;
}

// --- ROUTES D'AUTHENTIFICATION OTP ---
app.post('/api/admin/request-code', async (req, res) => {
    const ip = getClientIp(req);
    const result = await loginHandler.requestNewCode(req, ip, req.body.captcha, req.session.captcha);
    
    if (result.success) {
        req.session.captcha = null; 
        res.json(result);
    } else {
        res.status(429).json(result);
    }
});

app.post('/api/admin/login', (req, res) => {
    const ip = getClientIp(req);
    const result = loginHandler.verifyCode(req, ip, req.body.code);
    
    if (result.success) {
        req.session.isAdmin = true; 
        return res.json({ success: true }); 
    }
    res.status(401).json(result);
});

// --- ROUTE MASTER LOGIN ---
app.post('/api/admin/master-login', (req, res) => {
    const ip = getClientIp(req);
    const result = loginHandler.verifyMasterKey(ip, req.body.masterKey);
    
    if (result.success) {
        req.session.isAdmin = true; 
        return res.json({ success: true }); 
    }
    res.status(401).json(result);
});

app.post('/api/admin/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true });
});

// --- NOUVELLE ROUTE : DÉCONNECTER TOUS DES APPAREILS ---
app.post('/api/admin/logout-all', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    
    // On vide entièrement le store de session.
    sessionStore.clear((err) => {
        if (err) {
            console.error("Erreur lors de la déconnexion globale:", err);
            return res.status(500).json({ success: false });
        }
        res.json({ success: true });
    });
});

// --- AIDE À LA VALIDATION ---
function isValid(data) {
    const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/; 
    const phoneRegex = /^[0-9\s+]{8,15}$/;        
    const dateRegex = /^(0[1-9]|[12][0-9]|3[01])\/(0[1-9]|1[0-2])$/; 
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; 
    
    // L'email est maintenant obligatoire
    if (!data.email || !emailRegex.test(data.email)) return false;
    
    // Le téléphone est maintenant optionnel
    if (data.phone && !phoneRegex.test(data.phone)) return false;
    
    return timeRegex.test(data.time) && dateRegex.test(data.date);
}

// --- LOGIQUE HORAIRES ---
async function isStoreOpen(dateStr, year, timeStr) {
    const fullDate = `${dateStr}/${year}`;
    const [dd, mm] = dateStr.split('/').map(Number);
    const dateObj = new Date(year, mm - 1, dd);
    const dayOfWeek = dateObj.getDay(); 
    const [hh, min] = timeStr.split(':').map(Number);
    const reqTime = hh * 60 + min;

    let schedule = db.getConfig('schedule') || { weekly: {}, special: {} };

    const checkRanges = (dayData) => {
        if (!dayData) return false;
        if (dayData.length === 48 && typeof dayData[0] === 'boolean') {
            const slotIndex = hh * 2 + (min >= 30 ? 1 : 0);
            return dayData[slotIndex] === true;
        }
        if (Array.isArray(dayData)) {
            if (dayData.length === 0) return false;
            for (let r of dayData) {
                if (!r.start || !r.end) continue;
                let [sh, sm] = r.start.replace('h', ':').split(':').map(Number);
                let [eh, em] = r.end.replace('h', ':').split(':').map(Number);
                let startMins = sh * 60 + (sm || 0);
                let endMins = eh * 60 + (em || 0);
                if (reqTime >= startMins && reqTime <= endMins) return true;
            }
        }
        return false;
    };

    if (schedule.special && schedule.special[fullDate]) return checkRanges(schedule.special[fullDate]);
    if (schedule.weekly && schedule.weekly.hasOwnProperty(dayOfWeek)) return checkRanges(schedule.weekly[dayOfWeek]);
    const hasWeeklyData = Object.keys(schedule.weekly).length > 0;
    return hasWeeklyData ? false : true; 
}

// --- LOGIQUE CAPACITÉ ---
async function checkCapacity(dateStr, year, timeStr, partySize) {
    let settings = db.getConfig('settings') || { totalSeats: 30, avgDuration: 90 };

    // 1. Extraction de TOUS les paramètres
    const avgDuration = parseInt(settings.avgDuration) || 90; 
    const lateTolerance = parseInt(settings.lateTolerance) || 0;
    const maxGroupSize = parseInt(settings.maxGroupSize) || 0; 
    const walkInMargin = parseInt(settings.walkInMargin) || 0;
    const noShowRate = parseInt(settings.noShowRate) || 0;
    const lateRate = parseInt(settings.lateRate) || 0;

    const tables2 = parseInt(settings.tables2) || 0;
    const tables4 = parseInt(settings.tables4) || 0;
    const tables6 = parseInt(settings.tables6) || 0;
    const combinableTables = settings.combinableTables !== false; 
    
    const hasTableInventory = (tables2 > 0 || tables4 > 0 || tables6 > 0);

    let totalSeats = parseInt(settings.totalSeats) || 30;
    if (hasTableInventory) {
        totalSeats = (tables2 * 2) + (tables4 * 4) + (tables6 * 6);
    }

    if (maxGroupSize > 0 && partySize > maxGroupSize) {
        return { allowed: false, message: `Les réservations en ligne sont limitées à ${maxGroupSize} personnes maximum par groupe.` };
    }

    const overbookFactor = 1 - (Math.min(noShowRate + lateRate, 99) / 100);
    const walkInFactor = 1 - (walkInMargin / 100);
    const capacityMultiplier = walkInFactor / overbookFactor;

    const reservableSeats = Math.floor(totalSeats * capacityMultiplier);

    let reservations = db.getReservations() || [];
    const activeStatuses = ['Confirmé', 'Arrivé', 'En cours']; 
    
    const dateRes = reservations.filter(r => 
        r.date === dateStr && 
        r.year === year && 
        (!r.status || activeStatuses.includes(r.status))
    );

    const [reqHH, reqMin] = timeStr.split(':').map(Number);
    const reqStart = reqHH * 60 + reqMin;
    const reqEnd = reqStart + avgDuration + lateTolerance; 

    for (let t = reqStart; t < reqEnd; t += 5) {
        let overlappingParties = [];
        
        for (let r of dateRes) {
            const [rHH, rMin] = r.time.split(':').map(Number);
            const rStart = rHH * 60 + rMin;
            const rEnd = rStart + avgDuration + lateTolerance; 
            
            if (t >= rStart && t < rEnd) {
                overlappingParties.push(parseInt(r.partySize));
            }
        }
        
        overlappingParties.push(partySize); 
        
        const totalOverlappingSeats = overlappingParties.reduce((a, b) => a + b, 0);
        if (totalOverlappingSeats > reservableSeats) {
            return { allowed: false, message: "Désolé, nous n'avons plus la capacité suffisante à cet horaire." };
        }

        if (hasTableInventory) {
            let availableT6 = Math.ceil(tables6 * capacityMultiplier);
            let availableT4 = Math.ceil(tables4 * capacityMultiplier);
            let availableT2 = Math.ceil(tables2 * capacityMultiplier);
            
            overlappingParties.sort((a, b) => b - a);
            
            for (let g of overlappingParties) {
                let seated = false;
                
                if (g > 4 && availableT6 > 0) { availableT6--; seated = true; }
                else if (g > 2 && g <= 4) {
                    if (availableT4 > 0) { availableT4--; seated = true; }
                    else if (availableT6 > 0) { availableT6--; seated = true; }
                }
                else if (g <= 2) {
                    if (availableT2 > 0) { availableT2--; seated = true; }
                    else if (availableT4 > 0) { availableT4--; seated = true; }
                    else if (availableT6 > 0) { availableT6--; seated = true; }
                }
                
                if (!seated) {
                    if (!combinableTables) {
                        return { allowed: false, message: "Pas de configuration de table disponible pour un groupe de cette taille." };
                    }
                    
                    let rem = g;
                    while (rem > 0) {
                        if (availableT6 > 0) { availableT6--; rem -= 6; }
                        else if (availableT4 > 0) { availableT4--; rem -= 4; }
                        else if (availableT2 > 0) { availableT2--; rem -= 2; }
                        else {
                            return { allowed: false, message: "Tables insuffisantes pour combiner et accueillir ce groupe." };
                        }
                    }
                }
            }
        }
    }

    return { allowed: true };
}

// --- ROUTES RÉSERVATIONS ---
app.post('/api/reserve', async (req, res) => {
    if (!isValid(req.body)) return res.status(400).json({ message: "Format invalide pour l'heure, la date, l'email ou le téléphone." });

    const { lastName, email, partySize, phone, date, time, manualYear, marketingConsent } = req.body;
    const year = manualYear ? parseInt(manualYear) : new Date().getFullYear();
    const parsedPartySize = parseInt(partySize);

    const open = await isStoreOpen(date, year, time);
    if (!open) return res.status(400).json({ message: "Le restaurant est fermé à cette heure." });

    const capacityCheck = await checkCapacity(date, year, time, parsedPartySize);
    if (!capacityCheck.allowed) return res.status(400).json({ message: capacityCheck.message });

    const newRes = { 
        id: Date.now().toString(), lastName, email: email, partySize: parsedPartySize, 
        phone: phone || 'Non fourni', time, year, date, reminderSent: false, reviewSent: false, status: "Confirmé"
    };

    db.addReservation(newRes);
    io.emit('new-booking-update');
    emailHandler.sendConfirmation(newRes);
    
    if (marketingConsent && email) {
        db.addMarketingEmail({ email, lastName, consentDate: new Date().toISOString() });
    }
    res.json({ message: "Réservation confirmée !" });
});

app.get('/api/admin/schedule', (req, res) => {
    res.json(db.getConfig('schedule') || { weekly: {}, special: {} });
});

app.post('/api/admin/schedule', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    db.setConfig('schedule', req.body);
    res.json({ success: true });
});

app.get('/api/admin/settings', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    res.json(db.getConfig('settings') || { totalSeats: 30, avgDuration: 90 });
});

app.post('/api/admin/settings', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    db.setConfig('settings', req.body);
    res.json({ success: true });
});

app.get('/api/admin/list', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    res.json(db.getReservations() || []);
});

app.post('/api/admin/update', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    const { id, lastName, email, partySize, phone, time, date, manualYear, status } = req.body;
    
    const r = db.getReservation(id);
    if (r) {
        if (lastName) r.lastName = lastName;
        if (email !== undefined) r.email = email || 'N/A';
        if (partySize) r.partySize = parseInt(partySize);
        if (phone !== undefined) r.phone = phone || 'Non fourni';
        if (time) r.time = time;
        if (date) r.date = date;
        if (manualYear) r.year = parseInt(manualYear);
        if (status) r.status = status;

        db.updateReservation(r);
        io.emit('new-booking-update');
        res.json({ success: true });
    } else {
        res.status(404).json({ success: false, message: "Réservation introuvable" });
    }
});

app.post('/api/admin/delete', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    db.deleteReservation(req.body.id);
    io.emit('new-booking-update');
    res.json({ success: true });
});

app.get('/api/admin/status', (req, res) => { res.json({ isAdmin: !!req.session.isAdmin }); });

// --- ROUTES DE MODIFICATION DE CONTENU ---
app.post('/api/admin/variables', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    
    const { nomDuSite, TypeResto, adresseRestaurant, couleurPrincipale, couleurSecondaire, couleurSurvol } = req.body;
    
    const content = `// Les variables
const nomDuSite = "${nomDuSite.replace(/"/g, '\\"')}";
const TypeResto = "${TypeResto.replace(/"/g, '\\"')}";
const adresseRestaurant = "${adresseRestaurant.replace(/"/g, '\\"')}";

// Mise à jour du titre de l'onglet
document.title = nomDuSite + " | " + TypeResto;

// Création de la balise <nom-resto>
class NomResto extends HTMLElement {
    connectedCallback() { this.innerHTML = nomDuSite; }
}
if (!customElements.get('nom-resto')) customElements.define('nom-resto', NomResto);

// Création de la balise <adresse-resto>
class AdresseResto extends HTMLElement {
    connectedCallback() { this.innerHTML = adresseRestaurant; }
}
if (!customElements.get('adresse-resto')) customElements.define('adresse-resto', AdresseResto);

// Variables CSS
const couleurPrincipale = "${couleurPrincipale}";
const couleurSecondaire = "${couleurSecondaire}";
const couleurSurvol = "${couleurSurvol}";

document.documentElement.style.setProperty('--vert-italie', couleurPrincipale);
document.documentElement.style.setProperty('--rouge-italie', couleurSecondaire);
document.documentElement.style.setProperty('--rouge-fonce', couleurSurvol);
`;

    fs.writeFile(path.join(__dirname, 'public', 'assets', 'variable.js'), content, (err) => res.json({ success: !err }));
});

app.post('/api/admin/contact', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    fs.writeFile(path.join(__dirname, 'public', 'assets', 'contact.txt'), req.body.text, (err) => res.json({ success: !err }));
});

app.post('/api/admin/about', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    fs.writeFile(path.join(__dirname, 'public', 'assets', 'about.txt'), req.body.text, (err) => res.json({ success: !err }));
});

app.post('/api/admin/hero-title', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    fs.writeFile(path.join(__dirname, 'public', 'assets', 'hero-title.txt'), req.body.text, (err) => res.json({ success: !err }));
});

app.post('/api/admin/hero-subtitle', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    fs.writeFile(path.join(__dirname, 'public', 'assets', 'hero-subtitle.txt'), req.body.text, (err) => res.json({ success: !err }));
});

app.post('/api/admin/legal', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    fs.writeFile(path.join(__dirname, 'public', 'assets', 'legal.json'), JSON.stringify(req.body.data, null, 2), (err) => res.json({ success: !err }));
});

app.post('/api/admin/privacy', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    fs.writeFile(path.join(__dirname, 'public', 'assets', 'privacy.json'), JSON.stringify(req.body.data, null, 2), (err) => res.json({ success: !err }));
});

// ROUTE IMAGE MISE À JOUR AVEC SHARP (Génère AVIF et JPG et modifie l'HTML dynamiquement)
app.post('/api/admin/image', async (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    
    try {
        const buffer = Buffer.from(req.body.image.replace(/^data:image\/\w+;base64,/, ""), 'base64');
        
        // 1. Création d'un nom de fichier unique avec date, heure, minutes et secondes
        const now = new Date();
        const timestamp = now.getFullYear().toString() +
            String(now.getMonth() + 1).padStart(2, '0') +
            String(now.getDate()).padStart(2, '0') + '_' +
            String(now.getHours()).padStart(2, '0') +
            String(now.getMinutes()).padStart(2, '0') +
            String(now.getSeconds()).padStart(2, '0');

        const baseName = `Home_image_${timestamp}`;
        
        // 2. Sauvegarde en AVIF (Ultra compressé, qualité 70, redimensionné Full HD si besoin)
        await sharp(buffer)
            .resize({ width: 1920, height: 1080, fit: 'inside', withoutEnlargement: true })
            .avif({ quality: 70, effort: 4 })
            .toFile(path.join(__dirname, 'public', 'assets', `${baseName}.avif`));
            
        // 3. Sauvegarde en JPG classique (Fallback pour les vieux navigateurs, redimensionné Full HD si besoin)
        await sharp(buffer)
            .resize({ width: 1920, height: 1080, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 80 })
            .toFile(path.join(__dirname, 'public', 'assets', `${baseName}.jpg`));
            
        // 4. Mettre à jour index.html pour refléter le nouveau nom (Essentiel pour le SEO et le cache)
        const indexPath = path.join(__dirname, 'public', 'index.html');
        if (fs.existsSync(indexPath)) {
            let html = fs.readFileSync(indexPath, 'utf8');
            // Remplace n'importe quelle ancienne variante "Home_image" (ex: Home_image_20231012.jpg)
            html = html.replace(/Home_image(?:_[0-9_]+)?\.(avif|jpg)/g, `${baseName}.$1`);
            fs.writeFileSync(indexPath, html);
        }

        // 4.bis Mettre à jour contact.html pour utiliser la même image
        const contactPath = path.join(__dirname, 'public', 'contact.html');
        if (fs.existsSync(contactPath)) {
            let htmlContact = fs.readFileSync(contactPath, 'utf8');
            htmlContact = htmlContact.replace(/Home_image(?:_[0-9_]+)?\.(avif|jpg)/g, `${baseName}.$1`);
            fs.writeFileSync(contactPath, htmlContact);
        }

        // 5. Nettoyer les anciennes images pour préserver l'espace disque
        const assetsDir = path.join(__dirname, 'public', 'assets');
        if (fs.existsSync(assetsDir)) {
            const files = fs.readdirSync(assetsDir);
            files.forEach(file => {
                // On supprime les fichiers qui commencent par Home_image, mais on épargne ceux qu'on vient de créer
                if (file.startsWith('Home_image') && 
                    file !== `${baseName}.avif` && 
                    file !== `${baseName}.jpg` && 
                    (file.endsWith('.jpg') || file.endsWith('.avif'))) {
                    try { fs.unlinkSync(path.join(assetsDir, file)); } catch(e) {}
                }
            });
        }
            
        res.json({ success: true, baseName: baseName });
    } catch (error) {
        console.error("Erreur lors de la conversion de l'image de couverture:", error);
        res.status(500).json({ success: false });
    }
});

// --- NOUVELLE ROUTE : MISE À JOUR DE LA FAVICON ---
app.post('/api/admin/favicon', async (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    
    try {
        const buffer = Buffer.from(req.body.image.replace(/^data:image\/\w+;base64,/, ""), 'base64');
        const publicDir = path.join(__dirname, 'public');
        
        // 1. Sauvegarde en favicon-16x16.png (Redimensionné et coupé en carré parfait)
        await sharp(buffer)
            .resize({ width: 16, height: 16, fit: 'cover', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toFile(path.join(publicDir, 'favicon-16x16.png'));
            
        // 2. Sauvegarde en favicon-32x32.png
        await sharp(buffer)
            .resize({ width: 32, height: 32, fit: 'cover', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toFile(path.join(publicDir, 'favicon-32x32.png'));
            
        // 3. Sauvegarde en favicon.ico 
        // Note: C'est techniquement un PNG que nous renommons en .ico, 
        // tous les navigateurs modernes l'acceptent parfaitement de cette façon.
        await sharp(buffer)
            .resize({ width: 32, height: 32, fit: 'cover', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toFile(path.join(publicDir, 'favicon.ico'));
            
        res.json({ success: true });
    } catch (error) {
        console.error("Erreur lors de la conversion de la favicon:", error);
        res.status(500).json({ success: false });
    }
});


// --- GESTION DU MENU ---
app.get('/api/menu/sections', (req, res) => {
    res.json(db.getConfig('menu_sections') || [{id: "default", name: "Nos Plats"}]);
});

app.post('/api/admin/menu/sections', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    db.setConfig('menu_sections', req.body.sections);
    res.json({ success: true });
});

// ROUTE IMAGE DU MENU MISE À JOUR AVEC SHARP ET DATES DYNAMIQUES
app.post('/api/admin/menu/save', async (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    let { id, name, price, description, sectionId, image } = req.body;
    if (price && !price.includes('€')) price = price.trim() + ' €';

    let targetId = 1;
    if (id) {
        targetId = parseInt(id, 10);
        if (isNaN(targetId)) return res.status(400).json({ success: false, message: "ID de plat invalide." });
    } else {
        while (fs.existsSync(path.join(MENU_DIR, `plate${targetId}`))) targetId++;
    }

    const plateDir = path.join(MENU_DIR, `plate${targetId}`);
    if (!fs.existsSync(plateDir)) fs.mkdirSync(plateDir, { recursive: true });

    // Récupérer le nom de base de l'image existante s'il y en a une, sinon par défaut 'image'
    let imageBaseName = 'image';
    const infoPath = path.join(plateDir, 'info.txt');
    if (fs.existsSync(infoPath)) {
        const oldText = fs.readFileSync(infoPath, 'utf8');
        const match = oldText.match(/Image:\s*(.+)/);
        if (match) imageBaseName = match[1].trim();
    }

    // Si une NOUVELLE image est fournie, on génère un nom de fichier horodaté
    if (image) {
        const now = new Date();
        const timestamp = now.getFullYear().toString() +
            String(now.getMonth() + 1).padStart(2, '0') +
            String(now.getDate()).padStart(2, '0') + '_' +
            String(now.getHours()).padStart(2, '0') +
            String(now.getMinutes()).padStart(2, '0') +
            String(now.getSeconds()).padStart(2, '0');
        imageBaseName = `image_${timestamp}`;
    }

    // Sauvegarde en BDD (Sécurisation pour écrire le prix vide de façon sûre)
    fs.writeFileSync(infoPath, `Name: ${name}\nPrice: ${price || ''}\nDescription: ${description || ''}\nSection: ${sectionId || 'default'}\nImage: ${imageBaseName}`);

    if (image) {
        // Nettoyage de toutes les anciennes images du dossier (évite d'entasser les vieilles photos)
        try {
            const files = fs.readdirSync(plateDir);
            files.forEach(file => {
                // On supprime toute image ne correspondant pas au tout nouveau nom généré
                if (file.startsWith('image') && file !== `${imageBaseName}.avif` && file !== `${imageBaseName}.jpg`) {
                    try { fs.unlinkSync(path.join(plateDir, file)); } catch(e) {}
                }
            });
        } catch(e) {}
        
        try {
            const buffer = Buffer.from(image.replace(/^data:image\/\w+;base64,/, ""), 'base64');
            
            // Conversion AVIF pour les plats, redimensionné Full HD
            await sharp(buffer)
                .resize({ width: 1920, height: 1080, fit: 'inside', withoutEnlargement: true })
                .avif({ quality: 70, effort: 4 })
                .toFile(path.join(plateDir, `${imageBaseName}.avif`));
                
            // Fallback en JPG, redimensionné Full HD
            await sharp(buffer)
                .resize({ width: 1920, height: 1080, fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 80 })
                .toFile(path.join(plateDir, `${imageBaseName}.jpg`));
                
        } catch (error) {
            console.error("Erreur de traitement d'image pour le menu:", error);
            return res.status(500).json({ success: false, message: "Erreur de compression d'image." });
        }
    }
    res.json({ success: true });
});

app.post('/api/admin/menu/delete', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    const safeId = parseInt(req.body.id, 10);
    if (isNaN(safeId)) return res.status(400).json({ success: false, message: "ID de plat invalide." });

    const plateDir = path.join(MENU_DIR, `plate${safeId}`);
    if (fs.existsSync(plateDir)) fs.rmSync(plateDir, { recursive: true, force: true });
    res.json({ success: true });
});

// --- GESTION DE LA GALERIE ---
app.get('/api/gallery/images', (req, res) => {
    try {
        if (!fs.existsSync(GALLERY_DIR)) return res.json([]);
        
        const files = fs.readdirSync(GALLERY_DIR);
        const imageBases = new Set();
        
        files.forEach(file => {
            if (file.endsWith('.avif') || file.endsWith('.png')) {
                const baseName = file.substring(0, file.lastIndexOf('.'));
                imageBases.add(baseName);
            }
        });
        
        const sortedImages = Array.from(imageBases).sort().reverse().map(base => ({ baseName: base }));
        res.json(sortedImages);
    } catch (e) {
        res.status(500).json({ error: "Erreur lecture galerie" });
    }
});

app.post('/api/admin/gallery/upload', async (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    
    try {
        const buffer = Buffer.from(req.body.image.replace(/^data:image\/\w+;base64,/, ""), 'base64');
        
        const now = new Date();
        const timestamp = now.getFullYear().toString() +
            String(now.getMonth() + 1).padStart(2, '0') +
            String(now.getDate()).padStart(2, '0') + '_' +
            String(now.getHours()).padStart(2, '0') +
            String(now.getMinutes()).padStart(2, '0') +
            String(now.getSeconds()).padStart(2, '0');

        const baseName = `gal_${timestamp}`;
        
        await sharp(buffer)
            .resize({ width: 1980, height: 1080, fit: 'inside', withoutEnlargement: true })
            .avif({ quality: 70, effort: 4 })
            .toFile(path.join(GALLERY_DIR, `${baseName}.avif`));
            
        await sharp(buffer)
            .resize({ width: 1980, height: 1080, fit: 'inside', withoutEnlargement: true })
            .png({ quality: 80 })
            .toFile(path.join(GALLERY_DIR, `${baseName}.png`));
            
        res.json({ success: true, baseName: baseName });
    } catch (error) {
        console.error("Erreur d'upload galerie:", error);
        res.status(500).json({ success: false });
    }
});

app.post('/api/admin/gallery/delete', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    
    try {
        const baseName = req.body.baseName;
        if (!baseName || baseName.includes('/') || baseName.includes('\\')) {
            return res.status(400).json({ success: false });
        }

        const avifPath = path.join(GALLERY_DIR, `${baseName}.avif`);
        const pngPath = path.join(GALLERY_DIR, `${baseName}.png`);

        if (fs.existsSync(avifPath)) fs.unlinkSync(avifPath);
        if (fs.existsSync(pngPath)) fs.unlinkSync(pngPath);

        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false });
    }
});

// --- GESTION EMAILS ET SMTP ---
app.get('/api/admin/smtp', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    const config = db.getConfig('smtp') || { email: '', provider: 'gmail' };
    
    // SÉCURITÉ : On s'assure que le mot de passe (même chiffré) n'est jamais renvoyé au navigateur
    if (config.appPassword) {
        delete config.appPassword;
    }
    
    res.json(config);
});

app.post('/api/admin/smtp', async (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    const existingConfig = db.getConfig('smtp') || {};
    const newConfig = { ...existingConfig, ...req.body };
    
    // On isole le mot de passe en texte clair (s'il vient d'être tapé, sinon on déchiffre l'ancien)
    // pour que le serveur SMTP puisse le tester
    let plainPasswordToTest = req.body.appPassword || (existingConfig.appPassword ? db.decrypt(existingConfig.appPassword) : '');
    
    if (req.body.isSmtpUpdate) {
        let configToTest = {
            email: req.body.email || existingConfig.email,
            appPassword: plainPasswordToTest, // Mot de passe clair pour le test
            provider: req.body.provider || existingConfig.provider || 'gmail',
            smtpHost: req.body.smtpHost !== undefined ? req.body.smtpHost : existingConfig.smtpHost,
            smtpPort: req.body.smtpPort !== undefined ? req.body.smtpPort : existingConfig.smtpPort,
            smtpSecure: req.body.smtpSecure !== undefined ? req.body.smtpSecure : existingConfig.smtpSecure
        };
        
        if (configToTest.email && configToTest.appPassword) {
            const isValidSmtp = await emailHandler.verifySmtp(configToTest);
            if (!isValidSmtp) {
                return res.status(400).json({ 
                    success: false, 
                    message: "Identifiants ou paramètres SMTP invalides. Connexion refusée par le serveur." 
                });
            }
        } else {
            return res.status(400).json({ success: false, message: "Email et mot de passe requis." });
        }
    }

    delete newConfig.isSmtpUpdate;
    
    // Chiffrement avant sauvegarde dans la BDD
    if (req.body.appPassword) {
        newConfig.appPassword = db.encrypt(req.body.appPassword);
    } else if (existingConfig.appPassword) {
        newConfig.appPassword = existingConfig.appPassword; // On garde l'ancien mot de passe chiffré
    }
    
    db.setConfig('smtp', newConfig);
    res.json({ success: true });
});

app.post('/api/admin/smtp/disconnect', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    db.setConfig('smtp', {});
    res.json({ success: true });
});

app.get('/api/admin/emails', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    res.json(db.getMarketingEmails());
});

app.post('/api/admin/send-email', async (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    const result = await emailHandler.sendNewsletter(req.body.subject, req.body.message);
    res.status(result.success ? 200 : 400).json(result);
});

// --- NOUVELLES ROUTES : PARAMÈTRES STRIPE SÉCURISÉS ---
const nodemailer = require('nodemailer');

app.post('/api/admin/stripe/request-code', async (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    
    // Génération du code à 6 chiffres
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    req.session.stripeCode = code;
    req.session.stripeCodeExpiry = Date.now() + 10 * 60 * 1000; // Valide 10 minutes

    const adminConfig = db.getConfig('admin_config');

    // On vérifie que la configuration email de l'admin (utilisée pour le login) est bien présente
    if (!adminConfig || !adminConfig.senderEmail || !adminConfig.senderPass || !adminConfig.ownerEmail) {
        return res.status(500).json({ success: false, message: "L'email administrateur doit être configuré pour activer la sécurité." });
    }

    try {
        const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: { user: adminConfig.senderEmail, pass: db.decrypt(adminConfig.senderPass) }
        });
        
        await transporter.sendMail({
            from: `"Sécurité Restaurant" <${adminConfig.senderEmail}>`,
            to: adminConfig.ownerEmail, // On envoie sur l'email du propriétaire
            subject: "Code de sécurité - Configuration Stripe",
            text: `Alerte de Sécurité: Un accès à la configuration de la carte bancaire Stripe a été demandé.\n\nVotre code de vérification est : ${code}\n\nS'il ne s'agit pas de vous, modifiez immédiatement votre mot de passe d'administration.`
        });
        res.json({ success: true });
    } catch (e) {
        console.error("Erreur envoi OTP Stripe:", e);
        res.status(500).json({ success: false, message: "Erreur lors de l'envoi de l'email" });
    }
});

app.post('/api/admin/stripe/verify-access', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    if (req.session.stripeCode && req.session.stripeCode === req.body.code && Date.now() < req.session.stripeCodeExpiry) {
        req.session.stripeVerified = true;
        req.session.stripeCode = null; // Consume the code
        res.json({ success: true });
    } else {
        res.status(401).json({ success: false, message: "Code invalide ou expiré" });
    }
});

app.get('/api/admin/stripe/config', (req, res) => {
    if (!req.session.isAdmin) return res.status(401).send();
    
    // Vérifie si le gérant a passé l'étape du code d'accès par e-mail
    if (!req.session.stripeVerified) return res.status(403).json({ locked: true });

    const config = db.getConfig('stripe_config') || {};
    let maskedKey = '';
    let maskedWebhook = '';
    
    // Masquage visuel de la clé secrète
    if (config.secretKey) {
        const dec = db.decrypt(config.secretKey);
        if (dec && dec.length > 8) {
            maskedKey = dec.substring(0, 8) + '...' + dec.substring(dec.length - 4);
        }
    }

    // Masquage visuel du webhook
    if (config.webhookSecret) {
        const decWh = db.decrypt(config.webhookSecret);
        if (decWh && decWh.length > 8) {
            maskedWebhook = decWh.substring(0, 8) + '...' + decWh.substring(decWh.length - 4);
        }
    }

    res.json({ locked: false, maskedKey, maskedWebhook });
});

app.post('/api/admin/stripe/save', (req, res) => {
    if (!req.session.isAdmin || !req.session.stripeVerified) return res.status(401).send();

    // Vérifie le code UNE NOUVELLE FOIS au moment de la sauvegarde (Signature Finale)
    if (req.session.stripeCode && req.session.stripeCode === req.body.code && Date.now() < req.session.stripeCodeExpiry) {
        
        // IMPORTANT : On récupère l'ancienne config pour ne pas l'écraser bêtement !
        const currentConfig = db.getConfig('stripe_config') || {};
        const newConfig = { ...currentConfig };

        // GESTION DE LA SUPPRESSION OU DE LA MISE À JOUR (Secret Key)
        if (req.body.deleteSecretKey) {
            delete newConfig.secretKey;
        } else if (req.body.secretKey) {
            newConfig.secretKey = db.encrypt(req.body.secretKey);
        }
        
        // GESTION DE LA SUPPRESSION OU DE LA MISE À JOUR (Webhook)
        if (req.body.deleteWebhookSecret) {
            delete newConfig.webhookSecret;
        } else if (req.body.webhookSecret) {
            newConfig.webhookSecret = db.encrypt(req.body.webhookSecret);
        }

        // On sauvegarde l'objet fusionné dans la base de données
        // Grâce à ce processus, si la clé a été retirée de l'objet, elle est effacée de la BDD.
        db.setConfig('stripe_config', newConfig);

        req.session.stripeCode = null; // On "brule" le code après usage
        console.log("✅ Configuration Stripe mise à jour (Payment + Webhook).");
        res.json({ success: true });
    } else {
        res.status(401).json({ success: false, message: "Code de validation final invalide ou expiré." });
    }
});
// --- FIN ROUTES STRIPE ---

// GESTION ERREUR 404
app.use((req, res) => {
    res.status(404).sendFile(path.join(__dirname, 'public', 'error_404.html'));
});

// --- SYSTÈME DE SAUVEGARDE (BACKUP) ---
function performBackup() {
    const dbPath = path.join(__dirname, 'private', 'restaurant.db');
    const backupDir = path.join(__dirname, 'private', 'backup');
    const backupPath = path.join(backupDir, 'backup.db');

    try {
        if (!fs.existsSync(backupDir)) {
            fs.mkdirSync(backupDir, { recursive: true });
        }

        if (fs.existsSync(backupPath)) {
            fs.unlinkSync(backupPath);
        }

        fs.copyFileSync(dbPath, backupPath);
        console.log(`[Backup] Sauvegarde hebdomadaire de la base de données réussie : ${backupPath}`);
    } catch (err) {
        console.error("[Backup] Erreur lors de la sauvegarde :", err);
    }
}

// --- GÉNÉRATION AUTOMATIQUE DU SITEMAP ---
function generateSitemap() {
    try {
        const publicDir = path.join(__dirname, 'public');
        const variablesPath = path.join(publicDir, 'assets', 'variable.js');
        const sitemapPath = path.join(publicDir, 'sitemap.xml');

        // 1. Extraire le nom de domaine depuis variable.js
        let domain = 'https://siteweb.com'; // Fallback par défaut
        if (fs.existsSync(variablesPath)) {
            const varContent = fs.readFileSync(variablesPath, 'utf8');
            const match = varContent.match(/const\s+domainName\s*=\s*['"]([^'"]+)['"]/);
            if (match && match[1]) {
                domain = match[1];
            }
        }

        // Nettoyage de l'URL pour retirer l'éventuel slash final
        domain = domain.replace(/\/$/, '');

        // 2. Scanner les fichiers HTML du répertoire "public"
        if (!fs.existsSync(publicDir)) return;
        const files = fs.readdirSync(publicDir);
        const htmlFiles = files.filter(file => file.endsWith('.html'));

        // Liste des fichiers à exclure (les pages d'administration, erreurs, réglages, etc.)
        const excludedFiles = ['admin.html', 'email.html', 'horaire.html', 'metric.html', 'stripe_settings.html', 'settings.html', 'error_404.html', 'admin-master.html', 'stripesettings.html', 'template.html'];

        // 3. Construire le fichier XML du sitemap
        let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
        xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n';
        xml += '        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n';
        xml += '        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9\n';
        xml += '        http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">\n';

        htmlFiles.forEach(file => {
            if (!excludedFiles.includes(file)) {
                // Lecture de la date de modification du fichier
                const filePath = path.join(publicDir, file);
                const stats = fs.statSync(filePath);
                
                // Formater la date en YYYY-MM-DD
                const lastmod = stats.mtime.toISOString().split('T')[0];

                // Pour index.html, on n'affiche que la racine
                const urlPath = file === 'index.html' ? '' : `/${file}`;
                
                // Calcul de la priorité et de la fréquence de changement selon la page
                let priority = '0.5';
                let changefreq = 'monthly';
                
                if (file === 'index.html') {
                    priority = '1.0';
                    changefreq = 'daily';
                } else if (file === 'menu.html' || file === 'reservations.html') {
                    priority = '0.8';
                    changefreq = 'weekly';
                } else if (file === 'contact.html') {
                    priority = '0.7';
                    changefreq = 'monthly';
                }

                xml += `    <url>\n`;
                xml += `        <loc>${domain}${urlPath}</loc>\n`;
                xml += `        <lastmod>${lastmod}</lastmod>\n`;
                xml += `        <changefreq>${changefreq}</changefreq>\n`;
                xml += `        <priority>${priority}</priority>\n`;
                xml += `    </url>\n`;
            }
        });

        xml += '</urlset>';

        // 4. Écrire/Écraser le fichier sitemap.xml
        fs.writeFileSync(sitemapPath, xml, 'utf8');
        console.log(`[Sitemap] sitemap.xml complet généré avec succès pour le domaine : ${domain}`);

    } catch (error) {
        console.error("[Sitemap] Erreur lors de la génération automatique du sitemap :", error);
    }
}

// --- PLANIFICATION DES TÂCHES ---
function scheduleWeeklyPurge() {
    const now = new Date();
    const nextExecution = new Date();

    let daysUntilSunday = 7 - now.getDay();
    if (daysUntilSunday === 7 && now.getHours() < 3) {
        daysUntilSunday = 0; 
    }

    nextExecution.setDate(now.getDate() + daysUntilSunday);
    nextExecution.setHours(3, 0, 0, 0); 

    if (now.getTime() >= nextExecution.getTime()) {
        nextExecution.setDate(nextExecution.getDate() + 7);
    }

    const timeUntilExecution = nextExecution.getTime() - now.getTime();
    console.log(`[Archivage] Prochaine purge légale planifiée le : ${nextExecution.toLocaleString()}`);

    setTimeout(() => {
        archive.runPurge();
        performBackup();
        scheduleWeeklyPurge();
    }, timeUntilExecution);
}

server.listen(PORT, "0.0.0.0", () => {
    console.log(`Serveur en écoute sur le port ${PORT}`);
    emailHandler.processScheduledEmails?.();
    setInterval(() => emailHandler.processScheduledEmails?.(), 15 * 60 * 1000); 
    
    // Générer le sitemap au démarrage
    generateSitemap(); 
    
    scheduleWeeklyPurge();
});