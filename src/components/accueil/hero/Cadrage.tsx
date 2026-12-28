'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { useRef } from 'react';
import type { PerspectiveCamera } from 'three';

import { CADRES, type NomCadre, champVertical, creerPoseCamera, poseCamera } from '@/lib/hero/cadrage';

import type { RefInstant } from './instant';

/** Applique le cadrage. À l'instant de l'affiche, la caméra est là où l'affiche a été prise. */
export default function Cadrage({ instant, cadre }: { instant: RefInstant; cadre: NomCadre }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const taille = useThree((s) => s.size);
  const pose = useRef(creerPoseCamera());

  /* eslint-disable react-hooks/immutability */
  useFrame(() => {
    const c = CADRES[cadre];
    const { position, cible } = poseCamera(c, instant.current.mouvement, pose.current);
    camera.position.set(...position);
    camera.lookAt(...cible);
    const champ = champVertical(taille.width / taille.height, c.proportions, c.champ);
    if (camera.fov !== champ) {
      camera.fov = champ;
      camera.updateProjectionMatrix();
    }
  });
  /* eslint-enable react-hooks/immutability */
  return null;
}
