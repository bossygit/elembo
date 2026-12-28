'use client';

import dynamic from 'next/dynamic';
import { type CSSProperties, Component, type ReactNode, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';

import { Lecture, Pause } from '@/components/site/Icons';
import { AFFICHAGE_INITIAL, sceneMontee, suivant } from '@/lib/hero/affichage';
import { FONDU, SEUIL_LARGE } from '@/lib/hero/cadrage';
import type { EtatScene } from '@/lib/hero/chronologie';
import { CREATIONS } from '@/lib/hero/creations';
import { qualiteInitiale } from '@/lib/hero/qualite';
import { raisonDuSecours } from '@/lib/hero/secours';

import type { EtatLu } from './SceneAtelier';

// Three.js et la scène forment un paquet à part, demandé après le chargement de la page.
const SceneAtelier = dynamic(() => import('./SceneAtelier'), { ssr: false });

type NavigateurEtendu = Navigator & { deviceMemory?: number; connection?: { saveData?: boolean; effectiveType?: string } };

/** WebGL 2 sur un vrai processeur graphique : en rendu logiciel, la scène serait saccadée. */
function webglDisponible(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

function lireQualite(): number {
  const n = navigator as NavigateurEtendu;
  return qualiteInitiale({
    largeur: window.innerWidth,
    dpr: window.devicePixelRatio,
    tactile: window.matchMedia('(pointer: coarse)').matches,
    coeurs: n.hardwareConcurrency,
    memoireGo: n.deviceMemory,
  });
}

const REQUETE_LARGE = `(min-width: ${SEUIL_LARGE}px)`;
const suivreLargeur = (prevenir: () => void) => {
  const m = window.matchMedia(REQUETE_LARGE);
  m.addEventListener('change', prevenir);
  return () => m.removeEventListener('change', prevenir);
};

/** Une erreur dans la scène, ou son code qui n'arrive pas, ramène l'affiche sans toucher au reste. */
class Garde extends Component<{ onEchec: (erreur: unknown) => void; children: ReactNode }, { tombee: boolean }> {
  state = { tombee: false };
  static getDerivedStateFromError() {
    return { tombee: true };
  }
  componentDidCatch(erreur: unknown) {
    this.props.onEchec(erreur);
  }
  render() {
    return this.state.tombee ? null : this.props.children;
  }
}

/** Ce que la phrase met en avant pendant que chaque création passe sous la presse. */
const GENRES = ['tes slogans', 'tes illustrations', 'ton logo', 'tes dessins'] as const;
const LIAISONS = [', ', ', ', ' et ', '.'] as const;

/**
 * La scène 3D du Hero, posée sur son affiche fixe (`children`, rendue par le serveur).
 *
 * L'affiche est l'état normal ; la scène la remplace quand elle est prête, et lui rend la place si
 * WebGL manque, si la personne demande moins de mouvement ou si un fichier ne se charge pas. Elle
 * ne tourne que visible à l'écran. L'état courant est lisible dans les attributs `data-hero-*`.
 */
export default function AnimationHero({ children }: { children: ReactNode }) {
  const racine = useRef<HTMLDivElement>(null);
  const [affichage, signaler] = useReducer(suivant, AFFICHAGE_INITIAL);
  const [visible, setVisible] = useState(false);
  const [enPause, setEnPause] = useState(false);
  const [qualite, setQualite] = useState(0);
  const [lu, setLu] = useState<EtatLu | null>(null);
  const large = useSyncExternalStore(suivreLargeur, () => window.matchMedia(REQUETE_LARGE).matches, () => true);
  const { phase } = affichage;

  /* Préférences de la personne : suivies en direct. */
  useEffect(() => {
    const reduit = window.matchMedia('(prefers-reduced-motion: reduce)');
    const connexion = (navigator as NavigateurEtendu).connection;
    const economie = connexion?.saveData === true || /2g$/.test(connexion?.effectiveType ?? '');
    const evaluer = () => {
      const raison = raisonDuSecours({ webgl: true, mouvementReduit: reduit.matches, economie });
      signaler(raison ? { type: 'empeche', raison } : { type: 'permis' });
    };
    evaluer();
    reduit.addEventListener('change', evaluer);
    return () => reduit.removeEventListener('change', evaluer);
  }, []);

  /* À l'écran, et dans un onglet au premier plan. */
  useEffect(() => {
    let present = false;
    const relever = () => setVisible(present && document.visibilityState === 'visible');
    const observateur = new IntersectionObserver((entrees) => {
      present = entrees[entrees.length - 1].isIntersecting;
      relever();
    });
    observateur.observe(racine.current!);
    document.addEventListener('visibilitychange', relever);
    return () => {
      observateur.disconnect();
      document.removeEventListener('visibilitychange', relever);
    };
  }, []);

  /* Départ : une fois la page chargée et le navigateur au repos. */
  useEffect(() => {
    if (phase !== 'attente' || !visible) return;
    const repos = typeof window.requestIdleCallback === 'function';
    let attente = 0;
    const partir = () => {
      if (!webglDisponible()) return signaler({ type: 'empeche', raison: 'webgl' });
      setQualite(lireQualite());
      signaler({ type: 'depart' });
    };
    const apresChargement = () => {
      attente = repos ? window.requestIdleCallback(partir, { timeout: 3000 }) : window.setTimeout(partir, 300);
    };
    if (document.readyState === 'complete') apresChargement();
    else window.addEventListener('load', apresChargement, { once: true });
    return () => {
      window.removeEventListener('load', apresChargement);
      if (repos) window.cancelIdleCallback(attente);
      else window.clearTimeout(attente);
    };
  }, [phase, visible]);

  /* La scène apparaît sur l'affiche, dans la même pose ; elle ne bouge qu'ensuite. */
  useEffect(() => {
    if (phase !== 'fondu') return;
    const fin = window.setTimeout(() => signaler({ type: 'fondu-fini' }), 600);
    return () => window.clearTimeout(fin);
  }, [phase]);

  const onPret = useCallback(() => signaler({ type: 'pret' }), []);
  const onContextePerdu = useCallback(() => signaler({ type: 'contexte-perdu' }), []);
  const onEchec = useCallback((erreur: unknown) => {
    console.warn('Hero : scène 3D indisponible, l’affiche reste en place.', erreur);
    signaler({ type: 'echec' });
  }, []);

  const actif = phase === 'scene' && visible && !enPause;
  const montee = sceneMontee(affichage);
  const scene = useMemo(
    () =>
      montee && (
        <Garde onEchec={onEchec}>
          <SceneAtelier
            cadre={large ? 'large' : 'compact'}
            actif={actif}
            qualiteInitiale={qualite}
            onPret={onPret}
            onEchec={onEchec}
            onContextePerdu={onContextePerdu}
            onEtat={setLu}
          />
        </Garde>
      ),
    [montee, large, actif, qualite, onPret, onEchec, onContextePerdu],
  );

  const etat: EtatScene = phase === 'secours' ? 'secours' : phase === 'fondu' ? 'pret' : phase === 'scene' ? (lu?.etat ?? 'pret') : 'chargement';
  const creation = phase === 'scene' && lu ? lu.creation : 0;

  return (
    <div
      ref={racine}
      data-hero-etat={etat}
      data-hero-secours={affichage.raison ?? undefined}
      data-hero-cycle={phase === 'scene' ? lu?.cycle : undefined}
      data-hero-creation={CREATIONS[creation].id}
      data-hero-pause={enPause || undefined}
      className="hero-scene"
      style={{ '--fondu-gauche': `${FONDU.gauche * 100}%`, '--fondu-droite': `${100 - FONDU.droite * 100}%` } as CSSProperties}
    >
      <div className="hero-cadre">
        <div className={phase === 'scene' ? 'opacity-0' : undefined}>{children}</div>
        {scene && <div className={`absolute inset-0 transition-opacity duration-500 ease-linear ${phase === 'chargement' ? 'opacity-0' : ''}`}>{scene}</div>}
      </div>

      <div className="hero-legende">
        <button
          type="button"
          onClick={() => setEnPause((p) => !p)}
          disabled={phase !== 'scene'}
          aria-label={enPause ? 'Reprendre l’animation' : 'Mettre l’animation en pause'}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-creme/25 text-creme transition-colors duration-300 hover:border-creme hover:bg-creme hover:text-encre disabled:invisible"
        >
          {enPause ? <Lecture className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
        </button>
        <p className="text-sm leading-snug text-creme/60">
          On imprime{' '}
          {GENRES.map((genre, i) => (
            <span key={genre}>
              <span className={`transition-colors duration-700 ${i === creation ? 'text-creme' : ''}`}>{genre}</span>
              {LIAISONS[i]}
            </span>
          ))}
          <span className="mt-0.5 block text-xs text-creme/55">{phase === 'secours' ? 'Image' : 'Animation'} 3D d’illustration.</span>
        </p>
      </div>
    </div>
  );
}
