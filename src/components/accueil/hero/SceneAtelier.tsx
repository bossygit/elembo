'use client';

import { Canvas, useThree } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type IUniform, type Light, type Material, NeutralToneMapping, PCFShadowMap, type PerspectiveCamera, type Texture, type WebGLRenderer } from 'three';

import { CADRES, type NomCadre, champVertical } from '@/lib/hero/cadrage';
import { type EtatProduction, INSTANT_AFFICHE, INSTANT_REPETITION } from '@/lib/hero/chronologie';
import { CREATIONS, prochaineCreation } from '@/lib/hero/creations';
import { QUALITES, Regulateur } from '@/lib/hero/qualite';
import { Reserve } from '@/lib/hero/reserve';

import Cadrage from './Cadrage';
import Eclairage from './Eclairage';
import Film from './Film';
import { type RefInstant, creerInstant, placerInstant } from './instant';
import { type Modeles, chargerModeles, chargerVisuel, respirer } from './modeles';
import Presse from './Presse';
import TShirt from './TShirt';

export type EtatLu = { etat: EtatProduction; cycle: number; creation: number };

type Props = {
  cadre: NomCadre;
  /** Faux quand la scène est hors écran, l'onglet masqué ou l'animation en pause. */
  actif: boolean;
  qualiteInitiale: number;
  /** Première image dessinée : la scène peut remplacer l'affiche. */
  onPret: () => void;
  /** Un modèle ou un visuel n'a pas pu être chargé. */
  onEchec: (erreur: unknown) => void;
  /** Le navigateur a repris le processeur graphique. */
  onContextePerdu: () => void;
  onEtat: (etat: EtatLu) => void;
};

/** Visuels des créations : le premier avant de démarrer, les autres un cycle à l'avance. */
function useReserve() {
  const gl = useThree((s) => s.gl);
  const reserve = useMemo(
    () =>
      new Reserve<Texture>(
        (rang) => chargerVisuel(CREATIONS[rang], Math.min(8, gl.capabilities.getMaxAnisotropy())),
        (visuel) => gl.initTexture(visuel), // envoyé au processeur graphique tout de suite, pas pendant l'animation
      ),
    [gl],
  );
  useEffect(() => () => reserve.fermer(), [reserve]);
  return reserve;
}

/**
 * three partage une texture (sa table d'éclairage) entre tous les rendus de la page, et elle retient
 * ceux qui l'ont utilisée, canevas compris. La libérer détache le nôtre ; un autre la recrée au besoin.
 */
function detacherRendu(gl: WebGLRenderer, materiau: Material) {
  const { uniforms } = gl.properties.get(materiau) as { uniforms?: Record<string, IUniform<Texture | null>> };
  uniforms?.dfgLUT?.value?.dispose();
}

function Atelier({ cadre, actif, qualite, onPret, onEchec, onContextePerdu, onEtat, onLent }: Omit<Props, 'qualiteInitiale'> & { qualite: number; onLent: () => void }) {
  const [modeles, setModeles] = useState<Modeles | null>(null);
  const [pret, setPret] = useState(false);
  const instant = useRef(creerInstant(INSTANT_AFFICHE));
  const rang = useRef(0);
  const reserve = useReserve();
  const { gl, scene, camera, advance } = useThree();
  const taille = useThree((s) => s.size);

  useEffect(() => {
    const canevas = gl.domElement;
    canevas.addEventListener('webglcontextlost', onContextePerdu);
    // Retiré avant que R3F ne libère lui-même le contexte, au démontage.
    return () => canevas.removeEventListener('webglcontextlost', onContextePerdu);
  }, [gl, onContextePerdu]);

  /* Modèles, puis premier visuel. */
  useEffect(() => {
    const arret = new AbortController();
    let charges: Modeles | null = null;
    (async () => {
      const [m, visuel] = await Promise.all([chargerModeles(arret.signal), reserve.demander(0)]);
      charges = m;
      if (arret.signal.aborted) return m.liberer();
      if (!visuel) throw new Error('Premier visuel indisponible');
      instant.current.visuel = visuel;
      setModeles(m);
    })().catch((e) => {
      if (!arret.signal.aborted) onEchec(e);
    });
    return () => {
      arret.abort();
      if (!charges) return;
      detacherRendu(gl, charges.tshirt.matieres[0]);
      charges.liberer();
    };
  }, [gl, reserve, onEchec]);

  /*
   * Mise en route, cachée par l'affiche : les shaders sont compilés à part, puis chaque image ajoute
   * une pièce, avec ses textures et ses ombres. En une seule fois, un téléphone moyen ne répondrait
   * plus aux appuis pendant près d'une demi-seconde.
   */
  useEffect(() => {
    if (!modeles) return;
    let annule = false;
    const pieces = scene.children.filter((o) => !(o as Light).isLight);
    const montrer = (visible: boolean) => pieces.forEach((p) => (p.visible = visible));
    const dessiner = (temps: number) => {
      placerInstant(instant.current, temps);
      advance(performance.now() / 1000);
    };
    (async () => {
      await respirer();
      if (annule) return;
      await gl.compileAsync(scene, camera);
      if (annule) return;
      montrer(false);
      for (const piece of pieces) {
        piece.visible = true;
        dessiner(INSTANT_REPETITION);
        await respirer();
        if (annule) return;
      }
      dessiner(INSTANT_AFFICHE);
      setPret(true);
      onPret();
    })().catch((e) => !annule && onEchec(e));
    return () => {
      annule = true;
      montrer(true);
    };
  }, [modeles, gl, scene, camera, advance, onPret, onEchec]);

  /* Horloge : une image par battement, rien quand la scène est inactive. */
  const { cadence } = QUALITES[qualite];
  useEffect(() => {
    if (!pret || !actif) return;
    const regulateur = new Regulateur(cadence);
    // Visuel du cycle suivant. S'il manque, sa création est sautée et il est redemandé au tour d'après.
    const preparer = () => {
      const suivant = (rang.current + 1) % CREATIONS.length;
      reserve
        .demander(suivant)
        .catch(() => reserve.demander((suivant + 1) % CREATIONS.length))
        .catch(() => {});
    };
    preparer();
    let id = 0;
    let avant = performance.now();
    let etat = '';
    const battre = (maintenant: number) => {
      id = requestAnimationFrame(battre);
      const ecoule = (maintenant - avant) / 1000;
      if (ecoule < 1 / cadence - 0.004) return;
      avant = maintenant;
      const i = instant.current;
      const cycle = i.lecture.cycle;
      placerInstant(i, i.temps + Math.min(ecoule, 0.1));
      const l = i.lecture;
      if (l.cycle !== cycle) {
        // Le t-shirt est hors du cadre : c'est le moment de changer de création.
        rang.current = prochaineCreation(rang.current, reserve.disponibles);
        i.creation = CREATIONS[rang.current];
        i.visuel = reserve.lire(rang.current) ?? i.visuel;
        preparer();
      }
      if (l.etat !== etat) {
        etat = l.etat;
        onEtat({ etat: l.etat, cycle: l.cycle, creation: rang.current });
      }
      advance(maintenant / 1000);
      if (regulateur.ajoute(ecoule)) onLent();
    };
    id = requestAnimationFrame(battre);
    return () => cancelAnimationFrame(id);
  }, [pret, actif, cadence, advance, reserve, onEtat, onLent]);

  /* En pause, un changement de taille ou de cadre redessine l'image courante. */
  useEffect(() => {
    if (pret) advance(performance.now() / 1000);
  }, [pret, taille, cadre, qualite, advance]);

  useOutilsDeMiseAuPoint(instant, cadre, pret);

  return (
    <>
      <Cadrage instant={instant} cadre={cadre} />
      {modeles && (
        <>
          <Eclairage instant={instant} ombre={QUALITES[qualite].ombre} />
          <Presse modele={modeles.presse} instant={instant} />
          <TShirt modele={modeles.tshirt} instant={instant} />
          <Film instant={instant} />
        </>
      )}
    </>
  );
}

