// Ce que le Hero montre : l'affiche d'abord, puis la scène, et l'affiche de nouveau si la scène
// ne peut pas tourner. L'affiche est toujours là : aucune de ces phases ne laisse un vide.

import type { RaisonSecours } from './secours';

export type Phase = 'attente' | 'chargement' | 'fondu' | 'scene' | 'secours';

export type Affichage = {
  phase: Phase;
  raison: RaisonSecours | null;
  /** Relances après une perte du contexte graphique. */
  relances: number;
};

export type Evenement =
  | { type: 'depart' } // la page est chargée et le Hero à l'écran
  | { type: 'pret' } // la scène a dessiné sa première image
  | { type: 'fondu-fini' } // la scène recouvre l'affiche
  | { type: 'empeche'; raison: RaisonSecours }
  | { type: 'permis' } // le mouvement réduit ou l'économie de données ne s'appliquent plus
  | { type: 'echec' } // code, modèle ou visuel non chargé
  | { type: 'contexte-perdu' }; // le navigateur a repris le processeur graphique

export const AFFICHAGE_INITIAL: Affichage = { phase: 'attente', raison: null, relances: 0 };
const RELANCES_MAX = 2;

export const sceneMontee = ({ phase }: Affichage): boolean => phase === 'chargement' || phase === 'fondu' || phase === 'scene';

/** Phase suivante. Un événement qui ne concerne plus la phase en cours est ignoré. */
export function suivant(a: Affichage, e: Evenement): Affichage {
  switch (e.type) {
    case 'depart':
      return a.phase === 'attente' ? { ...a, phase: 'chargement' } : a;
    case 'pret':
      return a.phase === 'chargement' ? { ...a, phase: 'fondu' } : a;
    case 'fondu-fini':
      return a.phase === 'fondu' ? { ...a, phase: 'scene' } : a;
    case 'empeche':
      return a.phase === 'secours' ? a : { ...a, phase: 'secours', raison: e.raison };
    case 'permis':
      return a.raison === 'mouvement-reduit' || a.raison === 'economie' ? { ...a, phase: 'attente', raison: null } : a;
    case 'echec':
      return sceneMontee(a) ? { ...a, phase: 'secours', raison: 'erreur' } : a;
    case 'contexte-perdu':
      if (!sceneMontee(a)) return a;
      return a.relances < RELANCES_MAX ? { ...a, phase: 'attente', relances: a.relances + 1 } : { ...a, phase: 'secours', raison: 'erreur' };
  }
}
