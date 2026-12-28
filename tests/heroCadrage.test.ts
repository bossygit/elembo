import { beforeAll, describe, expect, it } from 'vitest';
import { AnimationMixer, type Mesh, type Object3D, PerspectiveCamera, Vector3 } from 'three';

import { CADRES, FONDU, type NomCadre, champVertical, creerPoseCamera, poseCamera } from '../src/lib/hero/cadrage';
import { INSTANT_AFFICHE } from '../src/lib/hero/chronologie';
import { creerMouvement, mouvement } from '../src/lib/hero/mouvement';
import { creerPosePresse, posePresse } from '../src/lib/hero/presse';
import { chargerModele } from './aides/modeleHero';

type Boite = { gauche: number; droite: number; bas: number; haut: number };
const RAD = Math.PI / 180;

describe('cadrage de la scène', () => {
  let presse: Object3D;
  let tshirt: Object3D;
  let mixer: AnimationMixer;

  beforeAll(async () => {
    const [p, t] = await Promise.all([chargerModele('presse'), chargerModele('tshirt')]);
    presse = p.scene;
    tshirt = t.scene;
    mixer = new AnimationMixer(tshirt);
    mixer.clipAction(t.animations[0]).play();
  });

  /** Emprise à l'écran (−1..1) de vrais sommets, à l'instant t, dans le cadre de référence. */
  const emprise = (objet: Object3D, nom: NomCadre, t: number, garder: (v: Vector3) => boolean = () => true): Boite => {
    const m = mouvement(t, creerMouvement());
    const pose = posePresse(m.ouverture, creerPosePresse());
    presse.getObjectByName('PRESSE_PLATEAU_HAUT')!.rotation.x = pose.plateau;
    presse.getObjectByName('PRESSE_LEVIER')!.rotation.x = pose.levier;
    mixer.setTime(t);
    objet.updateMatrixWorld(true);
    const c = CADRES[nom];
    const { position, cible } = poseCamera(c, m, creerPoseCamera());
    const camera = new PerspectiveCamera(c.champ, c.proportions, 0.1, 20);
    camera.position.set(...position);
    camera.lookAt(...cible);
    camera.updateMatrixWorld();
    const b: Boite = { gauche: 9, droite: -9, bas: 9, haut: -9 };
    const v = new Vector3();
    objet.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      for (let i = 0; i < mesh.geometry.attributes.position.count; i += 3) {
        mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).project(camera);
        if (!garder(v)) continue;
        b.gauche = Math.min(b.gauche, v.x);
        b.droite = Math.max(b.droite, v.x);
        b.bas = Math.min(b.bas, v.y);
        b.haut = Math.max(b.haut, v.y);
      }
    });
    return b;
  };
  const dedans = (b: Boite, marge: number, message: string) => {
    for (const v of [-b.gauche, b.droite, -b.bas, b.haut]) expect(v, `${message} ${JSON.stringify(b)}`).toBeLessThan(1 - marge);
  };

  it.each(['large', 'compact'] as const)('garde toute la presse visible, ouverte ou fermée (%s)', (nom) => {
    for (const t of [2.4, 3.6, 4.7, 6, 7.5, 8.1, 9.4]) dedans(emprise(presse, nom, t), 0.02, `presse à ${t} s`);
  });

  it.each(['large', 'compact'] as const)('garde tout le t-shirt visible, posé puis présenté (%s)', (nom) => {
    for (const t of [2.6, 4, 6, 8.5, INSTANT_AFFICHE, 12.5]) dedans(emprise(tshirt, nom, t), 0.02, `t-shirt à ${t} s`);
  });

  it.each(['large', 'compact'] as const)('suit le t-shirt quand il quitte le plateau : ni lui ni la presse ne sont coupés (%s)', (nom) => {
    for (let t = 9.7; t < INSTANT_AFFICHE; t += 0.1) {
      dedans(emprise(tshirt, nom, t), 0.01, `t-shirt à ${t.toFixed(1)} s`);
      dedans(emprise(presse, nom, t), 0.02, `presse à ${t.toFixed(1)} s`);
    }
  });

  it('laisse au fondu du bord gauche une bande vide, à côté du texte (large)', () => {
    for (const t of [2.6, 4, 6, 8.5, INSTANT_AFFICHE, 12.5]) {
      const b = emprise(tshirt, 'large', t);
      expect((b.gauche + 1) / 2, `t-shirt à ${t} s`).toBeGreaterThan(FONDU.gauche);
      expect((1 - b.droite) / 2, `t-shirt à ${t} s`).toBeGreaterThan(0);
    }
    for (const t of [2.4, 6, INSTANT_AFFICHE]) expect((1 - emprise(presse, 'large', t).droite) / 2, `presse à ${t} s`).toBeGreaterThan(FONDU.droite);
  });

  it('ne pose jamais le t-shirt derrière la légende, en bas du cadre (large)', () => {
    // Légende de globals.css : à 12 % du bord gauche, 24 px du bas, 44 px de haut, 470 px de large ;
    // au plus juste sur un écran de 1024 px, où le cadre mesure 635 × 640 px.
    const haut = -1 + (2 * (24 + 44)) / 640;
    const surLegende = (v: Vector3) => v.x > -1 + 2 * 0.12 && v.x < -1 + 2 * (0.12 + 470 / 635);
    for (const t of [1.4, 1.8, 2.6, 3.6, 4.6, 5.4, 6, 7.5, 8.5, 9.5, 11, INSTANT_AFFICHE, 12.5, 13.2]) {
      expect(emprise(tshirt, 'large', t, surLegende).bas, `t-shirt à ${t} s`).toBeGreaterThan(haut);
    }
  });

  it.each(['large', 'compact'] as const)('donne au t-shirt présenté la place principale (%s)', (nom) => {
    const b = emprise(tshirt, nom, INSTANT_AFFICHE);
    expect((b.haut - b.bas) / 2).toBeGreaterThan(0.62); // part de la hauteur du cadre
  });

  it.each(['large', 'compact'] as const)('fait entrer et sortir le t-shirt hors du cadre (%s)', (nom) => {
    expect(emprise(tshirt, nom, 0).droite).toBeLessThan(-1);
    expect(emprise(tshirt, nom, 13.99).gauche).toBeGreaterThan(1);
  });

  it('coïncide avec l’affiche affichée en object-fit: cover, quel que soit le cadre', () => {
    // Part de la hauteur d'une image visible avec `object-fit: cover`, d'après la spécification CSS.
    const partVisible = (cadre: { l: number; h: number }, image: { l: number; h: number }) => cadre.h / (Math.max(cadre.l / image.l, cadre.h / image.h) * image.h);
    const affiche = { l: 1600, h: 1200 };
    for (const cadre of [{ l: 900, h: 700 }, { l: 1100, h: 640 }, { l: 1400, h: 500 }, { l: 600, h: 800 }]) {
      const fov = champVertical(cadre.l / cadre.h, affiche.l / affiche.h, 26);
      expect(Math.tan((fov / 2) * RAD) / Math.tan(13 * RAD)).toBeCloseTo(partVisible(cadre, affiche), 6);
    }
  });
});
