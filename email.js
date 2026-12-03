const nodemailer = require('nodemailer');
const db = require('./database');
const fs = require('fs');
const path = require('path');

// Modèles par défaut si le restaurateur n'a rien configuré
const defaultTemplates = {
    confirmation: {
        enabled: true,
        subject: "Confirmation de votre réservation -  Bibani Pizza",
        body: "Bonjour <b>{nom}</b>,<br><br>Votre réservation pour <b>{personnes} personne(s)</b> le <b>{date}</b> à <b>{heure}</b> est bien confirmée.<br><br>En cas d'empêchement, n'hésitez pas à nous contacter.<br><br>À très vite ! 🍽️"
    },
    reminder: {
        enabled: true,
        subject: "Rappel : Votre table vous attend demain !",
        body: "Bonjour <b>{nom}</b>,<br><br>Petit rappel pour vous confirmer que nous vous attendons demain à <b>{heure}</b> pour votre table de <b>{personnes} personne(s)</b>.<br><br>À demain ! 🥂"
    },
    review: {
        enabled: true,
        subject: "Comment s'est passé votre repas ?",
        body: "Bonjour <b>{nom}</b>,<br><br>Nous espérons que vous avez passé un excellent moment hier !<br><br>Votre avis compte énormément pour faire vivre notre restaurant. Si vous avez apprécié votre expérience, merci de nous laisser 5 étoiles :<br><br><a href='#'>⭐⭐⭐⭐⭐ Évaluer sur Google</a><br><br>À très bientôt !"
    },
    cc_confirmation: {
        enabled: true,
        subject: "Confirmation de commande Click & Collect",
        body: "Bonjour <b>{nom}</b>,<br><br>Votre commande est bien confirmée et payée.<br>Elle sera prête pour un retrait le <b>{date}</b> à <b>{heure_retrait}</b>.<br><br><b>Votre commande :</b><br>{commande}<br><br>À très vite ! 🍽️"
    },
    cc_ready: {
        enabled: true,
        subject: "Votre commande est prête !",
        body: "Bonjour <b>{nom}</b>,<br><br>Bonne nouvelle, votre commande Click & Collect est prête et vous attend au restaurant !<br><br><b>Rappel de votre commande :</b><br>{commande}<br><br>À tout de suite ! 🏃‍♂️"
    },
    cc_review: {
        enabled: true,
        subject: "Comment s'est passé votre repas à emporter ?",
        body: "Bonjour <b>{nom}</b>,<br><br>Nous espérons que vous vous êtes régalé avec votre commande Click & Collect !<br><br>Votre avis est précieux pour nous. Si vous avez apprécié nos plats, merci de prendre une minute pour nous laisser 5 étoiles :<br><br><a href='#'>⭐⭐⭐⭐⭐ Évaluer sur Google</a><br><br>À très bientôt ! 🍕"
    }
};

async function getTransporter() {
    const config = db.getConfig('smtp') || {};
    
    if (!config.email || !config.appPassword) {
        return null;
    }

    const plainPassword = db.decrypt(config.appPassword);
    let transportConfig = {};

    if (config.provider === 'custom') {
        transportConfig = {
            host: config.smtpHost,
            port: parseInt(config.smtpPort),
            secure: config.smtpSecure, 
            auth: { user: config.email, pass: plainPassword }
        };
    } else {
        transportConfig = {
            service: 'gmail',
            auth: { user: config.email, pass: plainPassword }
        };
    }

    const transporter = nodemailer.createTransport(transportConfig);
    return { transporter, email: config.email, config };
}

async function verifySmtp(config) {
    try {
        let transportConfig = {};

        if (config.provider === 'custom') {
            transportConfig = {
                host: config.smtpHost,
                port: parseInt(config.smtpPort),
                secure: config.smtpSecure,
                auth: { user: config.email, pass: config.appPassword }
            };
        } else {
            transportConfig = {
                service: 'gmail',
                auth: { user: config.email, pass: config.appPassword }
            };
        }

        const transporter = nodemailer.createTransport(transportConfig);
        await transporter.verify();
        return true;
    } catch (error) {
        console.error("❌ Erreur de vérification SMTP :", error.message);
        return false;
    }
}

// Remplacer les variables de réservation
function replaceVars(text, r) {
    if (!text) return "";
    const dateFormatted = r.date + (r.year ? '/' + r.year : '');
    return text.replace(/{nom}/g, r.lastName)
               .replace(/{personnes}/g, r.partySize)
               .replace(/{date}/g, dateFormatted)
               .replace(/{heure}/g, r.time);
}

