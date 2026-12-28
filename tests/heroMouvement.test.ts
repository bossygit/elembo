import { describe, expect, it } from 'vitest';

import { DUREE_CYCLE, INSTANT_REPETITION, lireCycle } from '../src/lib/hero/chronologie';
import { CREATIONS, emprise } from '../src/lib/hero/creations';
import { ASSISE, FEUILLE, creerFeuille, deformerFilm } from '../src/lib/hero/film';
import { type Mouvement, creerMouvement, mouvement } from '../src/lib/hero/mouvement';
import { COTES, OUVERTURE_MAX } from '../src/lib/hero/presse';

const PAS = 1 / 60;
const instants = Array.from({ length: Math.round(DUREE_CYCLE / PAS) + 1 }, (_, i) => Math.min(i * PAS, DUREE_CYCLE));
const a = (t: number) => mouvement(t, creerMouvement());
const FERMEE = 0.5; // degrés

describe('mouvements d’un cycle', () => {
  it('ne ferme la presse que pendant le pressage', () => {
    for (const t of instants) if (a(t).ouverture < OUVERTURE_MAX - 0.6) expect(lireCycle(t).etat).toBe('pressage');
  });

  it('ferme progressivement, serre au moins une seconde et demie, puis rouvre', () => {
    const o = instants.filter((t) => t >= 4 && t <= 8).map((t) => a(t).ouverture);
    const fermees = o.filter((x) => x < FERMEE).length * PAS;
    expect(fermees).toBeGreaterThan(1.5);
    const creux = o.findIndex((x) => x < FERMEE);
    const reprise = o.length - 1 - [...o].reverse().findIndex((x) => x < FERMEE);
    for (let i = 1; i <= creux; i++) expect(o[i]).toBeLessThanOrEqual(o[i - 1] + 1e-9);
    for (let i = reprise + 1; i < o.length; i++) expect(o[i]).toBeGreaterThanOrEqual(o[i - 1] - 1e-9);
  });

  it('bouge sans à-coup, boucle comprise', () => {
    let avant = a(DUREE_CYCLE - PAS);
    for (const t of instants) {
      const m = a(t);
      expect(Math.abs(m.ouverture - avant.ouverture)).toBeLessThan(1.6); // degrés par image
      for (const cle of ['serrage', 'chaleur', 'approche', 'recul'] as const) expect(Math.abs(m[cle] - avant[cle])).toBeLessThan(0.12);
      if (m.film.visible && avant.film.visible)
        for (const cle of ['x', 'y', 'z'] as const) expect(Math.abs(m.film[cle] - avant.film[cle])).toBeLessThan(0.02);
      avant = m;
    }
  });

  it('retrouve en fin de cycle l’état du début', () => {
    const debut = a(0);
    const fin = a(DUREE_CYCLE);
    for (const cle of ['ouverture', 'serrage', 'chaleur', 'approche', 'recul'] as const) expect(fin[cle]).toBeCloseTo(debut[cle], 3);
    expect(debut.film.visible).toBe(false);
    expect(fin.film.visible).toBe(false);
  });

  it('transfère le motif presse fermée : il quitte le film à l’instant où il entre dans le textile', () => {
    let transfert = false;
    for (const t of instants) {
      const m = a(t);
      if (m.film.visible) expect(m.film.encre + m.revelation).toBeCloseTo(1, 6);
      if (m.revelation > 0 && m.revelation < 1) expect(m.ouverture).toBeLessThan(FERMEE);
      if (m.revelation === 1) transfert = true;
    }
    expect(transfert).toBe(true);
    expect(a(4).revelation).toBe(0);
    expect(a(8).revelation).toBe(1);
  });

  it('garde le t-shirt vierge à l’arrivée et imprimé jusqu’à la sortie', () => {
    for (const t of instants.slice(0, -1)) {
      const { etat } = lireCycle(t);
      if (etat === 'arrivee' || etat === 'positionnement') expect(a(t).revelation).toBe(0);
      if (etat === 'revelation' || etat === 'presentation' || etat === 'sortie') expect(a(t).revelation).toBe(1);
    }
  });

  it('pose le film à plat avant que la presse ne descende', () => {
    const f = a(4).film;
    expect(f.visible).toBe(true);
    expect([f.x, f.y, f.z, f.tangage, f.releve, f.decollement].map(Math.abs)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(f.appui).toBe(1);
    expect(f.opacite).toBe(1);
  });

  it('ne montre le film que du positionnement à la révélation', () => {
    for (const t of instants) {
      const { etat } = lireCycle(t);
      if (a(t).film.visible) expect(['positionnement', 'pressage', 'revelation']).toContain(etat);
    }
    expect(a(9.55).film.opacite).toBeLessThan(0.1);
  });

  it('montre le film à l’instant de la mise en route : ses shaders sont prêts avant l’animation', () => {
    const { visible, opacite, encre } = a(INSTANT_REPETITION).film;
    expect(visible).toBe(true);
    expect(opacite).toBeGreaterThan(0.5);
    expect(encre).toBeGreaterThan(0);
  });

  it('ne chauffe que presse fermée ou presque', () => {
    for (const t of instants) if (a(t).chaleur > 0.6) expect(a(t).ouverture).toBeLessThan(12);
    expect(Math.max(...instants.map((t) => a(t).chaleur))).toBeGreaterThan(0.9);
    expect(a(0).chaleur).toBe(0);
  });

  it('décompte le temps de presse jusqu’à zéro', () => {
    const lus = instants.filter((t) => a(t).ouverture < FERMEE).map((t) => a(t).compte);
    for (let i = 1; i < lus.length; i++) expect(lus[i]).toBeLessThanOrEqual(lus[i - 1]);
    expect(lus[lus.length - 1]).toBe(0);
    expect(lus.every(Number.isInteger)).toBe(true);
  });

  it('réutilise l’objet de sortie : aucune allocation par image', () => {
    const m: Mouvement = creerMouvement();
    const film = m.film;
    expect(mouvement(5, m)).toBe(m);
    expect(m.film).toBe(film);
  });
});

describe('film de transfert', () => {
  // Le plus grand des quatre visuels : c'est lui qui passe le plus près du plateau.
  const { haut, bas } = CREATIONS.map(emprise).reduce((x, y) => (y.bas > x.bas ? y : x));
  const feuille = creerFeuille();
  const n = FEUILLE.colonnes + 1;
  const largeurCase = FEUILLE.largeur / FEUILLE.colonnes;
  const milieu = Math.floor(FEUILLE.lignes / 2) * n;
  const lire = (t: number) => {
    const m = a(t);
    deformerFilm(feuille, m.film, haut, bas, m.ouverture);
    return m;
  };

  it('repose à plat sur le textile, face vers le haut, et déborde du visuel', () => {
    lire(4);
    const p = feuille.position;
    for (let i = 0; i < p.length; i += 3) {
      expect(p[i + 1]).toBeCloseTo(ASSISE, 4);
      expect(feuille.normale[i + 1]).toBeGreaterThan(0.999);
    }
    expect(p[2]).toBeLessThan(haut);
    expect(p[p.length - 1]).toBeGreaterThan(bas);
  });

  it('se plie sans s’étirer', () => {
    const longueurCase = (bas - haut + 2 * FEUILLE.marge) / FEUILLE.lignes;
    for (const t of [2.9, 3.4, 3.6, 8.2, 8.5, 8.8, 9.1, 9.4]) {
      lire(t);
      const p = feuille.position;
      const d = (i: number, j: number) => Math.hypot(p[j] - p[i], p[j + 1] - p[i + 1], p[j + 2] - p[i + 2]);
      for (let l = 0; l < FEUILLE.lignes; l++)
        for (let c = 0; c < FEUILLE.colonnes; c++) {
          const i = 3 * (l * n + c);
          expect(d(i, i + 3) / largeurCase).toBeGreaterThan(0.95);
          expect(d(i, i + 3) / largeurCase).toBeLessThan(1.001);
          expect(d(i, i + 3 * n) / longueurCase).toBeGreaterThan(0.95);
          expect(d(i, i + 3 * n) / longueurCase).toBeLessThan(1.001);
        }
    }
  });

  it('ne traverse ni le textile ni le plateau chauffant', () => {
    const [zb, yb] = [COTES.B[0] / 1000, COTES.B[1] / 1000];
    for (const t of instants) {
      const m = lire(t);
      if (!m.film.visible || m.film.opacite === 0) continue;
      const p = feuille.position;
      const [cos, sin] = [Math.cos((m.ouverture * Math.PI) / 180), Math.sin((m.ouverture * Math.PI) / 180)];
      let dessous = Infinity;
      let touches = 0;
      for (let i = 0; i < p.length; i += 3) {
        dessous = Math.min(dessous, p[i + 1]);
        // Même point, vu du plateau : une boîte de 38 × 38 × 5 cm posée sur le tapis presse fermée.
        const [dy, dz] = [p[i + 1] - yb, p[i + 2] - zb];
        const [y, z] = [yb + dy * cos - dz * sin, zb + dy * sin + dz * cos];
        if (Math.abs(p[i]) < 0.19 && Math.abs(z) < 0.19 && y > 0.0005 && y < 0.05) touches++;
      }
      expect(touches, `plateau à t = ${t.toFixed(2)} s`).toBe(0);
      if (m.ouverture > 6) expect(dessous, `textile à t = ${t.toFixed(2)} s`).toBeGreaterThan(ASSISE - 0.0005);
    }
  });

  it('arrive face à la caméra : le visuel se lit avant d’être pressé', () => {
    // Direction de la caméra : 35° sur la droite, 26° au-dessus.
    const vue = [0.515, 0.438, 0.736];
    lire(2.8);
    const n = feuille.normale;
    let face = 0;
    for (let i = 0; i < n.length; i += 3) face += (n[i] * vue[0] + n[i + 1] * vue[1] + n[i + 2] * vue[2]) / (n.length / 3);
    expect(face).toBeGreaterThan(0.75);
  });

  it('se décolle depuis le bord proche de la caméra', () => {
    lire(8.55);
    const p = feuille.position;
    expect(p[3 * (milieu + FEUILLE.colonnes) + 1]).toBeGreaterThan(0.02); // bord droit levé
    expect(p[3 * milieu + 1]).toBeCloseTo(ASSISE, 4); // bord gauche encore collé
  });
});
