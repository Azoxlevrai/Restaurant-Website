// Les variables
const nomDuSite = "l'assiette en or";
const TypeResto = "Restaurant";
const adresseRestaurant = "10 Rue Broca, 75005 Paris";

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
const couleurPrincipale = "#dcc103";
const couleurSecondaire = "#ce2b37";
const couleurSurvol = "#a1222b";

document.documentElement.style.setProperty('--vert-italie', couleurPrincipale);
document.documentElement.style.setProperty('--rouge-italie', couleurSecondaire);
document.documentElement.style.setProperty('--rouge-fonce', couleurSurvol);
