'use client';

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh } from 'three';

import { type Creation, emprise } from '@/lib/hero/creations';
import { FEUILLE, creerFeuille, deformerFilm } from '@/lib/hero/film';
import { HAUTEUR_TAPIS } from '@/lib/hero/presse';

import type { RefInstant } from './instant';
import { creerMateriauFilm, creerOmbreFilm, creerUniformesFilm } from './materiaux';

/** Film de transfert : découpé au format du visuel, posé, pressé, puis décollé. */
export default function Film({ instant }: { instant: RefInstant }) {
  const film = useMemo(() => {
    const feuille = creerFeuille();
    const geometrie = new BufferGeometry();
    const position = new BufferAttribute(feuille.position, 3).setUsage(DynamicDrawUsage);
    const normale = new BufferAttribute(feuille.normale, 3).setUsage(DynamicDrawUsage);
    geometrie.setAttribute('position', position);
    geometrie.setAttribute('normal', normale);
    geometrie.setAttribute('uv', new BufferAttribute(feuille.uv, 2));
    geometrie.setIndex(new BufferAttribute(feuille.index, 1));
    const uniformes = creerUniformesFilm();
    const mesh = new Mesh(geometrie, creerMateriauFilm(uniformes));
    mesh.customDepthMaterial = creerOmbreFilm(uniformes);
    mesh.castShadow = true;
    mesh.position.y = HAUTEUR_TAPIS;
    mesh.frustumCulled = false;
    mesh.visible = false;
    return { feuille, position, normale, uniformes, mesh, bords: { haut: 0, bas: 0 }, portee: null as Creation | null };
  }, []);

  useEffect(
    () => () => {
      film.mesh.geometry.dispose();
      film.mesh.material.dispose();
      film.mesh.customDepthMaterial?.dispose();
    },
    [film],
  );

  /* eslint-disable react-hooks/immutability */
  useFrame(() => {
    const { creation, visuel, mouvement: m } = instant.current;
    film.mesh.visible = m.film.visible && m.film.opacite > 0.002;
    if (!film.mesh.visible) return;
    if (film.portee !== creation && visuel) {
      film.portee = creation;
      const e = emprise(creation);
      film.bords = e;
      const { largeur, marge } = FEUILLE;
      const longueur = e.bas - e.haut + 2 * marge;
      film.uniformes.uCadre.value.set((largeur - e.largeur) / 2 / largeur, marge / longueur, largeur / e.largeur, longueur / (e.bas - e.haut));
      film.uniformes.uMotif.value = visuel;
    }
    deformerFilm(film.feuille, m.film, film.bords.haut, film.bords.bas, m.ouverture);
    film.position.needsUpdate = true;
    film.normale.needsUpdate = true;
    film.uniformes.uEncre.value = m.film.encre;
    film.uniformes.uOpacite.value = m.film.opacite;
  });
  /* eslint-enable react-hooks/immutability */

  return <primitive object={film.mesh} dispose={null} />;
}
