// Cinématique de la presse à coquille.
//
// Le plateau chauffant pivote sur sa charnière B. Il est relié au levier (pivot A) par une paire de
// biellettes DE : ouvrir ou fermer, c'est tourner le levier, et tout le reste s'en déduit. Aucune
// pièce n'a d'animation propre. Cotes et contrôles : scripts/blender/elembo-presse/geometrie.py.
//
// Repère : s vers l'avant depuis le centre du plateau, h au-dessus du tapis, en millimètres.
// Dans la scène (mètres) : x = droite, y = h + tapis, z = s.

type Point = [number, number];

export const COTES = {
  A: [-295.4, 176.1] as Point, // pivot du levier
  B: [-273.0, 43.2] as Point, // charnière du plateau chauffant
  AD: 130.3,
  DE: 117.4,
  BE: 218.0,
  angleBE: 14, // presse fermée, en degrés
  coude: 24.7, // entre AD et la branche de la poignée
  DH: 349.7,
} as const;

/** Tapis au-dessus de la table (m) et course du plateau (degrés). */
export const HAUTEUR_TAPIS = 0.115;
export const OUVERTURE_MAX = 37;

/**
 * Reculs dans la profondeur de l'image (m), sans effet sur la position à l'écran. Autour des arêtes
 * du plateau, les deux épaisseurs du t-shirt se croisent de quelques millimètres et leurs facettes
 * coupent l'angle : l'envers passe donc derrière l'endroit, et le plateau derrière les deux.
 */
export const RETRAIT_ENVERS = 0.0145;
export const RETRAIT_PLATEAU = RETRAIT_ENVERS + 0.0095;

const RAD = Math.PI / 180;
const polaire = (o: Point, r: number, deg: number): Point => [o[0] + r * Math.cos(deg * RAD), o[1] + r * Math.sin(deg * RAD)];

/** Position des articulations pour une ouverture du plateau (degrés). */
export function embiellage(ouverture: number) {
  const { A, B, AD, DE, BE } = COTES;
  const E = polaire(B, BE, COTES.angleBE + ouverture);
  const dx = E[0] - A[0];
  const dy = E[1] - A[1];
  const d = Math.hypot(dx, dy);
  const a = (AD * AD - DE * DE + d * d) / (2 * d);
  const n = Math.sqrt(Math.max(AD * AD - a * a, 0));
  // Solution haute : le coude reste au-dessus de la ligne AE, avant le point mort.
  const D: Point = [A[0] + (a * dx - n * dy) / d, A[1] + (a * dy + n * dx) / d];
  const levier = Math.atan2(D[1] - A[1], D[0] - A[0]) / RAD;
  return { D, E, H: polaire(D, COTES.DH, levier + COTES.coude), levier };
}

export const LEVIER_FERME = embiellage(0).levier;
export const LEVIER_OUVERT = embiellage(OUVERTURE_MAX).levier;

/** Ouverture du plateau (degrés) imposée par l'angle du levier. */
export function ouvertureDuLevier(levier: number): number {
  const l = Math.min(Math.max(levier, LEVIER_FERME), LEVIER_OUVERT);
  if (l === LEVIER_FERME) return 0;
  const { A, B, AD, DE, BE } = COTES;
  const D = polaire(A, AD, l);
  const dx = D[0] - B[0];
  const dy = D[1] - B[1];
  const d = Math.hypot(dx, dy);
  const cos = (BE * BE + d * d - DE * DE) / (2 * BE * d);
  const ouverture = (Math.atan2(dy, dx) - Math.acos(Math.min(Math.max(cos, -1), 1))) / RAD - COTES.angleBE;
  return Math.min(Math.max(ouverture, 0), OUVERTURE_MAX);
}

/** Rotations autour de X (rad) à appliquer aux nœuds, et place des biellettes (m). */
export type PosePresse = { plateau: number; levier: number; bielles: { y: number; z: number; rotation: number }; gaine: number };

export const creerPosePresse = (): PosePresse => ({ plateau: 0, levier: 0, bielles: { y: 0, z: 0, rotation: 0 }, gaine: 0 });

const angleBielle = ({ D, E }: { D: Point; E: Point }) => Math.atan2(D[1] - E[1], D[0] - E[0]);
const BIELLE_FERMEE = angleBielle(embiellage(0));

export function posePresse(ouverture: number, sortie: PosePresse): PosePresse {
  const m = embiellage(ouverture);
  sortie.plateau = -ouverture * RAD;
  sortie.levier = -(m.levier - LEVIER_FERME) * RAD;
  sortie.bielles.y = m.E[1] / 1000 + HAUTEUR_TAPIS;
  sortie.bielles.z = m.E[0] / 1000;
  sortie.bielles.rotation = BIELLE_FERMEE - angleBielle(m);
  sortie.gaine = ouverture / OUVERTURE_MAX;
  return sortie;
}

/** Face chauffante : hauteur au-dessus du tapis (m) = origine + pente · z. */
export function planPlateau(ouverture: number): { origine: number; pente: number } {
  const [zb, yb] = [COTES.B[0] / 1000, COTES.B[1] / 1000];
  const pente = Math.tan(ouverture * RAD);
  return { origine: yb - yb / Math.cos(ouverture * RAD) - zb * pente, pente };
}

export function hauteurPlateau(ouverture: number, z: number): number {
  const p = planPlateau(ouverture);
  return p.origine + p.pente * z;
}
