// Tout ce qui bouge pendant un cycle, en fonction du seul instant t (secondes, 0..DUREE_CYCLE).
//
// Le t-shirt a sa propre animation (simulation de tissu, dans le GLB) sur la même chronologie ; ici
// sont décrits la presse, le film, l'impression, la chaleur et les légers mouvements de caméra.

import { DEBUT, DUREE_CYCLE } from './chronologie';
import type { PoseFilm } from './film';
import { LEVIER_FERME, LEVIER_OUVERT, ouvertureDuLevier } from './presse';

export type Mouvement = {
  /** Ouverture du plateau chauffant, en degrés. */
  ouverture: number;
  /** Textile écrasé par la presse ; retombe lentement après l'ouverture. */
  serrage: number;
  /** Lueur du plateau chaud. */
  chaleur: number;
  /** Chiffre de l'afficheur. */
  compte: number;
  /** Encre passée dans le textile. */
  revelation: number;
  /** 0 : t-shirt posé ; 1 : t-shirt en l'air (ombrage propre). */
  porte: number;
  /** Caméra : approche pendant le pressage, recul pendant la présentation, et suivi du décollage. */
  approche: number;
  recul: number;
  suivi: number;
  film: PoseFilm & { visible: boolean; opacite: number; encre: number };
};

export const creerMouvement = (): Mouvement => ({
  ouverture: 0,
  serrage: 0,
  chaleur: 0,
  compte: 0,
  revelation: 0,
  porte: 1,
  approche: 0,
  recul: 0,
  suivi: 0,
  film: { visible: false, opacite: 0, encre: 1, x: 0, y: 0, z: 0, tangage: 0, releve: 0, appui: 1, decollement: 0 },
});

/** Passage de 0 à 1 entre deux instants, sans à-coup de vitesse ni d'accélération. */
export function passage(debut: number, fin: number, t: number): number {
  const u = Math.min(Math.max((t - debut) / (fin - debut), 0), 1);
  return u * u * u * (u * (6 * u - 15) + 10);
}

const P = DEBUT.positionnement;
const S = DEBUT.pressage;
const R = DEBUT.revelation;
const E = DEBUT.presentation;
const FERMEE = S + 1.35;
const LACHEE = R - 0.88;
const DECOMPTE = 10;

export function mouvement(t: number, m: Mouvement): Mouvement {
  // C'est le levier que la main conduit : le plateau suit, par le mécanisme.
  const course = 1 - passage(S + 0.05, FERMEE, t) + passage(LACHEE, R - 0.02, t);
  m.ouverture = ouvertureDuLevier(LEVIER_FERME + (LEVIER_OUVERT - LEVIER_FERME) * course);
  m.serrage = passage(FERMEE - 0.35, FERMEE, t) * (1 - passage(LACHEE + 0.1, R + 1.2, t));
  m.chaleur = passage(FERMEE - 0.5, FERMEE + 0.35, t) * (1 - passage(LACHEE - 0.35, R + 0.1, t));
  m.compte = t < FERMEE ? DECOMPTE : Math.max(0, Math.ceil(DECOMPTE * (1 - (t - FERMEE) / (LACHEE - 0.1 - FERMEE))));
  m.revelation = passage(FERMEE + 0.55, FERMEE + 0.95, t);
  m.porte = 1 - passage(1.3, 2.3, t) + passage(E + 0.05, E + 1.3, t);
  m.approche = passage(S, S + 1.7, t) * (1 - passage(LACHEE - 0.3, R + 0.5, t));
  m.recul = passage(E - 0.1, E + 1.7, t) * (1 - passage(DUREE_CYCLE - 1.1, DUREE_CYCLE, t));
  // Le bas du t-shirt balaie vers l'avant en se levant : la caméra l'accompagne un instant.
  m.suivi = passage(E + 0.3, E + 1.0, t) * (1 - passage(E + 1.1, E + 1.85, t));

  // Le film se présente face à la caméra, s'engage sous le plateau ouvert, puis se couche.
  const f = m.film;
  const depart = passage(R + 0.8, E, t);
  f.visible = t >= P && t < E;
  f.opacite = passage(P, P + 0.3, t) * (1 - passage(E - 0.5, E - 0.02, t));
  f.encre = 1 - m.revelation;
  f.x = -0.03 * (1 - passage(P, P + 1.1, t)) - 0.1 * depart;
  f.y = 0.14 * (1 - passage(P + 0.2, P + 1.15, t)) + 0.1 * depart;
  f.z = 0.28 * (1 - passage(P + 0.35, P + 1.2, t)) + 0.05 * depart;
  f.tangage = 0.78 * (1 - passage(P + 0.15, P + 1.05, t));
  f.releve = 0.24 * (1 - passage(P + 1.15, P + 1.55, t));
  f.appui = passage(P + 1.0, P + 1.5, t);
  f.decollement = passage(R + 0.05, E - 0.15, t);
  return m;
}
