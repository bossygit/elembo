// Film de transfert : une feuille souple, pliée par le calcul à chaque image.
//
// Deux mouvements, tous deux sans étirement : la pose (la feuille arrive face à la caméra, son bord
// avant touche d'abord, le reste se couche vers la charnière) et le décollement (elle s'enroule
// depuis le coin arrière droit, vers l'avant gauche).
// Repère du tapis, en mètres : x à droite, y au-dessus du tapis, z vers l'avant.

import { OUVERTURE_MAX, planPlateau } from './presse';

export const FEUILLE = { largeur: 0.24, marge: 0.015, colonnes: 24, lignes: 26 } as const;

/** Hauteur du film posé, au-dessus du tapis : tissu (deux couches) puis film. */
export const ASSISE = 0.0076;

export type PoseFilm = {
  /** Décalage de toute la feuille par rapport à sa place sur le textile. */
  x: number;
  y: number;
  z: number;
  /** Inclinaison (rad) de la feuille autour de son bord avant, face vers la caméra. */
  tangage: number;
  /** Cambrure (rad) vers le bord arrière, et part de la feuille déjà couchée (0..1). */
  releve: number;
  appui: number;
  /** 0 : collé ; 1 : entièrement décollé. */
  decollement: number;
};

export type Feuille = { position: Float32Array; normale: Float32Array; uv: Float32Array; index: Uint16Array };

export function creerFeuille(): Feuille {
  const { colonnes, lignes } = FEUILLE;
  const n = (colonnes + 1) * (lignes + 1);
  const uv = new Float32Array(n * 2);
  const index = new Uint16Array(colonnes * lignes * 6);
  for (let l = 0, i = 0; l <= lignes; l++) for (let c = 0; c <= colonnes; c++) uv.set([c / colonnes, l / lignes], 2 * i++);
  for (let l = 0, i = 0; l < lignes; l++)
    for (let c = 0; c < colonnes; c++) {
      const a = l * (colonnes + 1) + c;
      const b = a + colonnes + 1;
      index.set([a, b, a + 1, a + 1, b, b + 1], 6 * i++);
    }
  return { position: new Float32Array(n * 3), normale: new Float32Array(n * 3), uv, index };
}

const RAYON_POSE = 0.3;
const RAYON_DECOLLEMENT = 0.024;
const BIAIS = (18 * Math.PI) / 180;
const DIR = { x: -Math.cos(BIAIS), z: Math.sin(BIAIS) };
const melange = (a: number, b: number, t: number) => a + (b - a) * Math.min(Math.max(t, 0), 1);

/** Écrit positions et normales de la feuille ; `haut` et `bas` : bords du visuel sur le tapis (m). */
export function deformerFilm(f: Feuille, pose: PoseFilm, haut: number, bas: number, ouverture = OUVERTURE_MAX): void {
  const { largeur, marge, colonnes, lignes } = FEUILLE;
  const z0 = haut - marge;
  const longueur = bas - haut + 2 * marge;
  const plan = planPlateau(ouverture);
  const decolle = pose.decollement > 0;

  // Décollement : `front` avance le long de DIR ; ce qu'il a dépassé s'enroule puis file droit.
  const etendue = largeur * Math.abs(DIR.x) + longueur * DIR.z;
  const front = pose.decollement * (etendue + 0.13);
  const angleMax = (melange(112, 166, pose.decollement * 1.5) * Math.PI) / 180;
  const ligne = pose.appui * longueur;
  const zAvant = z0 + longueur;
  const [cosT, sinT] = [Math.cos(pose.tangage), Math.sin(pose.tangage)];

  for (let l = 0, i = 0; l <= lignes; l++)
    for (let c = 0; c <= colonnes; c++, i += 3) {
      let x = (c / colonnes - 0.5) * largeur;
      const v = (l / lignes) * longueur;
      let z = z0 + v;
      let y = ASSISE;
      let nx = 0;
      let ny = 1;
      let nz = 0;
      if (decolle) {
        const s = (x - largeur / 2) * DIR.x + v * DIR.z; // 0 au coin arrière droit
        const q = front - s;
        if (q > 0) {
          const phi = Math.min(q / RAYON_DECOLLEMENT, angleMax);
          const reste = q - RAYON_DECOLLEMENT * phi;
          const avance = q - RAYON_DECOLLEMENT * Math.sin(phi) - reste * Math.cos(phi);
          x += avance * DIR.x;
          z += avance * DIR.z;
          y += RAYON_DECOLLEMENT * (1 - Math.cos(phi)) + reste * Math.sin(phi);
          nx = Math.sin(phi) * DIR.x;
          nz = Math.sin(phi) * DIR.z;
          ny = Math.cos(phi);
        }
      } else {
        const q = pose.releve > 0 ? longueur - v - ligne : 0; // depuis la ligne de contact, vers la charnière
        if (q > 0) {
          const phi = Math.min(q / RAYON_POSE, pose.releve);
          const reste = q - RAYON_POSE * phi;
          z = zAvant - ligne - RAYON_POSE * Math.sin(phi) - reste * Math.cos(phi);
          y += RAYON_POSE * (1 - Math.cos(phi)) + reste * Math.sin(phi);
          ny = Math.cos(phi);
          nz = Math.sin(phi);
        }
        if (pose.tangage > 0) {
          const [recul, leve] = [zAvant - z, y - ASSISE];
          z = zAvant - (recul * cosT - leve * sinT);
          y = ASSISE + recul * sinT + leve * cosT;
          [ny, nz] = [ny * cosT - nz * sinT, nz * cosT + ny * sinT];
        }
      }
      x += pose.x;
      y += pose.y;
      z += pose.z;
      // Presse en descente : la face chauffante écrase film et textile ensemble.
      if (pose.appui === 1 && !decolle) y = Math.min(y, Math.max(plan.origine + plan.pente * z, 0.0004));
      f.position[i] = x;
      f.position[i + 1] = y;
      f.position[i + 2] = z;
      f.normale[i] = nx;
      f.normale[i + 1] = ny;
      f.normale[i + 2] = nz;
    }
}
