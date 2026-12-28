import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { AnimationMixer, Box3, Matrix4, type Mesh, type Object3D, PerspectiveCamera, Vector3 } from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { CADRES, creerPoseCamera, poseCamera } from '../src/lib/hero/cadrage';
import { DEBUT, DUREE_CYCLE, INSTANT_AFFICHE } from '../src/lib/hero/chronologie';
import { CREATIONS, emprise, placement } from '../src/lib/hero/creations';
import { ASSISE } from '../src/lib/hero/film';
import { creerMouvement, mouvement } from '../src/lib/hero/mouvement';
import { COTES, HAUTEUR_TAPIS, RETRAIT_ENVERS, RETRAIT_PLATEAU, creerPosePresse, posePresse } from '../src/lib/hero/presse';
import { chargerModele, lireJson } from './aides/modeleHero';
import { profondeurs } from './aides/profondeurs';

type Json = ReturnType<typeof lireJson>['json'];
const triangles = (j: Json): number =>
  j.meshes.reduce((s: number, m: { primitives: { indices: number }[] }) => s + m.primitives.reduce((t, p) => t + j.accessors[p.indices].count / 3, 0), 0);

describe('budget de la scène', () => {
  it('pèse moins de 2 Mo, modèles et visuels compris', () => {
    const visuels = join(process.cwd(), 'public', 'hero', 'creations');
    const total = lireJson('presse').octets + lireJson('tshirt').octets + readdirSync(visuels).reduce((s, f) => s + statSync(join(visuels, f)).size, 0);
    expect(total).toBeLessThan(2 * 1024 * 1024);
  });

  it('reste sous 60 000 triangles', () => {
    expect(triangles(lireJson('presse').json) + triangles(lireJson('tshirt').json)).toBeLessThan(60_000);
  });
});

describe('presse.glb', () => {
  const { json } = lireJson('presse');
  const noeud = (nom: string) => json.nodes.find((n: { name: string }) => n.name === nom);

  it('livre des pièces séparées, chacune animable', () => {
    for (const nom of ['PRESSE_BATI', 'PRESSE_PLATEAU_BAS', 'PRESSE_PLATEAU_HAUT', 'PRESSE_LEVIER', 'PRESSE_BIELLETTES', 'PRESSE_MOLETTE', 'PRESSE_GAINE', 'PRESSE_AFFICHEUR'])
      expect(noeud(nom), nom).toBeDefined();
  });

  it('place les pivots sur les axes du mécanisme', () => {
    const attendu = (p: readonly number[]) => [0, p[1] / 1000 + HAUTEUR_TAPIS, p[0] / 1000];
    const bielles = posePresse(0, creerPosePresse()).bielles;
    for (const [nom, pivot] of [['PRESSE_LEVIER', attendu(COTES.A)], ['PRESSE_PLATEAU_HAUT', attendu(COTES.B)], ['PRESSE_BIELLETTES', [0, bielles.y, bielles.z]]] as const)
      noeud(nom).translation.forEach((v: number, i: number) => expect(v, nom).toBeCloseTo(pivot[i], 3));
  });

  it('solidarise la molette de pression avec le plateau chauffant', () => {
    expect(noeud('PRESSE_PLATEAU_HAUT').children.map((i: number) => json.nodes[i].name)).toContain('PRESSE_MOLETTE');
  });

  it('ne porte aucune marque tierce', () => {
    expect(JSON.stringify(json)).not.toMatch(/vevor/i);
  });
});

