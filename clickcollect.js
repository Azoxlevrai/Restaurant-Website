const express = require('express');
const router = express.Router();
const db = require('./database');
const fs = require('fs');
const path = require('path');
const emailHandler = require('./email'); // Import du système de mail

// --- FONCTION DE SÉCURITÉ : VÉRIFICATION DES HORAIRES ---
function isStoreOpen(dateStr, dateObj, hh, min) {
    const schedule = db.getConfig('schedule') || { weekly: {}, special: {} };
    const dayOfWeek = dateObj.getDay();
    const reqTime = hh * 60 + min;

    let dayData = null;
    
    // Vérifier s'il y a un horaire spécial pour cette date précise
    if (schedule.special && schedule.special[dateStr]) {
        dayData = schedule.special[dateStr];
    } 
    // Sinon vérifier l'horaire normal pour ce jour de la semaine
    else if (schedule.weekly && schedule.weekly.hasOwnProperty(dayOfWeek)) {
        dayData = schedule.weekly[dayOfWeek];
    }

    if (dayData) {
        // Format ancien (tableau de 48 booléens)
        if (dayData.length === 48 && typeof dayData[0] === 'boolean') {
            const slotIndex = hh * 2 + (min >= 30 ? 1 : 0);
            return dayData[slotIndex] === true;
        } 
        // Nouveau format (tableau de plages horaires {start, end})
        else if (Array.isArray(dayData)) {
            if (dayData.length === 0) return false; // Fermé
            for (let r of dayData) {
                if (!r.start || !r.end) continue;
                let [sh, sm] = r.start.replace('h', ':').split(':').map(Number);
                let [eh, em] = r.end.replace('h', ':').split(':').map(Number);
                let startMins = sh * 60 + (sm || 0);
                let endMins = eh * 60 + (em || 0);
                if (reqTime >= startMins && reqTime <= endMins) return true; // Ouvert
            }
            return false; // Fermé
        }
    }
    
    // Si aucun horaire n'est défini dans l'admin, on bloque par sécurité 
    const hasWeeklyData = Object.keys(schedule.weekly || {}).length > 0;
    return !hasWeeklyData;
}

// --- NOUVELLE ROUTE : STATUT DU CLICK & COLLECT ---
// Permet au frontend de savoir si Stripe est entièrement configuré
router.get('/status', (req, res) => {
    const stripeConfig = db.getConfig('stripe_config');
    const hasSecret = !!(stripeConfig && stripeConfig.secretKey && stripeConfig.secretKey.trim() !== '');
    const hasWebhook = !!(stripeConfig && stripeConfig.webhookSecret && stripeConfig.webhookSecret.trim() !== '');
    
    // Le C&C n'est activé que si les DEUX clés sont présentes
    res.json({ enabled: hasSecret && hasWebhook });
});