// Fonction pour récupérer le nom d'un plat depuis ses fichiers synchroniquement
function getPlateNameSync(plateId) {
    try {
        const infoPath = path.join(__dirname, 'public', 'assets', 'menu', `plate${plateId}`, 'info.txt');
        if (fs.existsSync(infoPath)) {
            const content = fs.readFileSync(infoPath, 'utf8');
            const match = content.match(/Name:\s*(.*)/);
            if (match) return match[1].trim();
        }
    } catch(e) {}
    return `Plat #${plateId}`;
}

// Remplacer les variables Click & Collect
function replaceCCVars(text, order) {
    if (!text) return "";
    
    let orderHtml = "<ul style='padding-left: 20px; list-style-type: none; margin: 0;'>";
    try {
        const items = JSON.parse(order.orderDetails);
        for(let item of items) {
            const name = getPlateNameSync(item.plateId);
            orderHtml += `<li style='margin-bottom: 5px;'><b>${item.quantity}x</b> ${name}</li>`;
        }
    } catch(e) {
        orderHtml += "<li>Erreur de lecture de la commande</li>";
    }
    orderHtml += "</ul>";

    return text.replace(/{nom}/g, order.customerName)
               .replace(/{date}/g, order.pickupDate)
               .replace(/{heure_retrait}/g, order.pickupTime)
               .replace(/{commande}/g, orderHtml);
}

// 1. Envoyer la Newsletter (Manuelle)
async function sendNewsletter(subject, message) {
    const smtpData = await getTransporter();
    if (!smtpData) return { success: false, message: "L'email d'expédition n'est pas configuré." };

    const emails = db.getMarketingEmails();
    if (emails.length === 0) return { success: false, message: "Aucun destinataire trouvé." };

    const recipientList = emails.map(e => e.email);
    try {
        await smtpData.transporter.sendMail({
            from: `"${smtpData.config.senderName || 'Bibani Pizza'}" <${smtpData.email}>`,
            bcc: recipientList,
            subject: subject,
            html: message 
        });
        return { success: true };
    } catch (error) {
        return { success: false, message: "Échec de l'envoi." };
    }
}

// 2. Envoyer la confirmation de Salle
async function sendConfirmation(reservation) {
    if (!reservation.email || reservation.email === 'N/A') return;
    
    const smtpData = await getTransporter();
    if (!smtpData) return;

    const tpl = smtpData.config.templates?.confirmation || defaultTemplates.confirmation;
    if (!tpl.enabled) return;

    const subject = replaceVars(tpl.subject, reservation);
    const htmlBody = replaceVars(tpl.body, reservation);
    
    try {
        await smtpData.transporter.sendMail({
            from: `"${smtpData.config.senderName || 'Bibani Pizza'}" <${smtpData.email}>`,
            to: reservation.email,
            subject: subject,
            html: htmlBody
        });
    } catch (e) { console.error("❌ Erreur envoi confirmation :", e.message); }
}

// 3. Envoyer la confirmation Click & Collect
async function sendCCConfirmation(order) {
    if (!order.customerEmail || order.customerEmail === 'N/A') return;
    
    const smtpData = await getTransporter();
    if (!smtpData) return;

    const tpl = smtpData.config.templates?.cc_confirmation || defaultTemplates.cc_confirmation;
    if (!tpl.enabled) return;

    const subject = replaceCCVars(tpl.subject, order);
    const htmlBody = replaceCCVars(tpl.body, order);

    try {
        await smtpData.transporter.sendMail({
            from: `"${smtpData.config.senderName || 'Bibani Pizza'}" <${smtpData.email}>`,
            to: order.customerEmail,
            subject: subject,
            html: htmlBody
        });
        console.log(`✅ Email confirmation Click & Collect envoyé à ${order.customerEmail}`);
    } catch (e) { console.error("❌ Erreur envoi confirmation C&C :", e.message); }
}

// 4. Envoyer "Commande Prête" Click & Collect
async function sendCCReady(order) {
    if (!order.customerEmail || order.customerEmail === 'N/A') return;
    
    const smtpData = await getTransporter();
    if (!smtpData) return;

    const tpl = smtpData.config.templates?.cc_ready || defaultTemplates.cc_ready;
    if (!tpl.enabled) return;

    const subject = replaceCCVars(tpl.subject, order);
    const htmlBody = replaceCCVars(tpl.body, order);

    try {
        await smtpData.transporter.sendMail({
            from: `"${smtpData.config.senderName || 'Bibani Pizza'}" <${smtpData.email}>`,
            to: order.customerEmail,
            subject: subject,
            html: htmlBody
        });
        console.log(`✅ Email "Commande Prête" envoyé à ${order.customerEmail}`);
    } catch (e) { console.error("❌ Erreur envoi Commande Prête :", e.message); }
}

