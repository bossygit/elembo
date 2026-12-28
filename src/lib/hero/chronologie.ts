// Chronologie du cycle de production montré dans le Hero.
//
// L'état affiché est une fonction pure du temps : rien ne s'accumule, donc rien ne dérive, et
// l'animation peut être mise en pause, reprise ou capturée à n'importe quel instant. Les instants
// viennent de cycle.json, lu aussi par la simulation du tissu (scripts/blender/elembo-hero).

import cycle from './cycle.json';

export type EtatProduction = 'arrivee' | 'positionnement' | 'pressage' | 'revelation' | 'presentation' | 'sortie';

/** États de la scène vus de la page : avant, pendant et à défaut d'animation. */
export type EtatScene = 'chargement' | 'pret' | 'secours' | EtatProduction;

export const DUREE_CYCLE = cycle.duree;
export const ETATS = cycle.etats as readonly { id: EtatProduction; debut: number }[];
export const DEBUT = Object.fromEntries(ETATS.map((e) => [e.id, e.debut])) as Record<EtatProduction, number>;

/** Instant de l'affiche fixe, et premier instant joué : le passage de l'une à l'autre est invisible. */
export const INSTANT_AFFICHE = 11.5;

/** Instant dessiné, caché, pendant la mise en route : toutes les pièces y servent, film compris. */
export const INSTANT_REPETITION = DEBUT.pressage - 0.5;

export type LectureCycle = { cycle: number; t: number; etat: EtatProduction; progression: number };

/** Lit l'horloge de la scène (secondes) : numéro de cycle, instant dans le cycle, état. */
export function lireCycle(secondes: number): LectureCycle {
  const s = Number.isFinite(secondes) && secondes > 0 ? secondes : 0;
  const numero = Math.floor(s / DUREE_CYCLE);
  const t = Math.min(Math.max(s - numero * DUREE_CYCLE, 0), DUREE_CYCLE);
  let i = ETATS.length - 1;
  while (i > 0 && t < ETATS[i].debut) i--;
  const fin = ETATS[i + 1]?.debut ?? DUREE_CYCLE;
  return { cycle: numero, t, etat: ETATS[i].id, progression: (t - ETATS[i].debut) / (fin - ETATS[i].debut) };
}
