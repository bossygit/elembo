import { describe, expect, it } from 'vitest';
import type { BufferGeometry, Mesh } from 'three';

import { type Partie, calculerNormales } from '../src/lib/hero/normales';
import { chargerModele } from './aides/modeleHero';

const terminer = <T>(g: Generator<unknown, T>): T => {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
};

/** Bande de papier de 21 × 3 sommets : une forme la soulève, l'autre l'incline. */
function bande(decalageX = 0): Partie {
  const nx = 21;
  const position: number[] = [];
  const leve: number[] = [];
  const incline: number[] = [];
  const index: number[] = [];
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < nx; i++) {
      const x = decalageX + i * 0.05;
      position.push(x, 0, j * 0.05);
      leve.push(0, 0.08 * Math.sin(x * 3), 0);
      incline.push(0, 0.3 * x, 0);
      if (i < nx - 1 && j < 2) {
        const a = j * nx + i;
        index.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
      }
    }
  return { position: Float32Array.from(position), index, formes: [Float32Array.from(leve), Float32Array.from(incline)] };
}

const poids = Float32Array.from([0, 0, 0.25, 0, 0.5, 0, 0.75, 0, 1, 0, 1, 0.25, 1, 0.5, 0.5, 0.75, 0, 1]);

/** Angle en degrés entre la normale reconstituée (base + poids · formes) et la vraie normale. */
const angle = (a: number[], b: number[]) => {
  const n = Math.hypot(...a) * Math.hypot(...b);
  return (Math.acos(Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / n)) * 180) / Math.PI;
};

describe('normales des formes', () => {
  it('donne la normale d’une surface plane', () => {
    const [n] = terminer(calculerNormales([bande()], poids));
    for (let i = 0; i < n.base.length; i += 3) expect(angle([...n.base.subarray(i, i + 3)], [0, 1, 0])).toBeLessThan(0.01);
  });

  it('suit la surface déformée à des poids jamais vus au calcul', () => {
    const p = bande();
    const [n] = terminer(calculerNormales([p], poids));
    const [w0, w1] = [0.6, 0.1];
    for (let i = 0; i < p.position.length; i += 3) {
      const x = p.position[i];
      const pente = w0 * 0.24 * Math.cos(x * 3) + w1 * 0.3;
      const lue = [0, 1, 2].map((k) => n.base[i + k] + w0 * n.formes[0][i + k] + w1 * n.formes[1][i + k]);
      expect(angle(lue, [-pente, 1, 0])).toBeLessThan(2);
    }
  });

  it('ne laisse aucune couture entre deux morceaux qui partagent un bord', () => {
    const [g, d] = [bande(0), bande(1)];
    const [ng, nd] = terminer(calculerNormales([g, d], poids));
    for (let j = 0; j < 3; j++) {
      const a = 3 * (j * 21 + 20);
      const b = 3 * (j * 21);
      for (let k = 0; k < 3; k++) {
        expect(ng.base[a + k]).toBeCloseTo(nd.base[b + k], 5);
        expect(ng.formes[0][a + k]).toBeCloseTo(nd.formes[0][b + k], 5);
      }
    }
  });

  it('garde une arête franche quand deux panneaux sont pliés dos à dos, et lisse quand ils se déplient', () => {
    // Deux panneaux cousus le long de x = 0 ; la forme déplie le second de « dessous » à « à côté ».
    const carre = (z1: number, retourne: boolean): Partie => {
      const position = Float32Array.from([0, 0, 0, 0.1, 0, 0, 0, 0, 0.1, 0.1, 0, 0.1]);
      const forme = new Float32Array(12);
      if (retourne) {
        for (const i of [1, 3]) {
          position[3 * i + 1] = z1;
          forme[3 * i] = -0.2;
          forme[3 * i + 1] = -z1;
        }
      }
      return { position, index: retourne ? [0, 1, 2, 1, 3, 2] : [0, 2, 1, 1, 2, 3], formes: [forme] };
    };
    const [dessus, dessous] = terminer(calculerNormales([carre(0, false), carre(-0.002, true)], Float32Array.from([0, 0.25, 0.5, 0.75, 1])));
    const lire = (n: typeof dessus, w: number) => [0, 1, 2].map((k) => n.base[k] + w * n.formes[0][k]);
    expect(angle(lire(dessus, 0), [0, 1, 0])).toBeLessThan(3); // plié : le dessus regarde en haut jusqu'au bord
    expect(angle(lire(dessous, 0), [0, -1, 0])).toBeLessThan(3);
    expect(angle(lire(dessus, 1), lire(dessous, 1))).toBeLessThan(8); // déplié : pas de couture
  });

  it('rend la main régulièrement pour ne pas figer la page', () => {
    const g = calculerNormales([bande()], poids);
    let etapes = 0;
    while (!g.next().done) etapes++;
    expect(etapes).toBeGreaterThanOrEqual(8);
  });

  it('reste fidèle aux plis du vrai t-shirt, pendant toute l’animation', async () => {
    const gltf = await chargerModele('tshirt');
    const parties: Partie[] = [];
    gltf.scene.traverse((o) => {
      const g = (o as Mesh).geometry as BufferGeometry | undefined;
      if (g) parties.push({ position: g.attributes.position.array as Float32Array, index: g.index!.array, formes: g.morphAttributes.position!.map((a) => a.array as Float32Array) });
    });
    const piste = gltf.animations[0].tracks.find((p) => p.name.endsWith('morphTargetInfluences'))!;
    const nb = parties[0].formes.length;
    const lignes = piste.values.length / nb;
    const normales = terminer(calculerNormales(parties, piste.values as Float32Array));

    const ecarts: number[] = [];
    for (let f = 7; f < lignes; f += 23) {
      const w = piste.values.subarray(f * nb, f * nb + nb);
      // Vraies normales : celles de la surface déformée à cet instant, sans aucune forme.
      const figees = parties.map((p) => {
        const position = p.position.slice();
        p.formes.forEach((d, j) => w[j] && d.forEach((v, i) => (position[i] += w[j] * v)));
        return { position, index: p.index, formes: [] };
      });
      const vraies = terminer(calculerNormales(figees, new Float32Array(0), parties));
      parties.forEach((p, k) => {
        for (let i = 0; i < p.position.length; i += 9) {
          const lue = [0, 1, 2].map((c) => normales[k].formes.reduce((s, d, j) => s + w[j] * d[i + c], normales[k].base[i + c]));
          ecarts.push(angle(lue, [...vraies[k].base.subarray(i, i + 3)]));
        }
      });
    }
    ecarts.sort((x, y) => x - y);
    expect(ecarts[Math.floor(ecarts.length / 2)]).toBeLessThan(4);
    expect(ecarts[Math.floor(ecarts.length * 0.95)]).toBeLessThan(20);
  });
});
