'use client';

import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { AnimationMixer } from 'three';

import { type Creation, placement } from '@/lib/hero/creations';
import { HAUTEUR_TAPIS, planPlateau } from '@/lib/hero/presse';

import type { RefInstant } from './instant';
import type { ModeleTShirt } from './modeles';

/**
 * Le t-shirt : un seul maillage, réutilisé à chaque cycle. Ses plis viennent d'une simulation de
 * tissu enregistrée dans le GLB ; couleur et motif changent quand il est hors du cadre.
 */
export default function TShirt({ modele, instant }: { modele: ModeleTShirt; instant: RefInstant }) {
  const mixer = useRef<AnimationMixer | null>(null);
  const portee = useRef<Creation | null>(null);

  useEffect(() => {
    const m = new AnimationMixer(modele.racine);
    m.clipAction(modele.clip).play();
    mixer.current = m;
    return () => {
      m.stopAllAction();
      m.uncacheRoot(modele.racine);
    };
  }, [modele]);

  /* eslint-disable react-hooks/immutability */
  useFrame(() => {
    const { creation, visuel, lecture, mouvement: m } = instant.current;
    const u = modele.uniformes;
    if (portee.current !== creation && visuel) {
      portee.current = creation;
      for (const matiere of modele.matieres) matiere.color.set(creation.textile);
      const p = placement(creation);
      u.uCadre.value.set(p.x, p.y, 1 / p.l, 1 / p.h);
      u.uMotif.value = visuel;
    }
    mixer.current?.setTime(lecture.t);
    const plan = planPlateau(m.ouverture);
    u.uPlan.value.set(HAUTEUR_TAPIS + plan.origine, plan.pente, m.serrage);
    u.uRevelation.value = m.revelation;
    u.uPorte.value = m.porte;
  });
  /* eslint-enable react-hooks/immutability */

  return <primitive object={modele.racine} dispose={null} />;
}