describe('tshirt.glb', () => {
  let gltf: GLTF;
  let racine: Object3D;
  let mesh: Mesh[];
  let mixer: AnimationMixer;
  const m4 = new Matrix4();

  beforeAll(async () => {
    gltf = await chargerModele('tshirt');
    racine = gltf.scene.getObjectByName('ELEMBO_TSHIRT_HERO')!;
    mesh = [];
    racine.traverse((o) => (o as Mesh).isMesh && mesh.push(o as Mesh));
    mixer = new AnimationMixer(gltf.scene);
    mixer.clipAction(gltf.animations[0]).play();
  });

  /** Place l'animation à t et renvoie les sommets déformés, dans le repère de la scène. */
  const sommets = (t: number) => {
    mixer.setTime(t);
    gltf.scene.updateMatrixWorld(true);
    const out: Vector3[] = [];
    for (const o of mesh) {
      const { position } = o.geometry.attributes;
      m4.copy(o.matrixWorld);
      for (let i = 0; i < position.count; i++) out.push(o.getVertexPosition(i, new Vector3()).applyMatrix4(m4));
    }
    return out;
  };

  it('suit la chronologie de la scène', () => {
    expect(gltf.animations).toHaveLength(1);
    expect(gltf.animations[0].duration).toBeCloseTo(DUREE_CYCLE, 3);
  });

  it('garde la zone d’impression avant du configurateur', () => {
    const uv = mesh.flatMap((o) => {
      const a = o.geometry.attributes.uv1;
      return Array.from({ length: a.count }, (_, i) => [a.getX(i), a.getY(i)]).filter(([u]) => u >= 0);
    });
    expect(uv.length).toBeGreaterThan(1500);
    for (const c of CREATIONS) {
      const p = placement(c);
      const dedans = uv.filter(([u, v]) => u > p.x && u < p.x + p.l && v > p.y && v < p.y + p.h);
      expect(dedans.length, c.id).toBeGreaterThan(40);
    }
  });

  it('pose le visuel là où le film arrive', () => {
    const p = placement(CREATIONS[1]); // le plus grand des quatre
    const e = emprise(CREATIONS[1]);
    const monde = sommets(5);
    let i = 0;
    for (const o of mesh) {
      const uv = o.geometry.attributes.uv1;
      for (let k = 0; k < uv.count; k++, i++) {
        const [u, v] = [(uv.getX(k) - p.x) / p.l, (uv.getY(k) - p.y) / p.h];
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        expect(monde[i].x).toBeCloseTo((u - 0.5) * e.largeur, 2);
        expect(monde[i].z).toBeCloseTo(e.haut + v * (e.bas - e.haut), 2);
        // Le film repose sur les points hauts du tissu et ne flotte pas de plus de 3 mm ailleurs.
        expect(monde[i].y - HAUTEUR_TAPIS).toBeLessThan(ASSISE + 0.0002);
        expect(monde[i].y - HAUTEUR_TAPIS).toBeGreaterThan(ASSISE - 0.003);
      }
    }
  });

  it('reste immobile du film à la révélation', () => {
    const [a, b] = [sommets(DEBUT.positionnement + 1.05), sommets(DEBUT.presentation - 0.05)];
    expect(Math.max(...a.map((v, i) => v.distanceTo(b[i])))).toBeLessThan(0.0005);
  });

  it('cache le plateau inférieur : ses arêtes ne percent pas le tissu', async () => {
    const plateau = (await chargerModele('presse')).scene.getObjectByName('PRESSE_PLATEAU_BAS')!;
    plateau.updateWorldMatrix(true, true);
    const boite = new Box3().setFromObject(plateau);
    boite.max.z = -boite.min.z; // sans la poignée de façade
    const [pose, m, versOeil] = [creerPoseCamera(), creerMouvement(), new Vector3()];
    let pire = 0;
    for (let t = 1.6; t < DEBUT.presentation + 0.4; t += 0.4) {
      const oeil = new Vector3(...poseCamera(CADRES.large, mouvement(t, m), pose).position);
      const monde = sommets(t);
      let debut = 0;
      for (const { geometry: g } of mesh) {
        const index = g.index!.array;
        for (let i = 0; i < index.length; i += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => monde[debut + index[i + k]]);
          for (const p of [a, a.clone().lerp(b, 0.5), b.clone().lerp(c, 0.5), c.clone().lerp(a, 0.5)]) {
            if (!boite.containsPoint(p)) continue;
            // Épaisseur de plateau entre ce point du tissu et la caméra.
            versOeil.subVectors(oeil, p).normalize();
            const sortie = (axe: 'x' | 'y' | 'z') => ((versOeil[axe] > 0 ? boite.max : boite.min)[axe] - p[axe]) / versOeil[axe];
            pire = Math.max(pire, Math.min(sortie('x'), sortie('y'), sortie('z')));
          }
        }
        debut += g.attributes.position.count;
      }
    }
    expect(pire).toBeLessThan(RETRAIT_PLATEAU - RETRAIT_ENVERS);
  });

  it.each(['large', 'compact'] as const)('ne laisse pas l’épaisseur du dessous percer celle du dessus (%s)', (cadre) => {
    const [pose, m, c] = [creerPoseCamera(), creerMouvement(), CADRES[cadre]];
    const camera = new PerspectiveCamera(c.champ, c.proportions, 0.5, 9);
    const triangles: number[] = [];
    let debut = 0;
    for (const { geometry: g } of mesh) {
      for (const i of g.index!.array) triangles.push(debut + i);
      debut += g.attributes.position.count;
    }
    const percees: number[] = [];
    for (let t = 1.8; t < DEBUT.presentation; t += 0.3) {
      const { position, cible } = poseCamera(c, mouvement(t, m), pose);
      camera.position.set(...position);
      camera.lookAt(...cible);
      camera.updateMatrixWorld();
      const { face, dos } = profondeurs(sommets(t), triangles, camera, 1000, 750);
      // Envers visible alors que l'endroit est juste derrière, à moins de 2 cm : une percée.
      dos.forEach((z, i) => face[i] - z > 0 && face[i] - z < 0.02 && percees.push(face[i] - z));
    }
    expect(percees.filter((e) => e > RETRAIT_ENVERS)).toHaveLength(0);
  });

  it('entre et sort hors du cadre : le changement de création ne se voit pas', () => {
    const centre = (t: number) => sommets(t).reduce((s, v) => s.add(v), new Vector3()).divideScalar(mesh.reduce((s, o) => s + o.geometry.attributes.position.count, 0));
    expect(centre(0).x).toBeLessThan(-1.3);
    expect(centre(DUREE_CYCLE - 0.001).x).toBeGreaterThan(1.3);
  });

  it('s’élève et se tourne vers la caméra pour la présentation', () => {
    mixer.setTime(INSTANT_AFFICHE);
    gltf.scene.updateMatrixWorld(true);
    const face = new Vector3(0, 0, 1).transformDirection(racine.matrixWorld);
    expect(racine.position.y).toBeGreaterThan(HAUTEUR_TAPIS + 0.25);
    expect((Math.atan2(face.x, face.z) * 180) / Math.PI).toBeGreaterThan(20); // caméra à 35° sur la droite
  });
});
