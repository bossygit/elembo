'use client';

import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { CanvasTexture, MeshBasicMaterial, SRGBColorSpace } from 'three';

import { creerPosePresse, posePresse } from '@/lib/hero/presse';

import type { RefInstant } from './instant';
import type { ModelePresse } from './modeles';

/** Afficheur à deux chiffres : redessiné seulement quand la valeur change. */
function creerAfficheur() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = false;
  const materiau = new MeshBasicMaterial({ map: texture });
  let lu = -1;
  return {
    materiau,
    affiche(n: number) {
      if (n === lu) return;
      lu = n;
      ctx.fillStyle = '#0a0503';
      ctx.fillRect(0, 0, 128, 64);
      ctx.fillStyle = '#ff7a33';
      ctx.font = '700 52px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n).padStart(2, '0'), 64, 35);
      texture.needsUpdate = true;
    },
    liberer() {
      texture.dispose();
      materiau.dispose();
    },
  };
}

/**
 * Presse à coquille. Le plateau, le levier et les biellettes tournent sur leurs vrais axes ; leurs
 * angles viennent tous de la même cinématique (src/lib/hero/presse.ts).
 */
export default function Presse({ modele, instant }: { modele: ModelePresse; instant: RefInstant }) {
  const afficheur = useRef<ReturnType<typeof creerAfficheur> | null>(null);
  const pose = useRef(creerPosePresse());

  /* eslint-disable react-hooks/immutability */
  useEffect(() => {
    const a = creerAfficheur();
    const origine = modele.ecran.material;
    modele.ecran.material = a.materiau;
    afficheur.current = a;
    return () => {
      modele.ecran.material = origine;
      a.liberer();
    };
  }, [modele]);

  useFrame(() => {
    const { mouvement: m } = instant.current;
    const p = posePresse(m.ouverture, pose.current);
    modele.haut.rotation.x = p.plateau;
    modele.levier.rotation.x = p.levier;
    modele.bielles.position.set(0, p.bielles.y, p.bielles.z);
    modele.bielles.rotation.x = p.bielles.rotation;
    modele.gaine.morphTargetInfluences![0] = p.gaine;
    modele.uChaleur.value = m.chaleur;
    afficheur.current?.affiche(m.compte);
  });
  /* eslint-enable react-hooks/immutability */

  return <primitive object={modele.racine} dispose={null} />;
}
