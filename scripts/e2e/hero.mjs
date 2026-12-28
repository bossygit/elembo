// Essai de bout en bout du Hero 3D de l'accueil (Chrome headless, CDP). Lecture seule : rien n'est
// envoyé au serveur.
//
//   HERO_URL=http://localhost:3000 HERO_CAPTURES=/chemin node scripts/e2e/hero.mjs [scénario …]
//
// Sans argument, tous les scénarios sont joués, quatre navigateurs à la fois (une minute environ).
// Couvre : la boucle des quatre créations sur ordinateur, tablette et téléphone ; l'affiche chargée
// sur chaque appareil, et seule sans WebGL, en mouvement réduit ou en économie de données ; un modèle
// ou un visuel absent ; la perte du contexte graphique ; la pause, le défilement et l'onglet masqué ;
// les allers-retours.
// La géométrie (film sur la zone, charnière, tissu hors des plateaux) est contrôlée image par image
// par tests/hero*.test.ts. Code de sortie 1 si un contrôle échoue.

import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { lancerChrome, ouvrirPage } from './cdp.mjs';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = (process.env.HERO_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const CAPTURES = process.env.HERO_CAPTURES ?? mkdtempSync(join(tmpdir(), 'elembo-hero-'));
const NAVIGATEURS = 4;
const { duree: CYCLE, etats: ETATS } = JSON.parse(readFileSync(join(racine, 'src/lib/hero/cycle.json'), 'utf8'));
const CREATIONS = ['slogan', 'portrait', 'logo', 'fleuve'];
const FORMATS = {
  ordinateur: { l: 1440, h: 900 },
  tablette: { l: 820, h: 1180, mobile: true, dpr: 2 },
  telephone: { l: 390, h: 844, mobile: true, dpr: 3 },
};
mkdirSync(CAPTURES, { recursive: true });

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Posé avant le code de la page : compte les tracés WebGL et date chaque changement d'état. */
const TEMOIN = `(() => {
  const temoin = (window.__temoin = { traces: 0, etats: [] });
  for (const nom of ['drawElements', 'drawArrays']) {
    const origine = WebGL2RenderingContext.prototype[nom];
    WebGL2RenderingContext.prototype[nom] = function (...a) { temoin.traces++; return origine.apply(this, a); };
  }
  new MutationObserver(() => {
    const d = document.querySelector('[data-hero-etat]')?.dataset;
    if (!d) return;
    const e = { etat: d.heroEtat, cycle: Number(d.heroCycle ?? -1), creation: d.heroCreation, secours: d.heroSecours ?? null };
    const avant = temoin.etats[temoin.etats.length - 1];
    if (!avant || avant.etat !== e.etat || avant.cycle !== e.cycle || avant.secours !== e.secours) temoin.etats.push({ ...e, t: performance.now() / 1000 });
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-hero-etat', 'data-hero-cycle', 'data-hero-secours'] });
})();`;

/** Un navigateur sans WebGL : le contexte est refusé, le reste du canevas fonctionne. */
const SANS_WEBGL = `{
  const origine = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) { return /webgl/.test(type) ? null : origine.call(this, type, ...a); };
}`;

const HERO = `document.querySelector('[data-hero-etat]')`;
const BOUTON = `document.querySelector('.hero-legende button')`;
const enScene = `${HERO}?.dataset.heroCycle !== undefined`;
const secours = (raison) => `${HERO}?.dataset.heroSecours === '${raison}'`;

/** Rapport d'un scénario : contrôles, et accès à la page. */
class Essai {
  controles = [];
  messages = [];
  requetes = [];
  verifier(nom, ok, detail = '') {
    this.controles.push({ nom, ok: Boolean(ok), detail });
  }
  async page(chrome, { l, h, mobile = false, dpr = 1, avant = '', bloquer = [], media = [] }) {
    const page = await ouvrirPage(chrome, { width: l, height: h, mobile });
    await page.viewport(l, h, { mobile, dpr });
    page.sur('Runtime.consoleAPICalled', ({ type, args }) => {
      if (type === 'error' || type === 'warning') this.messages.push(`${type} : ${args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 220)}`);
    });
    page.sur('Runtime.exceptionThrown', ({ exceptionDetails: e }) => this.messages.push(`exception : ${(e.exception?.description ?? e.text).slice(0, 220)}`));
    page.sur('Network.requestWillBeSent', ({ request }) => this.requetes.push(request.url));
    await page.envoyer('Network.enable');
    if (bloquer.length) await page.envoyer('Network.setBlockedURLs', { urls: bloquer });
    await page.envoyer('Emulation.setEmulatedMedia', { features: media });
    await page.envoyer('Page.addScriptToEvaluateOnNewDocument', { source: TEMOIN + avant });
    await page.goto(`${BASE}/`);
    return page;
  }
  /** Erreurs de la page, hors avertissement connu de la bibliothèque et message volontaire de secours. */
  erreurs(attendu = /(?!)/) {
    return this.messages.filter((m) => !/THREE\.Clock|Download the React DevTools/.test(m) && !attendu.test(m));
  }
  demandes(motif) {
    return this.requetes.filter((u) => motif.test(u));
  }
}

const lireEtats = (page) => page.eval('window.__temoin.etats');
const traces = async (page, ms = 600) => {
  const avant = await page.eval('window.__temoin.traces');
  await pause(ms);
  return (await page.eval('window.__temoin.traces')) - avant;
};
/** L'affiche est chargée, opaque et à sa place ; aucun canevas ne la recouvre. */
const afficheSeule = (page) =>
  page.eval(`(() => {
    const cadre = document.querySelector('.hero-cadre'), img = cadre.querySelector('img'), r = img.getBoundingClientRect(), c = cadre.getBoundingClientRect();
    return img.complete && img.naturalWidth > 0 && getComputedStyle(img.parentElement.parentElement).opacity === '1' && !cadre.querySelector('canvas') && Math.abs(r.width - c.width) < 2 && Math.abs(r.height - c.height) < 2;
  })()`);
const memoire = async (page) => {
  await page.envoyer('HeapProfiler.collectGarbage');
  await page.envoyer('HeapProfiler.collectGarbage');
  return (await page.envoyer('Runtime.getHeapUsage')).usedSize / 1e6;
};

/** Suite des états attendue après la première image, jusqu'au début du cycle demandé. */
function suiteAttendue(dernierCycle) {
  const suite = ['presentation', 'sortie'];
  for (let c = 1; c < dernierCycle; c++) suite.push(...ETATS.map((e) => e.id));
  return suite;
}

/**
 * Joue la boucle jusqu'au début du cycle demandé. Le dernier cycle complet est photographié, état par
 * état ; la durée est mesurée sur les précédents, car une capture fige la page un instant et la scène
 * ne rattrape pas ce temps.
 */
async function boucle(essai, chrome, nom, cycles) {
  const page = await essai.page(chrome, FORMATS[nom]);
  essai.verifier('l’affiche est visible avant la scène', await page.eval(`(async () => { const i = document.querySelector('.hero-cadre img'); await i.decode(); return i.naturalWidth > 0 && ${HERO}.dataset.heroCycle === undefined; })()`));
  await page.attendre(enScene, { timeoutMs: 40000, message: 'la scène démarre' });
  await page.attendre(`${HERO}.dataset.heroCycle === '1'`, { timeoutMs: 20000, message: 'premier cycle' });
  const debutMemoire = await memoire(page);
  for (const [i, e] of ETATS.entries()) {
    const fin = ETATS[i + 1]?.debut ?? CYCLE;
    await page.attendre(`${HERO}.dataset.heroCycle === '${cycles - 1}' && ${HERO}.dataset.heroEtat === '${e.id}'`, { timeoutMs: cycles * CYCLE * 1000 + 15000, intervalle: 40, message: `cycle ${cycles - 1}, ${e.id}` });
    await pause(((fin - e.debut) * 1000) / 2);
    await page.screenshot(join(CAPTURES, `${nom}-${i + 1}-${e.id}.png`));
  }
  await page.attendre(`Number(${HERO}.dataset.heroCycle) >= ${cycles}`, { timeoutMs: 20000, message: `cycle ${cycles}` });
  const finMemoire = await memoire(page);
  const tous = await lireEtats(page);
  const joues = tous.slice(tous.findIndex((e) => e.cycle >= 0));
  const attendue = suiteAttendue(cycles);
  const suite = joues.map((e) => e.etat).slice(0, attendue.length);
  essai.verifier('les états se suivent dans l’ordre du storyboard', suite.join() === attendue.join(), suite.join(' → '));
  const creations = Array.from({ length: cycles + 1 }, (_, c) => joues.find((e) => e.cycle === c)?.creation);
  essai.verifier('un nouveau t-shirt et un nouveau visuel à chaque cycle', creations.every((c, i) => c === CREATIONS[i % CREATIONS.length]), creations.join(' → '));
  const depart = (c) => joues.find((e) => e.cycle === c).t;
  const derive = depart(cycles - 1) - depart(1) - (cycles - 2) * CYCLE;
  essai.verifier('la boucle garde sa durée', Math.abs(derive) < 0.02 * (cycles - 2) * CYCLE, `${derive >= 0 ? '+' : ''}${derive.toFixed(2)} s sur ${cycles - 2} cycle(s) de ${CYCLE} s`);
  const mesures = await page.eval(`(() => {
    const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { haut: Math.round(b.top + scrollY), bas: Math.round(b.bottom + scrollY), gauche: Math.round(b.left), droite: Math.round(b.right) }; };
    return { debord: document.documentElement.scrollWidth - innerWidth, hero: r('.hero'), titre: r('h1'), cta: r('.hero a[href*="personnalisation"]'), scene: r('.hero-cadre'), canevas: document.querySelectorAll('canvas').length, ecran: innerHeight };
  })()`);
  essai.verifier('aucun débordement horizontal', mesures.debord <= 0, `${mesures.debord} px`);
  essai.verifier('un seul canevas', mesures.canevas === 1);
  essai.verifier('titre et bouton principal dans le premier écran', mesures.cta.bas <= mesures.ecran, `bouton à ${mesures.cta.bas} px sur ${mesures.ecran}`);
  essai.verifier('aucune erreur dans la console', essai.erreurs().length === 0, essai.erreurs().join(' | '));
  essai.verifier('mémoire stable d’un cycle à l’autre', finMemoire - debutMemoire < 6, `${debutMemoire.toFixed(1)} → ${finMemoire.toFixed(1)} Mo`);
  return mesures;
}

const SCENARIOS = {
  async ordinateur(essai, chrome) {
    const m = await boucle(essai, chrome, 'ordinateur', 4);
    essai.verifier('texte à gauche, scène à droite', m.titre.gauche < m.scene.gauche && m.cta.droite < m.scene.gauche + 0.1 * (m.scene.droite - m.scene.gauche));
    essai.verifier('Hero entier dans le premier écran', m.hero.bas <= m.ecran, `${m.hero.bas} px sur ${m.ecran}`);
  },
  async tablette(essai, chrome) {
    const m = await boucle(essai, chrome, 'tablette', 3);
    essai.verifier('texte au-dessus de la scène', m.cta.bas <= m.scene.haut + 1);
  },
  async telephone(essai, chrome) {
    const m = await boucle(essai, chrome, 'telephone', 3);
    essai.verifier('texte au-dessus de la scène', m.cta.bas <= m.scene.haut + 1);
    essai.verifier('presse et t-shirt dans le premier écran', m.scene.bas <= m.ecran, `scène jusqu’à ${m.scene.bas} px sur ${m.ecran}`);
  },

  async affiche(essai, chrome) {
    for (const [nom, format] of Object.entries(FORMATS)) {
      const page = await essai.page(chrome, format);
      await page.attendre(enScene, { timeoutMs: 30000, message: `scène, ${nom}` });
      const [fichier, points] = await page.eval(`[document.querySelector('.hero-cadre img').currentSrc.split('/').pop(), document.querySelector('.hero-cadre canvas').width]`);
      const rapport = Number(fichier.match(/\d+/)[0]) / points;
      essai.verifier(`${nom} : l’affiche a la finesse de la scène, pas davantage`, rapport > 0.9 && rapport < 1.35, `${fichier} pour une scène de ${points} points de large`);
    }
  },

  async 'sans-webgl'(essai, chrome) {
    const page = await essai.page(chrome, { l: 1440, h: 900, avant: SANS_WEBGL });
    await page.attendre(secours('webgl'), { message: 'secours WebGL' });
    essai.verifier('l’affiche reste seule en place', await afficheSeule(page));
    essai.verifier('ni modèle ni moteur 3D téléchargé', essai.demandes(/\.glb/).length === 0, essai.demandes(/\.glb/).join(' '));
    essai.verifier('le bouton pause est retiré', await page.eval(`getComputedStyle(${BOUTON}).visibility === 'hidden'`));
    essai.verifier('la mention parle d’une image', await page.eval(`document.querySelector('.hero-legende').textContent.includes('Image 3D d’illustration')`));
    essai.verifier('aucune erreur dans la console', essai.erreurs().length === 0, essai.erreurs().join(' | '));
    await page.screenshot(join(CAPTURES, 'sans-webgl.png'));
    await page.eval(`document.querySelector('.hero a[href*="personnalisation"]').click()`);
    await page.attendre(`location.pathname.startsWith('/personnalisation')`, { message: 'le bouton principal ouvre l’atelier' });
    essai.verifier('le bouton principal ouvre l’atelier', true);
  },

  async 'mouvement-reduit'(essai, chrome) {
    const reduit = (value) => ({ features: [{ name: 'prefers-reduced-motion', value }] });
    const page = await essai.page(chrome, { l: 1440, h: 900, media: reduit('reduce').features });
    await page.attendre(secours('mouvement-reduit'), { message: 'secours mouvement réduit' });
    await pause(1500);
    essai.verifier('l’affiche reste seule en place', await afficheSeule(page));
    essai.verifier('aucun modèle téléchargé', essai.demandes(/\.glb/).length === 0);
    await page.screenshot(join(CAPTURES, 'mouvement-reduit.png'));
    await page.envoyer('Emulation.setEmulatedMedia', reduit('no-preference'));
    await page.attendre(enScene, { timeoutMs: 20000, message: 'la scène démarre quand la préférence est levée' });
    essai.verifier('la scène démarre quand la préférence est levée', (await traces(page)) > 0);
    await page.envoyer('Emulation.setEmulatedMedia', reduit('reduce'));
    await page.attendre(secours('mouvement-reduit'), { message: 'retour à l’affiche' });
    essai.verifier('l’affiche revient aussitôt quand elle est remise', await afficheSeule(page));
    essai.verifier('aucune erreur dans la console', essai.erreurs().length === 0, essai.erreurs().join(' | '));
  },

  async economie(essai, chrome) {
    const page = await essai.page(chrome, { l: 390, h: 844, mobile: true, avant: `Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' } });` });
    await page.attendre(secours('economie'), { message: 'secours économie de données' });
    await pause(1500);
    essai.verifier('l’affiche reste seule en place', await afficheSeule(page));
    essai.verifier('aucun modèle téléchargé', essai.demandes(/\.glb/).length === 0);
  },

  async 'modele-absent'(essai, chrome) {
    const page = await essai.page(chrome, { l: 1440, h: 900, bloquer: ['*presse.glb*'] });
    await page.attendre(secours('erreur'), { timeoutMs: 20000, message: 'secours erreur' });
    essai.verifier('l’affiche reste seule en place', await afficheSeule(page));
    essai.verifier('la page reste intacte', await page.eval(`document.querySelectorAll('main section').length > 3 && !!document.querySelector('.hero a[href*="personnalisation"]')`));
    essai.verifier('rien d’autre que l’avertissement prévu', essai.erreurs(/scène 3D indisponible/).length === 0, essai.erreurs(/scène 3D indisponible/).join(' | '));
  },

  async 'visuel-absent'(essai, chrome) {
    const page = await essai.page(chrome, { l: 1024, h: 768, bloquer: ['*portrait.webp*'] });
    await page.attendre(`Number(${HERO}?.dataset.heroCycle) >= 2`, { timeoutMs: 45000, message: 'deux cycles joués' });
    const etats = await lireEtats(page);
    const creations = [0, 1, 2].map((c) => etats.find((e) => e.cycle === c)?.creation);
    essai.verifier('la création sans visuel est sautée, la boucle continue', creations.join() === 'slogan,logo,fleuve', creations.join(' → '));
    essai.verifier('aucune exception', !essai.messages.some((m) => m.startsWith('exception')), essai.messages.join(' | '));
  },

  async 'contexte-perdu'(essai, chrome) {
    const page = await essai.page(chrome, { l: 1024, h: 768 });
    for (const fois of [1, 2]) {
      await page.attendre(enScene, { timeoutMs: 20000, message: `scène, départ ${fois}` });
      await page.eval(`document.querySelector('.hero-cadre canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`);
      await page.attendre(`${HERO}.dataset.heroCycle === undefined`, { message: `perte ${fois} détectée` });
      essai.verifier(`perte ${fois} : l’affiche reprend la place`, await page.eval(`getComputedStyle(document.querySelector('.hero-cadre').children[0]).opacity === '1'`));
    }
    await page.attendre(enScene, { timeoutMs: 20000, message: 'la scène repart' });
    essai.verifier('la scène repart après une perte', (await traces(page)) > 0);
    await page.eval(`document.querySelector('.hero-cadre canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`);
    await page.attendre(secours('erreur'), { message: 'abandon après trois pertes' });
    essai.verifier('après trois pertes, l’affiche reste', await afficheSeule(page));
    essai.verifier('aucune exception', !essai.messages.some((m) => m.startsWith('exception')), essai.messages.join(' | '));
  },

  async repos(essai, chrome) {
    const page = await essai.page(chrome, { l: 1440, h: 900 });
    await page.attendre(enScene, { timeoutMs: 30000 });
    essai.verifier('la scène dessine quand elle est visible', (await traces(page)) > 0);
    // Au clavier : le bouton suit les liens du Hero, on le vise puis on appuie sur Entrée.
    await page.eval(`${BOUTON}.focus({ focusVisible: true })`);
    const contour = await page.eval(`(() => { const s = getComputedStyle(${BOUTON}); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0; })()`);
    essai.verifier('le bouton pause montre le focus clavier', contour);
    const touche = async () => {
      for (const type of ['keyDown', 'keyUp']) await page.envoyer('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
      await pause(150);
    };
    await touche();
    essai.verifier('en pause, plus aucun tracé', (await traces(page)) === 0 && (await page.eval(`${BOUTON}.getAttribute('aria-label')`)) === 'Reprendre l’animation');
    await touche();
    essai.verifier('la reprise relance la scène', (await traces(page)) > 0 && (await page.eval(`${BOUTON}.getAttribute('aria-label')`)) === 'Mettre l’animation en pause');
    await page.eval('window.scrollTo({ top: 3000, behavior: "instant" })');
    await pause(400);
    essai.verifier('hors de l’écran, plus aucun tracé', (await traces(page)) === 0);
    const avant = (await lireEtats(page)).length;
    await pause(5000);
    essai.verifier('la scène attend, elle ne rattrape pas le temps', (await lireEtats(page)).length === avant);
    await page.eval('window.scrollTo({ top: 0, behavior: "instant" })');
    await pause(400);
    essai.verifier('de retour à l’écran, elle reprend', (await traces(page)) > 0);
    const autre = await ouvrirPage(chrome, { width: 800, height: 600 });
    await autre.goto('about:blank');
    await autre.envoyer('Page.bringToFront');
    await pause(500);
    const masque = await page.eval('document.visibilityState');
    essai.verifier('onglet masqué, plus aucun tracé', masque === 'hidden' && (await traces(page)) === 0, `onglet ${masque}`);
    await page.envoyer('Page.bringToFront');
    await pause(500);
    essai.verifier('onglet de retour, elle reprend', (await traces(page)) > 0);
    essai.verifier('aucune erreur dans la console', essai.erreurs().length === 0, essai.erreurs().join(' | '));
  },

  async navigation(essai, chrome) {
    const page = await essai.page(chrome, { l: 1440, h: 900 });
    const releves = [];
    for (let i = 0; i < 6; i++) {
      await page.attendre(enScene, { timeoutMs: 20000, message: `scène, passage ${i + 1}` });
      const tas = await memoire(page);
      releves.push({ tas, ...(await page.envoyer('Memory.getDOMCounters')) });
      await page.eval(`document.querySelector('.hero a[href*="cadeaux"]').click()`);
      await page.attendre(`location.pathname.includes('cadeaux') && !document.querySelector('.hero-cadre canvas')`, { message: 'page des cadeaux' });
      if (i === 0) essai.verifier('en quittant l’accueil, plus aucun tracé', (await traces(page)) === 0);
      await page.eval('history.back()');
      await page.attendre(`location.pathname === '/' && !!${HERO}`, { message: 'retour à l’accueil' });
    }
    await page.attendre(enScene, { timeoutMs: 20000 });
    essai.verifier('un seul canevas après six allers-retours', (await page.eval(`document.querySelectorAll('canvas').length`)) === 1);
    // Le premier retour garde la page visitée en mémoire : on compare à partir du deuxième.
    essai.verifier('rien ne reste d’un passage à l’autre : ni nœuds, ni écouteurs', releves[5].nodes - releves[1].nodes < 40 && releves[5].jsEventListeners - releves[1].jsEventListeners < 8, releves.map((r) => `${r.nodes}/${r.jsEventListeners}`).join(' → '));
    essai.verifier('la mémoire ne grandit pas à chaque passage', releves[5].tas - releves[1].tas < 2.5, releves.map((r) => r.tas.toFixed(1)).join(' → ') + ' Mo');
    essai.verifier('aucune erreur dans la console', essai.erreurs().length === 0, essai.erreurs().join(' | '));
  },

  async liens(essai, chrome) {
    const page = await essai.page(chrome, { l: 1440, h: 900 });
    const liens = await page.eval(`[...document.querySelectorAll('.hero a')].map((a) => a.textContent.trim() + ' > ' + a.getAttribute('href').replace(/\\/$/, ''))`);
    essai.verifier('les trois liens du Hero mènent où menaient les anciens', ['personnalisation', '#collections', '/univers/cadeaux'].every((d) => liens.some((l) => l.endsWith(d))), liens.join(' | '));
    essai.verifier('la section visée par « Explorer les collections » existe', await page.eval(`!!document.getElementById('collections')`));
    essai.verifier('un seul titre principal', (await page.eval(`document.querySelectorAll('h1').length`)) === 1);
  },
};

const demandes = process.argv.slice(2);
const inconnus = demandes.filter((d) => !SCENARIOS[d]);
if (inconnus.length) {
  console.error(`Scénario inconnu : ${inconnus.join(', ')}. Disponibles : ${Object.keys(SCENARIOS).join(', ')}`);
  process.exit(2);
}
const file = demandes.length ? [...demandes] : ['ordinateur', 'tablette', 'telephone', 'visuel-absent', 'navigation', 'repos', 'contexte-perdu', 'mouvement-reduit', 'sans-webgl', 'modele-absent', 'affiche', 'economie', 'liens'];
const debut = Date.now();
let echecs = 0;
let port = 9340;

async function ouvrier() {
  for (let nom = file.shift(); nom; nom = file.shift()) {
    const essai = new Essai();
    const t0 = Date.now();
    const chrome = await lancerChrome({ port: port++ });
    try {
      await SCENARIOS[nom](essai, chrome);
    } catch (e) {
      essai.verifier('le scénario va au bout', false, e.message.split('\n')[0]);
    } finally {
      await chrome.fermer();
    }
    const rates = essai.controles.filter((c) => !c.ok);
    echecs += rates.length;
    console.log(`\n— ${nom} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    for (const c of essai.controles) console.log(`  ${c.ok ? '✓' : '✗'} ${c.nom}${c.detail ? ` — ${c.detail}` : ''}`);
  }
}

await Promise.all(Array.from({ length: NAVIGATEURS }, ouvrier));
console.log(`\n${echecs ? `${echecs} contrôle(s) en échec` : 'Tous les contrôles passent'} (${((Date.now() - debut) / 1000).toFixed(0)} s). Captures : ${CAPTURES}`);
process.exit(echecs ? 1 : 0);