/** Hors production : aller à un instant, mesurer, prendre l'affiche (scripts/hero/affiches.mjs). */
function useOutilsDeMiseAuPoint(instant: RefInstant, cadre: NomCadre, pret: boolean) {
  const { gl, scene, camera, advance } = useThree();
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || !pret) return;
    const outils = {
      aller(temps: number) {
        placerInstant(instant.current, temps);
        advance(performance.now() / 1000);
        return instant.current.lecture;
      },
      async creation(rang: number) {
        instant.current.visuel = await chargerVisuel(CREATIONS[rang], 8);
        instant.current.creation = CREATIONS[rang];
        advance(performance.now() / 1000);
      },
      info: () => ({ appels: gl.info.render.calls, triangles: gl.info.render.triangles, geometries: gl.info.memory.geometries, textures: gl.info.memory.textures, programmes: gl.info.programs?.length }),
      /** Image PNG du cadre en cours, à la largeur demandée, sur fond transparent. */
      capture(largeur: number) {
        const { width, height } = gl.domElement;
        const c = camera as PerspectiveCamera;
        const [champ, proportions, dpr] = [c.fov, c.aspect, gl.getPixelRatio()];
        const hauteur = Math.round(largeur / CADRES[cadre].proportions);
        gl.setPixelRatio(1);
        gl.setSize(largeur, hauteur, false);
        c.aspect = largeur / hauteur;
        c.fov = champVertical(c.aspect, CADRES[cadre].proportions, CADRES[cadre].champ);
        c.updateProjectionMatrix();
        gl.render(scene, c);
        const url = gl.domElement.toDataURL('image/png');
        gl.setPixelRatio(dpr);
        gl.setSize(width / dpr, height / dpr, false);
        c.aspect = proportions;
        c.fov = champ;
        c.updateProjectionMatrix();
        gl.render(scene, c);
        return url;
      },
      gl,
      scene,
    };
    (window as unknown as { __elemboHero?: typeof outils }).__elemboHero = outils;
    return () => {
      delete (window as unknown as { __elemboHero?: typeof outils }).__elemboHero;
    };
  }, [instant, cadre, pret, gl, scene, camera, advance]);
}

/** La scène 3D du Hero : chargée à part, après le contenu de la page. */
export default function SceneAtelier({ qualiteInitiale, ...props }: Props) {
  const [qualite, setQualite] = useState(qualiteInitiale);
  const baisser = useCallback(() => setQualite((q) => Math.min(q + 1, QUALITES.length - 1)), []);
  const dpr = Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio, QUALITES[qualite].dprMax);

  return (
    <Canvas
      frameloop="never"
      shadows={{ type: PCFShadowMap }}
      dpr={dpr}
      camera={{ fov: 25, near: 0.5, far: 9 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance', toneMapping: NeutralToneMapping, toneMappingExposure: 1.05 }}
      style={{ pointerEvents: 'none' }}
      aria-hidden
    >
      <Atelier {...props} qualite={qualite} onLent={baisser} />
    </Canvas>
  );
}
