'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { BackSide, BoxGeometry, Color, type DirectionalLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator, PlaneGeometry, type PointLight, Scene } from 'three';

import type { RefInstant } from './instant';

/** Boîtes à lumière du studio, vues seulement dans les reflets : position, taille, couleur, force. */
const BOITES: [number, number, number, number, number, string, number][] = [
  [-0.3, 3.0, 0.7, 2.4, 1.6, '#fff8f0', 3.4], // plafonnier doux
  [-3.0, 1.3, 1.0, 1.0, 2.2, '#eef2ff', 4.6], // bande gauche, froide
  [-2.2, 1.7, -2.9, 3.4, 1.5, '#e9edf7', 2.6], // panneau arrière : se reflète sur les faces horizontales
  [2.6, 0.8, -2.4, 0.45, 1.9, '#ff6a1f', 8.0], // filet orange, côté droit
  [2.4, 1.4, 2.6, 1.6, 1.0, '#fff4e8', 1.4], // débouchage côté caméra
  [-0.6, -1.1, 2.4, 3.4, 1.4, '#d9dce6', 1.7], // rebond du sol, devant
  [-1.7, -1.4, -1.9, 3.2, 1.8, '#d3d8e4', 1.8], // rebond arrière : se reflète sur la face chauffante ouverte
  [1.9, -1.2, -1.9, 1.3, 1.2, '#ff7a30', 2.0], // rebond orange, sous le côté droit
];

/** Environnement du studio, calculé sur place : aucune image HDR à télécharger. */
function creerStudio(): { scene: Scene; liberer: () => void } {
  const scene = new Scene();
  const plan = new PlaneGeometry(1, 1);
  const salle = new Mesh(new BoxGeometry(9, 6, 9), new MeshBasicMaterial({ color: '#141318', side: BackSide }));
  salle.position.y = 0.6;
  scene.add(salle);
  const matieres = [salle.material];
  for (const [x, y, z, l, h, couleur, force] of BOITES) {
    const m = new MeshBasicMaterial({ color: new Color(couleur).multiplyScalar(force) });
    const boite = new Mesh(plan, m);
    boite.position.set(x, y, z);
    boite.scale.set(l, h, 1);
    boite.lookAt(0, 0.25, 0);
    matieres.push(m);
    scene.add(boite);
  }
  return {
    scene,
    liberer: () => {
      plan.dispose();
      salle.geometry.dispose();
      matieres.forEach((m) => m.dispose());
    },
  };
}

function Studio() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  /* eslint-disable react-hooks/immutability */
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl);
    const studio = creerStudio();
    const cible = pmrem.fromScene(studio.scene, 0.02);
    scene.environment = cible.texture;
    scene.environmentIntensity = 0.7;
    studio.liberer();
    pmrem.dispose();
    return () => {
      scene.environment = null;
      cible.dispose();
    };
  }, [gl, scene]);
  /* eslint-enable react-hooks/immutability */
  return null;
}

/** Sol de l'atelier : reçoit les ombres, et s'efface avant les bords de l'image, quel que soit le cadre. */
function Etabli() {
  const materiau = useMemo(() => {
    const m = new MeshStandardMaterial({ color: '#242228', roughness: 0.6, metalness: 0, transparent: true, dithering: true });
    m.defines = { ...m.defines, USE_UV: '' };
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec3 vEcran;\nvoid main() {').replace('#include <project_vertex>', '#include <project_vertex>\nvEcran = gl_Position.xyw;');
      s.fragmentShader = s.fragmentShader.replace('void main() {', 'varying vec3 vEcran;\nvoid main() {').replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 ecran = vEcran.xy / vEcran.z;
        diffuseColor.a *= 1.0 - smoothstep(0.08, 0.3, length((vUv - 0.5) * vec2(1.0, 1.1)));
        diffuseColor.a *= (1.0 - smoothstep(0.45, 0.95, abs(ecran.x))) * smoothstep(-1.0, -0.6, ecran.y);`,
      );
    };
    m.customProgramCacheKey = () => 'etabli';
    return m;
  }, []);
  useEffect(() => () => materiau.dispose(), [materiau]);
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0.05]} receiveShadow material={materiau}>
      <planeGeometry args={[3.4, 3.4]} />
    </mesh>
  );
}

/**
 * Lumière du studio : une principale douce qui passe sous le plateau ouvert, un contre-jour orange,
 * des reflets d'environnement, et la chaleur du plateau pendant le pressage.
 */
export default function Eclairage({ instant, ombre }: { instant: RefInstant; ombre: number }) {
  const chaleur = useRef<PointLight>(null);
  const principale = useRef<DirectionalLight>(null);

  // Une carte d'ombre garde sa taille d'origine : la libérer pour qu'elle soit recréée.
  useEffect(() => {
    const s = principale.current?.shadow;
    s?.map?.dispose();
    if (s) s.map = null;
  }, [ombre]);

  useFrame(() => {
    if (chaleur.current) chaleur.current.intensity = 0.075 * instant.current.mouvement.chaleur;
  });

  return (
    <>
      <Studio />
      <directionalLight
        ref={principale}
        position={[-1.15, 1.9, 2.1]}
        color="#fffcf8"
        intensity={2.35}
        castShadow
        shadow-mapSize={[ombre, ombre]}
        shadow-bias={-0.0006}
        shadow-normalBias={0.004}
        shadow-radius={ombre / 340}
        shadow-camera-left={-0.95}
        shadow-camera-right={0.95}
        shadow-camera-top={0.95}
        shadow-camera-bottom={-0.75}
        shadow-camera-near={1.6}
        shadow-camera-far={4.6}
      />
      {/* Contre-jour rasant : il souligne les bords sans teinter les faces horizontales. */}
      <directionalLight position={[1.5, 0.35, -2.6]} color="#ff8f45" intensity={0.6} />
      {/* Filet froid à l'arrière gauche : il détache la presse et les textiles sombres du fond. */}
      <directionalLight position={[-2.6, 1.5, -1.6]} color="#dfe6ff" intensity={0.9} />
      <pointLight ref={chaleur} position={[0, 0.15, 0.27]} color="#ff8436" intensity={0} distance={0.9} decay={2} />
      <Etabli />
    </>
  );
}
