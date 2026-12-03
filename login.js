const nodemailer = require('nodemailer');
const crypto = require('crypto');
const db = require('./database');

// NOTE : Les variables globales "currentCode" et "codeExpiry" ont été supprimées 
// pour éviter les bugs de concurrence et isoler chaque administrateur dans sa session.

function maskEmail(email) {
    if (!email || !email.includes('@')) return "l'adresse configurée";
    const [localPart, domain] = email.split('@');
    if (localPart.length <= 3) return localPart + '***@' + domain;
    return localPart.substring(0, 3) + '*'.repeat(localPart.length - 3) + '@' + domain;
}

// L'objet "req" a été ajouté dans les paramètres pour accéder à la session
async function requestNewCode(req, ip, captchaInput, expectedCaptcha) {
    const now = Date.now();
    const state = db.getIpState(ip);
    
    // 1. Vérification du Ban de 30 minutes (9 échecs)
    if (state.bannedUntil && now < state.bannedUntil) {
        const remaining = Math.ceil((state.bannedUntil - now) / 1000);
        return { success: false, message: `IP Bannie. Veuillez patienter ${remaining} secondes.`, globalCooldown: remaining };
    }

    // 2. Vérification du verrouillage intermédiaire de 3 minutes (3 échecs)
    if (state.cooldownUntil && now < state.cooldownUntil) {
        const remaining = Math.ceil((state.cooldownUntil - now) / 1000);
        return { success: false, message: `Système verrouillé. Veuillez patienter ${remaining} secondes.`, globalCooldown: remaining };
    }

    // 3. Vérification du délai anti-spam d'email (30s)
    if (now < state.lastRequestTime + 30000) {
        const remaining = Math.ceil(((state.lastRequestTime + 30000) - now) / 1000);
        return { success: false, message: `Veuillez patienter ${remaining} secondes avant un nouvel envoi.`, emailCooldown: remaining };
    }

    // 4. Vérification du CAPTCHA
    if (!captchaInput || !expectedCaptcha || captchaInput.toUpperCase() !== expectedCaptcha.toUpperCase()) {
        return { success: false, message: "CAPTCHA incorrect ou expiré." };
    }

    const config = db.getConfig('admin_config');
    if (!config || !config.senderEmail || !config.senderPass || !config.ownerEmail) {
        return { success: false, message: "Configuration email admin manquante." };
    }

    // 5. Génération et envoi (Stockage dans la session personnelle de l'utilisateur)
    const generatedCode = crypto.randomInt(100000, 999999).toString();
    req.session.otpCode = generatedCode;
    req.session.otpExpiry = now + (3 * 60 * 1000); // 3 minutes max
    
    // On met à jour l'heure de demande pour le cooldown des 30s
    state.lastRequestTime = now;
    db.saveIpState(ip, state);

    const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: { user: config.senderEmail, pass: config.senderPass }
    });

    try {
        await transporter.sendMail({
            from: `"Sécurité - MejuraWeb" <${config.senderEmail}>`,
            to: config.ownerEmail,
            subject: "🔐 Code d'accès Admin",
            text: config.emailTemplate.replace('{code}', generatedCode) // On utilise le code local généré
        });
        return { success: true, message: `Email envoyé avec succès à ${maskEmail(config.ownerEmail)}` };
    } catch (err) {
        console.error("Erreur d'envoi OTP:", err);
        return { success: false, message: "Impossible d'envoyer l'email." };
    }
}