// 5. Traiter les emails programmés automatiquement
async function processScheduledEmails() {
    const smtpData = await getTransporter();
    if (!smtpData) return; 

    const now = new Date();

    // --- A. TRAITEMENT DES RÉSERVATIONS EN SALLE ---
    const reservations = db.getReservations();
    const tplReminder = smtpData.config.templates?.reminder || defaultTemplates.reminder;
    const tplReview = smtpData.config.templates?.review || defaultTemplates.review;

    for (let r of reservations) {
        if (!r.email || r.email === 'N/A' || r.status === 'Annulé') continue;

        const [dd, mm] = r.date.split('/').map(Number);
        const [hh, min] = r.time.split(':').map(Number);
        const resDate = new Date(r.year, mm - 1, dd, hh, min);

        const diffMs = resDate - now;
        const diffHours = diffMs / (1000 * 60 * 60);

        // Rappel à l'avance (-24H)
        if (tplReminder.enabled && diffHours > 0 && diffHours <= 24 && !r.reminderSent) {
            const subject = replaceVars(tplReminder.subject, r);
            const htmlBody = replaceVars(tplReminder.body, r);
            try {
                await smtpData.transporter.sendMail({
                    from: `"${smtpData.config.senderName || 'Bibani Pizza'}" <${smtpData.email}>`,
                    to: r.email,
                    subject: subject,
                    html: htmlBody
                });
                r.reminderSent = true;
                db.updateReservation(r);
            } catch (e) { console.error(e); }
        }

        // Demande d'avis après le repas (+24H)
        if (tplReview.enabled && diffHours < -24 && diffHours >= -48 && !r.reviewSent) {
            const subject = replaceVars(tplReview.subject, r);
            const htmlBody = replaceVars(tplReview.body, r);
            try {
                await smtpData.transporter.sendMail({
                    from: `"${smtpData.config.senderName || 'Bibani Pizza'}" <${smtpData.email}>`,
                    to: r.email,
                    subject: subject,
                    html: htmlBody
                });
                r.reviewSent = true;
                db.updateReservation(r);
            } catch (e) { console.error(e); }
        }
    }

    // --- B. TRAITEMENT DES COMMANDES CLICK & COLLECT ---
    const ccOrders = db.getClickCollectOrders();
    const tplCCReview = smtpData.config.templates?.cc_review || defaultTemplates.cc_review;

    if (tplCCReview.enabled) {
        for (let o of ccOrders) {
            // Ignorer si annulé, si pas d'email ou si l'avis a DÉJÀ été envoyé
            if (!o.customerEmail || o.customerEmail === 'N/A' || o.status === 'Annulé' || o.reviewSent) continue;

            const dateParts = o.pickupDate.split('/');
            if (dateParts.length !== 3) continue; // Sécurité de formatage
            
            const dd = parseInt(dateParts[0], 10);
            const mm = parseInt(dateParts[1], 10);
            const yyyy = parseInt(dateParts[2], 10);
            
            const timeParts = (o.pickupTime || "00:00").split(':');
            const hh = parseInt(timeParts[0], 10);
            const min = parseInt(timeParts[1], 10);

            const pickupDateObj = new Date(yyyy, mm - 1, dd, hh, min);
            
            const diffMs = pickupDateObj - now;
            const diffHours = diffMs / (1000 * 60 * 60);

            // Si le retrait est passé depuis 24h à 48h
            if (diffHours < -24 && diffHours >= -48) {
                const subject = replaceCCVars(tplCCReview.subject, o);
                const htmlBody = replaceCCVars(tplCCReview.body, o);
                
                try {
                    await smtpData.transporter.sendMail({
                        from: `"${smtpData.config.senderName || 'Bibani Pizza'}" <${smtpData.email}>`,
                        to: o.customerEmail,
                        subject: subject,
                        html: htmlBody
                    });
                    console.log(`✅ Demande d'avis Click & Collect envoyée à ${o.customerEmail}`);
                    
                    // On enregistre dans la BDD que l'avis a bien été envoyé pour éviter les spams !
                    o.reviewSent = 1;
                    db.updateClickCollectOrder(o);
                } catch (e) { console.error(e); }
            }
        }
    }
}

module.exports = {
    sendNewsletter,
    sendConfirmation,
    processScheduledEmails,
    verifySmtp,
    sendCCConfirmation,
    sendCCReady
};