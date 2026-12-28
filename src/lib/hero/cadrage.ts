// Cadrage de la scène : une vue trois-quarts à longue focale, presque fixe.
//
// La caméra cadre comme une image en `object-fit: cover` : l'affiche fixe et la scène, rendues dans
// le même cadre, se superposent exactement quelles que soient les proportions de l'écran. Si une
// valeur de CADRES change, relancer scripts/hero/affiches.mjs.

import type { Mouvement } from './mouvement';

const RAD = Math.PI / 180;
type Vec3 = [number, number, number];

export type NomCadre = 'large' | 'compact';

export type Cadre = {
  /** Largeur ÷ hauteur de l'affiche. */
  proportions: number;
  /** Champ vertical, en degrés. */
  champ: number;
  /** Azimut (depuis l'avant, vers la droite) et hauteur de vue, en degrés. */
  azimut: number;
  site: number;
  distance: number;
  /** Point visé (m), puis ses décalages pendant le pressage et la présentation. */
  cible: Vec3;
  pressage: Vec3;
  presentation: Vec3;
  /** Part de la distance gagnée au pressage, et ajoutée à la présentation. */
  avance: number;
  retrait: number;
};

export const CADRES: Record<NomCadre, Cadre> = {
  // Le bas du cadre large reste libre : la légende s'y superpose à partir de 1024 px.
  large: { proportions: 1.15, champ: 25, azimut: 35, site: 26, distance: 2.75, cible: [-0.05, 0.235, 0.065], pressage: [0.02, -0.09, 0.03], presentation: [-0.15, 0.095, 0.17], avance: 0.18, retrait: 0.0107 },
  compact: { proportions: 1, champ: 25, azimut: 33.5, site: 26.5, distance: 2.68, cible: [0, 0.3, 0.04], pressage: [0.02, -0.075, 0.03], presentation: [-0.21, 0.03, 0.2], avance: 0.11, retrait: 0.09 },
};

/** Bandes où la scène se fond dans la page, en part de la largeur du cadre large. */
export const FONDU = { gauche: 0.1, droite: 0.06 };

/** Largeur d'écran (px) à partir de laquelle le cadre large s'applique, pour l'affiche et la scène. */
export const SEUIL_LARGE = 640;

/** Champ vertical (degrés) pour un cadre donné, à partir des proportions et du champ de référence. */
export function champVertical(proportions: number, reference: number, champReference: number): number {
  const demi = Math.tan((champReference / 2) * RAD);
  return (2 * Math.atan(proportions > reference ? (demi * reference) / proportions : demi)) / RAD;
}

export type PoseCamera = { position: Vec3; cible: Vec3 };
export const creerPoseCamera = (): PoseCamera => ({ position: [0, 0, 0], cible: [0, 0, 0] });

/** Place la caméra : elle s'approche au pressage, suit le t-shirt qui se lève, puis le présente. */
export function poseCamera(c: Cadre, { approche, recul, suivi }: Pick<Mouvement, 'approche' | 'recul' | 'suivi'>, sortie: PoseCamera): PoseCamera {
  const distance = c.distance * (1 - c.avance * approche + c.retrait * recul + 0.06 * suivi);
  const azimut = (c.azimut - 2.5 * approche) * RAD;
  const site = (c.site - 4 * recul) * RAD;
  for (let i = 0; i < 3; i++) sortie.cible[i] = c.cible[i] + approche * c.pressage[i] + recul * c.presentation[i];
  sortie.cible[1] -= 0.12 * suivi;
  sortie.position[0] = sortie.cible[0] + distance * Math.cos(site) * Math.sin(azimut);
  sortie.position[1] = sortie.cible[1] + distance * Math.sin(site);
  sortie.position[2] = sortie.cible[2] + distance * Math.cos(site) * Math.cos(azimut);
  return sortie;
}
