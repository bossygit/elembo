// Qualité du rendu, choisie d'après l'appareil puis baissée si les images tardent.

export type Qualite = {
  /** Densité de pixels maximale. */
  dprMax: number;
  /** Côté de la carte d'ombre, en pixels. */
  ombre: number;
  /** Images par seconde visées. */
  cadence: number;
};

export const QUALITES: readonly Qualite[] = [
  { dprMax: 2, ombre: 2048, cadence: 60 },
  { dprMax: 1.5, ombre: 1024, cadence: 60 },
  { dprMax: 1.25, ombre: 1024, cadence: 30 },
  { dprMax: 1, ombre: 512, cadence: 30 },
];

export type Appareil = { largeur: number; dpr: number; tactile: boolean; coeurs?: number; memoireGo?: number };

/** Indice de départ dans QUALITES. `coeurs` et `memoireGo` manquent sur certains navigateurs. */
export function qualiteInitiale({ largeur, tactile, coeurs = 8, memoireGo = 4 }: Appareil): number {
  if (coeurs <= 4 && memoireGo <= 2) return 3;
  if (coeurs <= 4 || memoireGo <= 2) return 2;
  return tactile || largeur < 1024 ? 1 : 0;
}

/**
 * Surveille la cadence. `ajoute` renvoie vrai quand la qualité doit baisser d'un cran : la moitié
 * des images d'une fenêtre dépassent nettement la durée visée. Un à-coup isolé ne compte pas.
 */
export class Regulateur {
  private lentes = 0;
  private total = 0;

  constructor(
    private cadence: number,
    private readonly fenetre = 60,
  ) {}

  ajoute(duree: number): boolean {
    this.total++;
    if (duree > 1.45 / this.cadence) this.lentes++;
    if (this.total < this.fenetre) return false;
    const baisse = this.lentes > this.total / 2;
    this.total = 0;
    this.lentes = 0;
    return baisse;
  }
}
