// Quand garder l'affiche fixe au lieu d'animer la scène.

export type RaisonSecours = 'mouvement-reduit' | 'economie' | 'webgl' | 'erreur';

export type Conditions = { webgl: boolean; mouvementReduit: boolean; economie: boolean };

/** Raison de garder l'affiche, ou null si la scène peut s'animer. Le choix de la personne prime. */
export function raisonDuSecours({ webgl, mouvementReduit, economie }: Conditions): RaisonSecours | null {
  if (mouvementReduit) return 'mouvement-reduit';
  if (economie) return 'economie';
  return webgl ? null : 'webgl';
}
