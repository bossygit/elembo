// Ce que les éléments de la scène lisent à chaque image. Un seul objet, écrit par l'horloge.

import type { RefObject } from 'react';
import type { Texture } from 'three';

import { type LectureCycle, lireCycle } from '@/lib/hero/chronologie';
import { CREATIONS, type Creation } from '@/lib/hero/creations';
import { type Mouvement, creerMouvement, mouvement } from '@/lib/hero/mouvement';

export type Instant = {
  /** Temps de scène écoulé, en secondes. */
  temps: number;
  lecture: LectureCycle;
  mouvement: Mouvement;
  /** Création portée par le t-shirt, et son visuel. */
  creation: Creation;
  visuel: Texture | null;
};

export type RefInstant = RefObject<Instant>;

export function creerInstant(temps: number): Instant {
  const i: Instant = { temps, lecture: lireCycle(temps), mouvement: creerMouvement(), creation: CREATIONS[0], visuel: null };
  mouvement(i.lecture.t, i.mouvement);
  return i;
}

export function placerInstant(i: Instant, temps: number): void {
  i.temps = temps;
  i.lecture = lireCycle(temps);
  mouvement(i.lecture.t, i.mouvement);
}
