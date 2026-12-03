const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// Chemin vers la base de données principale (dossier private)
const DB_PATH = path.join(__dirname, 'private', 'restaurant.db');

async function runPurge() {
    console.log("--- Démarrage de la procédure de purge légale ---");
    
    // Connexion à la base de données
    const db = new sqlite3.Database(DB_PATH, (err) => {
        if (err) {
            console.error("Erreur de connexion à restaurant.db:", err.message);
            return;
        }
    });

    try {
        const today = new Date();
        
        // 10 ans : Durée max de conservation légale/comptable des réservations
        const tenYearsAgo = new Date(today);
        tenYearsAgo.setFullYear(tenYearsAgo.getFullYear() - 10);
        const tenYearsAgoStr = tenYearsAgo.toISOString().split('T')[0];

        // 3 ans : Durée max de conservation des consentements marketing (RGPD)
        const threeYearsAgo = new Date(today);
        threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);
        const threeYearsAgoStr = threeYearsAgo.toISOString().split('T')[0];

        // 6 mois : Purge des logs de sécurité contre le bruteforce (recommandation CNIL)
        const sixMonthsAgoMs = Date.now() - (180 * 24 * 60 * 60 * 1000);

        // --- ETAPE 1 : PURGE DÉFINITIVE DES RESERVATIONS (10 ANS) ---
        db.run(`DELETE FROM reservations WHERE date < ?`, [tenYearsAgoStr], function(err) {
            if (err) {
                console.error("Erreur purge reservations 10 ans:", err);
            } else if (this.changes > 0) {
                console.log(`✓ PURGE LÉGALE : ${this.changes} anciennes réservations (>10 ans) définitivement supprimées.`);
            } else {
                console.log(`✓ PURGE LÉGALE : Aucune réservation de plus de 10 ans à supprimer.`);
            }
        });

        // --- ETAPE 2 : PURGE DES EMAILS MARKETING (3 ANS) ---
        db.run(`DELETE FROM marketing_emails WHERE consentDate < ?`, [threeYearsAgoStr], function(err) {
            if (err) {
                console.error("Erreur purge emails marketing:", err);
            } else if (this.changes > 0) {
                console.log(`✓ PURGE LÉGALE : ${this.changes} emails de prospection (>3 ans) définitivement supprimés.`);
            } else {
                console.log(`✓ PURGE LÉGALE : Aucun email de prospection obsolète à supprimer.`);
            }
        });

        // --- ETAPE 3 : PURGE DES LOGS DE SECURITE / IPS (6 MOIS) ---
        db.run(`DELETE FROM bad_ips WHERE lastRequestTime < ?`, [sixMonthsAgoMs], function(err) {
            if (err) {
                console.error("Erreur purge bad_ips:", err);
            } else if (this.changes > 0) {
                console.log(`✓ PURGE LÉGALE : ${this.changes} adresses IP obsolètes (>6 mois) retirées de la liste de blocage.`);
            } else {
                console.log(`✓ PURGE LÉGALE : Aucun log de sécurité obsolète à purger.`);
            }
        });

    } catch (error) {
        console.error("Erreur globale du script de purge :", error);
    } finally {
        // Fermeture propre de la connexion une fois terminé
        db.close((err) => {
            if (err) {
                console.error("Erreur lors de la fermeture de la base:", err.message);
            } else {
                console.log("--- Fin de la procédure de purge ---");
            }
        });
    }
}

// Exportation pour permettre l'appel depuis server.js
module.exports = {
    runPurge
};