import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const cheminModele = (nom: string) => join(process.cwd(), 'public', 'models', 'elembo-hero', `${nom}.glb`);

/** En-tête JSON du fichier, tel que livré. */
export function lireJson(nom: string) {
  const b = readFileSync(cheminModele(nom));
  return { octets: b.length, json: JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12))) };
}

/**
 * Charge un modèle du Hero avec le vrai chargeur de three. Les images sont retirées : Node n'a pas
 * de décodeur d'images, et ces tests portent sur la géométrie et l'animation.
 */
export async function chargerModele(nom: string): Promise<GLTF> {
  const b = readFileSync(cheminModele(nom));
  const l = b.readUInt32LE(12);
  const j = JSON.parse(b.toString('utf8', 20, 20 + l));
  j.materials = j.materials.map((m: { name: string }) => ({ name: m.name }));
  for (const cle of ['textures', 'images', 'samplers']) delete j[cle];
  const garde = (e: string) => e !== 'EXT_texture_webp' && e !== 'KHR_texture_transform';
  j.extensionsUsed = j.extensionsUsed.filter(garde);
  j.extensionsRequired = j.extensionsRequired.filter(garde);
  let texte = Buffer.from(JSON.stringify(j));
  texte = Buffer.concat([texte, Buffer.alloc(-texte.length & 3, 0x20)]);
  const reste = b.subarray(20 + l);
  const tete = Buffer.alloc(20);
  [0x46546c67, 2, 20 + texte.length + reste.length, texte.length, 0x4e4f534a].forEach((v, i) => tete.writeUInt32LE(v, 4 * i));
  const tout = Buffer.concat([tete, texte, reste]);
  await MeshoptDecoder.ready;
  const chargeur = new GLTFLoader();
  chargeur.setMeshoptDecoder(MeshoptDecoder);
  return chargeur.parseAsync(tout.buffer.slice(tout.byteOffset, tout.byteOffset + tout.length) as ArrayBuffer, '');
}
