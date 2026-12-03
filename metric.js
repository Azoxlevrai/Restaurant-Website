const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

// Détection automatique du chemin de la base de données (dossier private ou racine)
const dbPath = fs.existsSync(path.join(__dirname, 'private', 'restaurant.db'))
    ? path.join(__dirname, 'private', 'restaurant.db')
    : path.join(__dirname, 'restaurant.db');

const db = new sqlite3.Database(dbPath);

// Initialisation de la table dédiée aux métriques
db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS metrics (
        id TEXT PRIMARY KEY,
        totalPageViews INTEGER DEFAULT 0,
        sessionCount INTEGER DEFAULT 0,
        totalTimeSeconds INTEGER DEFAULT 0,
        pagesViewed TEXT DEFAULT '{}',
        totalClicks TEXT DEFAULT '{}'
    )`);

    // S'assurer qu'il y a toujours une ligne unique 'main' pour stocker les stats globales
    db.run(`INSERT OR IGNORE INTO metrics (id) VALUES ('main')`, () => {
        migrateFromJson();
    });
});

/**
 * Migration : Transfère les anciennes stats du JSON vers la BDD
 */
function migrateFromJson() {
    const jsonPath = path.join(__dirname, 'metrics.json');
    if (fs.existsSync(jsonPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
            const views = data.totalPageViews || data.totalVisitors || 0;
            const sessions = data.sessionCount || 0;
            const time = data.totalTimeSeconds || 0;
            const pages = JSON.stringify(data.pagesViewed || {});
            const clicks = JSON.stringify(data.totalClicks || {});

            db.run(`UPDATE metrics SET 
                totalPageViews = totalPageViews + ?,
                sessionCount = sessionCount + ?,
                totalTimeSeconds = totalTimeSeconds + ?,
                pagesViewed = ?,
                totalClicks = ?
                WHERE id = 'main' AND totalPageViews = 0`, 
                [views, sessions, time, pages, clicks],
                (err) => {
                    if (!err) {
                        fs.renameSync(jsonPath, path.join(__dirname, 'metrics_migrated.json'));
                        console.log("[Metrics] Données JSON migrées avec succès vers SQLite.");
                    }
                }
            );
        } catch (e) {
            console.error("[Metrics] Erreur lors de la migration JSON:", e);
        }
    }
}

/**
 * Lit les métriques globales et l'historique quotidien
 */
function getMetrics() {
    return new Promise((resolve, reject) => {
        db.all(`SELECT * FROM metrics ORDER BY id ASC`, (err, rows) => {
            if (err || !rows || rows.length === 0) {
                resolve({ 
                    main: { totalPageViews: 0, totalClicks: {}, totalTimeSeconds: 0, sessionCount: 0, pagesViewed: {} }, 
                    daily: [] 
                });
            } else {
                let main = null;
                let daily = [];

                rows.forEach(row => {
                    const parsedRow = {
                        id: row.id,
                        totalPageViews: row.totalPageViews,
                        sessionCount: row.sessionCount,
                        totalTimeSeconds: row.totalTimeSeconds,
                        pagesViewed: JSON.parse(row.pagesViewed || '{}'),
                        totalClicks: JSON.parse(row.totalClicks || '{}')
                    };
                    
                    if (row.id === 'main') {
                        main = parsedRow;
                    } else {
                        daily.push(parsedRow);
                    }
                });

                if (!main) main = { totalPageViews: 0, totalClicks: {}, totalTimeSeconds: 0, sessionCount: 0, pagesViewed: {} };
                resolve({ main, daily });
            }
        });
    });
}

/**
 * Met à jour une ligne spécifique dans la BDD (Globale ou Quotidienne)
 */
function updateRow(id, data) {
    if (data.type === 'pageview') {
        const page = data.page || 'unknown';
        db.get(`SELECT pagesViewed FROM metrics WHERE id = ?`, [id], (err, row) => {
            if (!err && row) {
                let pages = {};
                try { pages = JSON.parse(row.pagesViewed); } catch(e) {}
                pages[page] = (pages[page] || 0) + 1;
                db.run(`UPDATE metrics SET totalPageViews = totalPageViews + 1, pagesViewed = ? WHERE id = ?`, [JSON.stringify(pages), id]);
            }
        });
    }

    if (data.type === 'click') {
        const target = data.target || 'unnamed_element';
        db.get(`SELECT totalClicks FROM metrics WHERE id = ?`, [id], (err, row) => {
            if (!err && row) {
                let clicks = {};
                try { clicks = JSON.parse(row.totalClicks); } catch(e) {}
                clicks[target] = (clicks[target] || 0) + 1;
                db.run(`UPDATE metrics SET totalClicks = ? WHERE id = ?`, [JSON.stringify(clicks), id]);
            }
        });
    }

    if (data.type === 'session_end' && data.duration) {
        const durationSec = Math.floor(data.duration / 1000);
        db.run(`UPDATE metrics SET totalTimeSeconds = totalTimeSeconds + ?, sessionCount = sessionCount + 1 WHERE id = ?`, [durationSec, id]);
    }
}

/**
 * Enregistre un événement et l'applique à la fois au TOTAL et à AUJOURD'HUI
 */
function track(data) {
    if (!data || typeof data !== 'object') return;

    // Obtenir la date du jour au format YYYY-MM-DD
    const today = new Date().toISOString().split('T')[0];

    // S'assurer que la ligne pour aujourd'hui existe, puis mettre à jour les deux
    db.run(`INSERT OR IGNORE INTO metrics (id) VALUES (?)`, [today], () => {
        updateRow('main', data);
        updateRow(today, data);
    });
}

/**
 * Génère le script JS à injecter dans le navigateur
 */
function getTrackingScript() {
    return `
    <script>
    (function() {
        const startTime = Date.now();
        const pagePath = window.location.pathname;

        // 1. Track Pageview
        fetch('/api/metrics/track', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'pageview', page: pagePath })
        }).catch(() => {});

        // 2. Track Clicks
        document.addEventListener('click', function(e) {
            const target = e.target.closest('button, a, .clickable, input[type="submit"]');
            if (target) {
                const label = target.innerText.trim().substring(0, 30) || target.value || target.id || target.className || 'Bouton inconnu';
                fetch('/api/metrics/track', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ type: 'click', target: label })
                }).catch(() => {});
            }
        });

        // 3. Track Temps passé
        window.addEventListener('visibilitychange', function() {
            if (document.visibilityState === 'hidden') {
                const duration = Date.now() - startTime;
                const data = JSON.stringify({ type: 'session_end', duration: duration });
                const blob = new Blob([data], { type: 'application/json' });
                navigator.sendBeacon('/api/metrics/track', blob);
            }
        });
    })();
    </script>
    `;
}

module.exports = { track, getTrackingScript, getMetrics };