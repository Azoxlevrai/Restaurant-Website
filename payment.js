const express = require('express');
const router = express.Router();
const db = require('./database');
const emailHandler = require('./email'); // Import du système de mail

// --- ROUTE WEBHOOK ---
router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    
    const stripeConfig = db.getConfig('stripe_config');
    const stripeKey = stripeConfig && stripeConfig.secretKey ? db.decrypt(stripeConfig.secretKey) : null;
    const endpointSecret = stripeConfig && stripeConfig.webhookSecret ? db.decrypt(stripeConfig.webhookSecret) : null;
    
    if (!stripeKey || stripeKey.trim() === '') {
        console.error("❌ [Webhook Stripe] Clé Stripe manquante dans la base de données.");
        return res.status(400).send("Webhook Error: Missing Stripe Key");
    }

    if (!endpointSecret || endpointSecret.trim() === '') {
        console.error("❌ [Webhook Stripe] Secret Webhook manquant dans la base de données.");
        return res.status(400).send("Webhook Error: Missing Webhook Secret");
    }

    const stripe = require('stripe')(stripeKey);
    const sig = req.headers['stripe-signature'];
    let event;

    try {
        // La méthode constructEvent protège automatiquement contre les attaques par "Rejeu" (Replay Attacks)
        // car elle vérifie le timestamp de la signature Stripe (tolérance de 5 minutes par défaut).
        event = stripe.webhooks.constructEvent(req.body, sig, endpointSecret);
    } catch (err) {
        console.error(`❌ [Webhook Stripe] Échec de la vérification de signature : ${err.message}`);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    // Gestion des différents types d'événements Stripe
    switch (event.type) {
        
        // 1. La session de paiement est complétée (le client a validé la page Stripe)
        case 'checkout.session.completed': {
            const session = event.data.object;
            const orderId = session.metadata.orderId;

            // SÉCURITÉ : On vérifie que le paiement est RÉELLEMENT abouti et payé immédiatement (ex: Carte bancaire standard)
            if (orderId && session.payment_status === 'paid') {
                const orders = db.getClickCollectOrders();
                const order = orders.find(o => o.id === orderId);
                
                // IDEMPOTENCE : On met à jour et on envoie l'email SEULEMENT si la commande n'a pas DÉJÀ été marquée comme Payée.
                // Cela protège le système si Stripe décide d'envoyer le Webhook 2 fois par erreur.
                if (order && order.status !== 'Payé') {
                    db.updateClickCollectOrderStatus(orderId, 'Payé');
                    console.log(`✅ [Webhook Stripe] Commande ${orderId} marquée comme payée (Instantané).`);
                    
                    order.status = 'Payé';
                    emailHandler.sendCCConfirmation(order);
                }
            } else if (orderId && session.payment_status !== 'paid') {
                console.warn(`⚠️ [Webhook Stripe] Session complétée mais paiement en attente/asynchrone (Statut: ${session.payment_status}) pour la commande ${orderId}.`);
            } else {
                console.warn("⚠️ [Webhook Stripe] Paiement reçu, mais aucun orderId trouvé dans les métadonnées.");
            }
            break;
        }

        // 2. CORRECTION : Un paiement différé/asynchrone vient d'être validé par la banque (ex: SEPA)
        case 'checkout.session.async_payment_succeeded': {
            const session = event.data.object;
            const orderId = session.metadata.orderId;

            if (orderId) {
                const orders = db.getClickCollectOrders();
                const order = orders.find(o => o.id === orderId);
                
                if (order && order.status !== 'Payé') {
                    db.updateClickCollectOrderStatus(orderId, 'Payé');
                    console.log(`✅ [Webhook Stripe] Commande ${orderId} marquée comme payée (Asynchrone validé).`);
                    
                    order.status = 'Payé';
                    emailHandler.sendCCConfirmation(order);
                }
            }
            break;
        }

        // 3. CORRECTION : Un paiement différé/asynchrone vient d'être refusé par la banque (fonds insuffisants, etc.)
        case 'checkout.session.async_payment_failed': {
            const session = event.data.object;
            const orderId = session.metadata.orderId;

            if (orderId) {
                db.updateClickCollectOrderStatus(orderId, 'Échec Paiement');
                console.log(`❌ [Webhook Stripe] Le paiement asynchrone a échoué pour la commande ${orderId}.`);
            }
            break;
        }
            
        // 4. La session a expiré avant que le client ne paie (il a fermé la page et n'est jamais revenu)
        case 'checkout.session.expired': {
            const expiredSession = event.data.object;
            const expiredOrderId = expiredSession.metadata.orderId;
            
            if (expiredOrderId) {
                 db.updateClickCollectOrderStatus(expiredOrderId, 'Annulé');
                 console.log(`❌ [Click & Collect] Commande ${expiredOrderId} annulée (session expirée) via Webhook.`);
            }
            break;
        }
    }

    // Stripe s'attend toujours à recevoir une réponse 200 très rapidement, sinon il renverra le webhook en boucle
    res.json({ received: true });
});

module.exports = router;