// L'objet "req" a été ajouté dans les paramètres
function verifyCode(req, ip, inputCode) {
    const now = Date.now();
    const state = db.getIpState(ip);

    // 1. Vérification des interdictions
    if (state.bannedUntil && now < state.bannedUntil) {
        return { success: false, message: "IP Bannie.", globalCooldown: Math.ceil((state.bannedUntil - now) / 1000) };
    }
    if (state.cooldownUntil && now < state.cooldownUntil) {
        return { success: false, message: "Système verrouillé.", globalCooldown: Math.ceil((state.cooldownUntil - now) / 1000) };
    }

    // 2. Expiration du code (On vérifie la session spécifique de l'utilisateur)
    if (!req.session.otpCode || !req.session.otpExpiry || now > req.session.otpExpiry) {
        return { success: false, message: "Code expiré ou inexistant." };
    }

    // 3. Comparaison sécurisée (Vérifie d'abord que inputCode est bien une chaîne valide de la bonne taille)
    let isValid = false;
    if (typeof inputCode === 'string' && inputCode.length === req.session.otpCode.length) {
        isValid = crypto.timingSafeEqual(Buffer.from(inputCode), Buffer.from(req.session.otpCode));
    }

    if (isValid) {
        req.session.otpCode = null; // Nettoyage de la session
        req.session.otpExpiry = null;
        state.failedAttempts = 0; // Remise à zéro en cas de succès !
        db.saveIpState(ip, state);
        return { success: true };
    } else {
        state.failedAttempts++;
        
        // Si on atteint 9 échecs : BAN de 30 minutes
        if (state.failedAttempts >= 9) {
            state.bannedUntil = now + (30 * 60 * 1000); // 30 minutes
            req.session.otpCode = null; // Destruction du code par sécurité
            db.saveIpState(ip, state);
            return { success: false, message: "Trop de tentatives. IP bannie pour 30 minutes.", globalCooldown: 1800 };
        } 
        // Si on atteint un multiple de 3 (3, 6) : Cooldown de 3 minutes
        else if (state.failedAttempts % 3 === 0) {
            state.cooldownUntil = now + (180 * 1000); // 180 secondes
            req.session.otpCode = null; // Destruction du code par sécurité
            db.saveIpState(ip, state);
            return { success: false, message: "3 tentatives échouées. Bloqué 3 minutes.", globalCooldown: 180 };
        }

        db.saveIpState(ip, state);
        return { success: false, message: `Code incorrect. Échecs : ${state.failedAttempts}/9` };
    }
}

/**
 * Fonction de Vérification de la Master Key (256-bit)
 * Sécurisée contre le brute-force (Rate Limiting) et contre les attaques par analyse temporelle ou de longueur.
 */
function verifyMasterKey(ip, inputKey) {
    const now = Date.now();
    const state = db.getIpState(ip);

    // 1. Vérification des interdictions (Protection Brute-Force)
    if (state.bannedUntil && now < state.bannedUntil) {
        return { success: false, message: "IP Bannie.", globalCooldown: Math.ceil((state.bannedUntil - now) / 1000) };
    }
    if (state.cooldownUntil && now < state.cooldownUntil) {
        return { success: false, message: "Système verrouillé.", globalCooldown: Math.ceil((state.cooldownUntil - now) / 1000) };
    }

    const masterKey = process.env.MASTER_KEY;
    if (!masterKey || !inputKey) {
        // Enregistrer l'échec même si l'input est vide pour éviter le spam
        state.failedAttempts++;
        db.saveIpState(ip, state);
        return { success: false, message: "Accès refusé." };
    }

    // 2. Hashage des clés avant comparaison.
    // Cela garantit que les deux buffers font exactement 32 octets (256 bits).
    // Ça empêche timingSafeEqual de crasher sur des longueurs différentes, 
    // et surtout ça empêche un attaquant de deviner la longueur de la Master Key.
    const inputHash = crypto.createHash('sha256').update(inputKey).digest();
    const masterHash = crypto.createHash('sha256').update(masterKey).digest();

    // 3. Comparaison constante en temps
    if (crypto.timingSafeEqual(inputHash, masterHash)) {
        state.failedAttempts = 0; // Remise à zéro en cas de succès
        db.saveIpState(ip, state);
        return { success: true };
    }
    
    // 4. Gestion des échecs (Même logique que verifyCode)
    state.failedAttempts++;
    
    if (state.failedAttempts >= 9) {
        state.bannedUntil = now + (30 * 60 * 1000); // 30 minutes
        db.saveIpState(ip, state);
        return { success: false, message: "Trop de tentatives. IP bannie pour 30 minutes.", globalCooldown: 1800 };
    } 
    else if (state.failedAttempts % 3 === 0) {
        state.cooldownUntil = now + (180 * 1000); // 180 secondes
        db.saveIpState(ip, state);
        return { success: false, message: "3 tentatives échouées. Bloqué 3 minutes.", globalCooldown: 180 };
    }

    db.saveIpState(ip, state);
    return { success: false, message: "Clé invalide." };
}

module.exports = { requestNewCode, verifyCode, verifyMasterKey };