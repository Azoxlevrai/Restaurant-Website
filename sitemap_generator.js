const fs = require('fs');
const path = require('path');

// Configuration
const PUBLIC_DIR = path.join(__dirname, 'public');
const SITEMAP_PATH = path.join(PUBLIC_DIR, 'sitemap.xml');
const BASE_URL = 'https://votre-site.com'; // À MODIFIER : Remplacez par votre URL réelle

/**
 * Scanne récursivement le dossier pour trouver les fichiers HTML.
 * @param {string} dir - Dossier actuel.
 * @param {Array} fileList - Liste cumulée des fichiers.
 */
function getFiles(dir, fileList = []) {
    const files = fs.readdirSync(dir);
    
    files.forEach(file => {
        const filePath = path.join(dir, file);
        const stat = fs.statSync(filePath);

        if (stat.isDirectory()) {
            getFiles(filePath, fileList);
        } else if (file.endsWith('.html') || file.endsWith('.htm')) {
            fileList.push({
                path: filePath,
                mtime: stat.mtime.toISOString()
            });
        }
    });
    return fileList;
}

function generateSitemap() {
    console.log('Scan du dossier public en cours...');
    const files = getFiles(PUBLIC_DIR);
    
    let xmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`;

    files.forEach(file => {
        // Calcul de l'URL relative à partir du chemin du fichier
        let relativePath = path.relative(PUBLIC_DIR, file.path);
        
        // Nettoyage pour les URLs (ex: index.html devient /)
        if (relativePath === 'index.html') {
            relativePath = '';
        } else {
            relativePath = relativePath.replace('.html', '').replace('.htm', '');
        }

        xmlContent += `
  <url>
    <loc>${BASE_URL}/${relativePath}</loc>
    <lastmod>${file.mtime}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`;
    });

    xmlContent += `
</urlset>`;

    try {
        fs.writeFileSync(SITEMAP_PATH, xmlContent, 'utf8');
        console.log(`Succès : sitemap.xml généré avec ${files.length} pages dans ${SITEMAP_PATH}`);
    } catch (err) {
        console.error('Erreur lors de l\'écriture du sitemap :', err);
    }
}

// Exécution
generateSitemap();