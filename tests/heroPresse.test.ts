import { describe, expect, it } from 'vitest';

import { COTES, OUVERTURE_MAX, creerPosePresse, embiellage, hauteurPlateau, ouvertureDuLevier, posePresse } from '../src/lib/hero/presse';

type P = readonly [number, number];
const distance = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ouvertures = Array.from({ length: 75 }, (_, i) => i / 2);

describe('mécanisme de la presse à coquille', () => {
  it('garde la longueur de chaque bielle à toutes les ouvertures', () => {
    for (const o of ouvertures) {
      const { D, E } = embiellage(o);
      expect(distance(COTES.A, D)).toBeCloseTo(COTES.AD, 6);
      expect(distance(D, E)).toBeCloseTo(COTES.DE, 6);
      expect(distance(COTES.B, E)).toBeCloseTo(COTES.BE, 6);
    }
  });

  it('se ferme juste avant le point mort : genouillère tendue à moins de 0,5 mm près', () => {
    const allongement = distance(COTES.A, embiellage(0).E);
    expect(COTES.AD + COTES.DE - allongement).toBeGreaterThan(0);
    expect(COTES.AD + COTES.DE - allongement).toBeLessThan(0.5); // mm
  });

  it('retrouve la poignée de la photo du fabricant à 35°', () => {
    const { H } = embiellage(35);
    expect(H[0]).toBeCloseTo(-156.9, 0);
    expect(H[1]).toBeCloseTo(626.5, 0);
  });

  it('déduit l’ouverture du plateau de l’angle du levier', () => {
    for (const o of ouvertures) expect(ouvertureDuLevier(embiellage(o).levier)).toBeCloseTo(o, 4);
  });

  it('ouvre toujours plus quand le levier monte', () => {
    const bas = embiellage(0).levier;
    const haut = embiellage(OUVERTURE_MAX).levier;
    let avant = -1;
    for (let i = 0; i <= 200; i++) {
      const o = ouvertureDuLevier(bas + ((haut - bas) * i) / 200);
      expect(o).toBeGreaterThan(avant);
      avant = o;
    }
    expect(avant).toBeCloseTo(OUVERTURE_MAX, 4);
  });

  it('borne un levier hors course au lieu de casser le mécanisme', () => {
    expect(ouvertureDuLevier(-90)).toBe(0);
    expect(ouvertureDuLevier(200)).toBeCloseTo(OUVERTURE_MAX, 6);
  });

  it('laisse chaque pièce à sa place modélisée quand la presse est fermée', () => {
    const p = posePresse(0, creerPosePresse());
    expect(p.plateau).toBeCloseTo(0, 10);
    expect(p.levier).toBeCloseTo(0, 10);
    expect(p.bielles.rotation).toBeCloseTo(0, 10);
    expect(p.gaine).toBe(0);
  });

  it('fait pivoter le plateau sur sa charnière, vers le haut et l’arrière', () => {
    const p = posePresse(OUVERTURE_MAX, creerPosePresse());
    expect(p.plateau).toBeCloseTo((-OUVERTURE_MAX * Math.PI) / 180, 10);
    expect(p.levier).toBeLessThan(p.plateau); // le levier tourne plus que le plateau
    expect(p.gaine).toBe(1);
  });

  it('donne la face chauffante au-dessus du tapis : nulle fermée, croissante vers l’avant ouverte', () => {
    expect(hauteurPlateau(0, 0)).toBeCloseTo(0, 6);
    expect(hauteurPlateau(0, 0.19)).toBeCloseTo(0, 6);
    expect(hauteurPlateau(OUVERTURE_MAX, 0)).toBeCloseTo(0.195, 2);
    expect(hauteurPlateau(OUVERTURE_MAX, 0.15)).toBeGreaterThan(hauteurPlateau(OUVERTURE_MAX, 0));
  });

  it('réutilise l’objet de sortie : aucune allocation par image', () => {
    const p = creerPosePresse();
    expect(posePresse(12, p)).toBe(p);
  });
});