// Route pour recevoir une nouvelle commande Click & Collect depuis le frontend
router.post('/order', async (req, res) => {
    try {
        // --- 1. VÉRIFICATION STRICTE DES DEUX CLÉS STRIPE ---
        const stripeConfig = db.getConfig('stripe_config');
        const stripeKey = stripeConfig && stripeConfig.secretKey ? db.decrypt(stripeConfig.secretKey) : null;
        const webhookKey = stripeConfig && stripeConfig.webhookSecret ? db.decrypt(stripeConfig.webhookSecret) : null;
        
        // Si l'une des deux clés manque, on refuse catégoriquement la commande !
        if (!stripeKey || stripeKey.trim() === '' || !webhookKey || webhookKey.trim() === '') {
            return res.status(500).json({ success: false, message: "Le paiement en ligne n'est pas encore complètement configuré par le restaurant. (Clé Stripe ou Secret Webhook manquant)" });
        }
        
        // Initialisation de Stripe
        const stripe = require('stripe')(stripeKey);

        const { order, customer } = req.body;

        // 2. Validation de base des données
        if (!order || !Array.isArray(order) || order.length === 0) {
            return res.status(400).json({ success: false, message: "Le panier est vide ou invalide." });
        }
        
        // SÉCURITÉ : Limite de la taille du panier pour éviter un Déni de Service (DoS) sur la lecture des fichiers
        if (order.length > 50) {
            return res.status(400).json({ success: false, message: "Le panier contient trop d'articles différents." });
        }

        if (!customer || !customer.name || !customer.email || !customer.pickupDate || !customer.pickupTime) {
            return res.status(400).json({ success: false, message: "Vos coordonnées et la date/heure de retrait sont requises." });
        }

        // --- Vérification stricte de la date et de l'heure côté serveur ---
        const [dd, mm, yyyy] = customer.pickupDate.split('/').map(Number);
        const [hh, min] = customer.pickupTime.split(':').map(Number);
        const pickupDateObj = new Date(yyyy, mm - 1, dd, hh, min);
        
        // A. Vérifier que la date n'est pas dans le passé
        if (pickupDateObj < new Date()) {
            return res.status(400).json({ success: false, message: "La date et l'heure de retrait sélectionnées sont déjà passées." });
        }

        // B. Vérifier que le restaurant est ouvert à cette heure
        if (!isStoreOpen(customer.pickupDate, pickupDateObj, hh, min)) {
            return res.status(400).json({ success: false, message: "Le restaurant est fermé à la date et l'heure de retrait demandées." });
        }
        // ----------------------------------------------------------------------------

        // 3. PRÉPARATION DU PAIEMENT STRIPE ET SANITIZATION (Sécurisé côté serveur)
        const lineItems = [];
        const sanitizedOrder = []; // Panier sécurisé pour la base de données

        for (const item of order) {
            // SÉCURITÉ : Empêcher le Path Traversal en forçant l'ID en un entier propre
            const safePlateId = parseInt(item.plateId, 10);
            
            // SÉCURITÉ : Validation stricte des quantités (anti-crash Stripe)
            const safeQuantity = parseInt(item.quantity, 10);

            if (isNaN(safePlateId) || isNaN(safeQuantity) || safeQuantity <= 0 || safeQuantity > 100) {
                return res.status(400).json({ success: false, message: "Un article ou sa quantité est invalide." });
            }

            const plateDir = path.join(__dirname, 'public', 'assets', 'menu', `plate${safePlateId}`);
            let plateName = `Plat #${safePlateId}`;
            let platePrice = 0;

            if (fs.existsSync(path.join(plateDir, 'info.txt'))) {
                const infoText = fs.readFileSync(path.join(plateDir, 'info.txt'), 'utf8');
                
                const nameMatch = infoText.match(/Name:\s*(.*)/);
                if (nameMatch) plateName = nameMatch[1].trim();

                const priceMatch = infoText.match(/Price:\s*(.*)/);
                if (priceMatch) {
                    const priceStr = priceMatch[1].replace(',', '.').replace(/[^0-9.]/g, '');
                    if (priceStr) {
                        platePrice = Math.round(parseFloat(priceStr) * 100);
                    }
                }
            }

            // --- SÉCURITÉ: Refuser l'ajout d'un plat sans prix valide ---
            if (platePrice <= 0 || isNaN(platePrice)) {
                return res.status(400).json({ success: false, message: `L'article "${plateName}" n'est pas disponible en Click & Collect.` });
            }

            lineItems.push({
                price_data: {
                    currency: 'eur',
                    product_data: {
                        name: plateName,
                    },
                    unit_amount: platePrice,
                },
                quantity: safeQuantity,
            });
            
            // Enregistrement de l'article assaini pour la BDD
            sanitizedOrder.push({
                plateId: safePlateId,
                quantity: safeQuantity
            });
        }

        if (lineItems.length === 0) {
            return res.status(400).json({ success: false, message: "Erreur de calcul du prix des articles (panier invalide)." });
        }

        // 4. Création de la commande dans la base de données avec les données assainies
        const orderId = 'CC-' + Date.now();
        const newOrder = {
            id: orderId,
            customerName: customer.name,
            customerEmail: customer.email,
            orderDetails: JSON.stringify(sanitizedOrder), // Utilisation du tableau sécurisé
            status: 'En attente de paiement', // Le statut changera manuellement ou via webhook
            createdAt: new Date().toISOString(),
            pickupDate: customer.pickupDate,
            pickupTime: customer.pickupTime
        };
        
        db.addClickCollectOrder(newOrder);

        // 5. Gestion du consentement Marketing
        if (customer.marketingConsent) {
            db.addMarketingEmail({
                email: customer.email,
                lastName: customer.name,
                consentDate: new Date().toISOString()
            });
        }

        // 6. Création de la session Stripe Checkout
        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            customer_email: customer.email,
            line_items: lineItems,
            mode: 'payment',
            success_url: `${req.protocol}://${req.get('host')}/menu.html?session_id={CHECKOUT_SESSION_ID}&success=true`,
            cancel_url: `${req.protocol}://${req.get('host')}/menu.html?canceled=true`,
            metadata: {
                orderId: orderId 
            }
        });

        console.log(`✅ [Click & Collect] Commande (ID: ${orderId}) créée. Redirection vers Stripe...`);
        res.json({ success: true, url: session.url });

    } catch (error) {
        console.error("❌ Erreur lors de la création de la commande ou de la session Stripe :", error);
        res.status(500).json({ success: false, message: "Configuration Stripe invalide ou erreur réseau côté serveur." });
    }
});

