// Les quatre créations montrées dans le Hero, et leur place sur le textile.
//
// Visuels originaux : sources dans assets/hero/creations, rendus par scripts/hero/creations.mjs.
// Le placement reprend la zone DTF « avant » du catalogue (21 × 30 cm, à 7 cm sous le col) : ce que
// montre le Hero est ce que l'atelier imprime. tests/heroCreations.test.ts vérifie l'accord.

export type Creation = {
  id: string;
  genre: 'Slogan' | 'Illustration' | 'Logo' | 'Création artistique';
  /** Couleur du t-shirt. */
  textile: string;
  image: string;
  /** Hauteur ÷ largeur du visuel. */
  ratio: number;
};

export const CREATIONS: readonly Creation[] = [
  { id: 'slogan', genre: 'Slogan', textile: '#F4F3EF', image: '/hero/creations/slogan.webp', ratio: 812 / 840 },
  { id: 'portrait', genre: 'Illustration', textile: '#1A1A1C', image: '/hero/creations/portrait.webp', ratio: 1080 / 840 },
  { id: 'logo', genre: 'Logo', textile: '#FF5A12', image: '/hero/creations/logo.webp', ratio: 330 / 840 },
  // Le beige demandé pour le Hero n'est pas une couleur vendue aujourd'hui au catalogue.
  { id: 'fleuve', genre: 'Création artistique', textile: '#D9C6A5', image: '/hero/creations/fleuve.webp', ratio: 1060 / 840 },
];

/** Rang de la création du cycle suivant : la prochaine dont le visuel est chargé, sinon la même. */
export function prochaineCreation(rang: number, pretes: ReadonlySet<number>): number {
  for (let i = 1; i < CREATIONS.length; i++) {
    const suivant = (rang + i) % CREATIONS.length;
    if (pretes.has(suivant)) return suivant;
  }
  return rang;
}

/** Zone d'impression « avant » du t-shirt : 63,2 × 79 cm de textile ; zone DTF en cm. */
const ZONE = { l: 63.2, h: 79 };
const DTF = { gauche: 21.1, haut: 18.85, l: 21, h: 30 };

/** Rectangle du visuel dans les coordonnées (0..1, v vers le bas) de la zone avant. */
export function placement(c: Creation): { x: number; y: number; l: number; h: number } {
  const largeur = Math.min(DTF.l, DTF.h / c.ratio);
  return { x: (DTF.gauche + (DTF.l - largeur) / 2) / ZONE.l, y: DTF.haut / ZONE.h, l: largeur / ZONE.l, h: (largeur * c.ratio) / ZONE.h };
}

/**
 * Où tombe la zone avant une fois le t-shirt posé (m, z vers l'avant depuis le centre du plateau) :
 * mesuré sur la simulation, car le tissu détendu s'allonge un peu par rapport à son patron.
 */
const POSE = { origineZ: -0.3048, parV: 0.8012, parU: 0.6397 };

/** Bords du visuel sur le tapis : c'est là que le film doit se poser. */
export function emprise(c: Creation): { haut: number; bas: number; largeur: number } {
  const p = placement(c);
  return { haut: POSE.origineZ + POSE.parV * p.y, bas: POSE.origineZ + POSE.parV * (p.y + p.h), largeur: POSE.parU * p.l };
}
