// Chargement des modèles et des visuels de la scène, et leur libération.

import { type AnimationClip, BufferAttribute, type Group, type IUniform, type Material, type Mesh, type MeshStandardMaterial, type Object3D, SRGBColorSpace, Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

import type { Creation } from '@/lib/hero/creations';
import { type Partie, calculerNormales } from '@/lib/hero/normales';
import { asset } from '@/lib/site/asset';

import { type UniformesTextile, creerUniformesTextile, preparerPresse, preparerTextile } from './materiaux';

export type ModelePresse = { racine: Group; haut: Mesh; levier: Object3D; bielles: Object3D; gaine: Mesh; ecran: Mesh; uChaleur: IUniform<number> };
export type ModeleTShirt = { racine: Group; clip: AnimationClip; matieres: MeshStandardMaterial[]; uniformes: UniformesTextile };
export type Modeles = { presse: ModelePresse; tshirt: ModeleTShirt; liberer: () => void };

const estMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true;

function maillages(racine: Object3D): Mesh[] {
  const liste: Mesh[] = [];
  racine.traverse((o) => estMesh(o) && liste.push(o));
  return liste;
}

/** Rend la main au navigateur entre deux tranches de calcul. */
export const respirer = () => new Promise<void>((r) => setTimeout(r));
const TRANCHE = 6; // ms

function liberer(racine: Object3D) {
  for (const o of maillages(racine)) {
    o.geometry.dispose();
    for (const m of ([] as Material[]).concat(o.material)) {
      for (const v of Object.values(m)) if (v instanceof Texture) v.dispose();
      m.dispose();
    }
  }
}

function assemblerPresse(racine: Group): ModelePresse {
  const noeud = (nom: string) => {
    const n = racine.getObjectByName(nom);
    if (!n) throw new Error(`Pièce absente de presse.glb : ${nom}`);
    return n;
  };
  const uChaleur = { value: 0 };
  const haut = noeud('PRESSE_PLATEAU_HAUT') as Mesh;
  const ecran = noeud('PRESSE_AFFICHEUR') as Mesh;
  const peinture = haut.material as MeshStandardMaterial;
  // Machine noire sur fond graphite : un peu plus de reflets pour détacher ses volumes.
  peinture.envMapIntensity = 1.7;
  peinture.color.setScalar(1.6);
  const bas = noeud('PRESSE_PLATEAU_BAS') as Mesh;
  const varier = (piece: Mesh, options: Parameters<typeof preparerPresse>[1]) => preparerPresse((piece.material = peinture.clone()), options);
  varier(haut, { chauffant: { uChaleur } });
  varier(bas, { retrait: true });
  preparerPresse(peinture);
  for (const o of maillages(racine)) {
    o.castShadow = o !== ecran;
    o.receiveShadow = true;
  }
  return { racine, haut, levier: noeud('PRESSE_LEVIER'), bielles: noeud('PRESSE_BIELLETTES'), gaine: noeud('PRESSE_GAINE') as Mesh, ecran, uChaleur };
}

function assemblerTShirt(racine: Group, clip: AnimationClip): ModeleTShirt {
  const uniformes = creerUniformesTextile();
  const matieres = new Set<MeshStandardMaterial>();
  for (const o of maillages(racine)) {
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false; // les formes sortent largement du volume au repos
    matieres.add(o.material as MeshStandardMaterial);
  }
  for (const m of matieres) {
    preparerTextile(m, uniformes);
    for (const carte of [m.map, m.normalMap]) if (carte) carte.anisotropy = 4;
  }
  return { racine, clip, matieres: [...matieres], uniformes };
}

/** Le GLB ne contient pas les normales des formes : on les calcule ici, par petites tranches. */
async function completerNormales(tshirt: Group, clip: AnimationClip, signal: AbortSignal) {
  const pieces = maillages(tshirt);
  const parties: Partie[] = pieces.map(({ geometry: g }) => ({
    position: g.attributes.position.array as Float32Array,
    index: g.index!.array,
    formes: g.morphAttributes.position!.map((a) => a.array as Float32Array),
  }));
  const poids = clip.tracks.find((p) => p.name.endsWith('morphTargetInfluences'))!.values as Float32Array;
  const calcul = calculerNormales(parties, poids);
  let debut = performance.now();
  for (;;) {
    const etape = calcul.next();
    if (etape.done) {
      etape.value.forEach(({ base, formes }, i) => {
        const g = pieces[i].geometry;
        g.setAttribute('normal', new BufferAttribute(base, 3));
        g.morphAttributes.normal = formes.map((f) => new BufferAttribute(f, 3));
      });
      return;
    }
    if (performance.now() - debut < TRANCHE) continue;
    await respirer();
    signal.throwIfAborted();
    debut = performance.now();
  }
}

export async function chargerModeles(signal: AbortSignal): Promise<Modeles> {
  const chargeur = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const charger = async (nom: string) => {
    const r = await fetch(asset(`/models/elembo-hero/${nom}.glb`), { signal, priority: 'low' });
    if (!r.ok) throw new Error(`${nom}.glb : réponse ${r.status}`);
    return chargeur.parseAsync(await r.arrayBuffer(), '');
  };
  const [presse, tshirt] = await Promise.all([charger('presse'), charger('tshirt')]);
  const tout = () => [presse.scene, tshirt.scene].forEach(liberer);
  try {
    signal.throwIfAborted();
    const clip = tshirt.animations[0];
    await completerNormales(tshirt.scene, clip, signal);
    return { presse: assemblerPresse(presse.scene), tshirt: assemblerTShirt(tshirt.scene, clip), liberer: tout };
  } catch (e) {
    tout();
    throw e;
  }
}

/**
 * Visuel d'une création, prêt à être mélangé au tissu (alpha prémultiplié, v vers le bas). Il est
 * décodé hors du fil principal : depuis une balise image, il le serait au moment de l'envoi au
 * processeur graphique, en pleine animation.
 */
export async function chargerVisuel(c: Creation, anisotropie: number): Promise<Texture> {
  const r = await fetch(asset(c.image), { priority: 'low' });
  if (!r.ok) throw new Error(`${c.image} : réponse ${r.status}`);
  const image = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' });
  const t = new Texture(image);
  t.colorSpace = SRGBColorSpace;
  t.flipY = false;
  t.premultiplyAlpha = true;
  t.anisotropy = anisotropie;
  t.needsUpdate = true;
  t.onUpdate = () => image.close(); // la carte graphique en a sa copie
  return t;
}