// Vérification de secours (si le webhook a du retard ou est mal configuré)
router.post('/verify-payment', async (req, res) => {
    try {
        const { sessionId } = req.body;
        if (!sessionId) return res.status(400).json({ success: false, message: "ID de session manquant" });

        const stripeConfig = db.getConfig('stripe_config');
        const stripeKey = stripeConfig && stripeConfig.secretKey ? db.decrypt(stripeConfig.secretKey) : null;
        if (!stripeKey) return res.status(500).json({ success: false });

        const stripe = require('stripe')(stripeKey);
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        
        if (session && session.payment_status === 'paid') {
            const orderId = session.metadata.orderId;
            const orders = db.getClickCollectOrders();
            const order = orders.find(o => o.id === orderId);
            
            // Sécurité : On met à jour et on envoie l'email SEULEMENT si la commande n'a pas DÉJÀ été marquée comme Payée par le Webhook
            if (order && order.status !== 'Payé') {
                db.updateClickCollectOrderStatus(orderId, 'Payé');
                order.status = 'Payé';
                emailHandler.sendCCConfirmation(order); // Envoi du mail de confirmation
            }
            
            return res.json({ success: true });
        } else {
            return res.status(400).json({ success: false, message: "Paiement non confirme par Stripe." });
        }
    } catch (error) {
        console.error("Erreur lors de la vérification du paiement :", error);
        res.status(500).json({ success: false });
    }
});

// Routes Admin pour récupérer / mettre à jour / supprimer
router.get('/admin/orders', (req, res) => {
    if (!req.session || !req.session.isAdmin) return res.status(401).send();
    try {
        res.json(db.getClickCollectOrders());
    } catch (error) {
        res.status(500).json({ message: "Erreur serveur" });
    }
});

router.post('/admin/update', (req, res) => {
    if (!req.session || !req.session.isAdmin) return res.status(401).send();
    try {
        const orders = db.getClickCollectOrders();
        const oldOrder = orders.find(o => o.id === req.body.id);
        
        db.updateClickCollectOrder(req.body);

        // ENVOI DE L'EMAIL "COMMANDE PRÊTE" (Uniquement si le statut vient de passer à "Prêt")
        if (oldOrder && oldOrder.status !== 'Prêt' && req.body.status === 'Prêt') {
            emailHandler.sendCCReady(req.body);
        }

        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ message: "Erreur serveur" });
    }
});

router.post('/admin/delete', (req, res) => {
    if (!req.session || !req.session.isAdmin) return res.status(401).send();
    try {
        db.deleteClickCollectOrder(req.body.id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ message: "Erreur serveur" });
    }
});

module.exports = router;