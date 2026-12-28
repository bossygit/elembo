import { describe, expect, it } from 'vitest';

import { Reserve } from '../src/lib/hero/reserve';

/** Visuel factice : retient s'il a été libéré. */
const visuel = (rang: number) => ({ rang, libere: 0, dispose() { this.libere++; } });

/** Chargeur piloté à la main : chaque demande attend qu'on la termine. */
function chargeurPilote() {
  const demandes: { rang: number; arrive: (v: ReturnType<typeof visuel>) => void; manque: (e: Error) => void }[] = [];
  return { demandes, charger: (rang: number) => new Promise<ReturnType<typeof visuel>>((arrive, manque) => demandes.push({ rang, arrive, manque })) };
}

describe('réserve des visuels du Hero', () => {
  it('ne demande un visuel qu’une fois, même si on le réclame pendant qu’il arrive', async () => {
    const { demandes, charger } = chargeurPilote();
    const recus: number[] = [];
    const reserve = new Reserve(charger, (v) => recus.push(v.rang));
    const [a, b] = [reserve.demander(1), reserve.demander(1)];
    expect(demandes).toHaveLength(1);
    const v = visuel(1);
    demandes[0].arrive(v);
    expect(await a).toBe(v);
    expect(await b).toBe(v);
    expect(await reserve.demander(1)).toBe(v);
    expect(demandes).toHaveLength(1);
    expect([...reserve.disponibles]).toEqual([1]);
    expect(reserve.lire(1)).toBe(v);
    expect(recus).toEqual([1]);
  });

  it('redemande un visuel qui a manqué', async () => {
    const { demandes, charger } = chargeurPilote();
    const reserve = new Reserve(charger);
    const premiere = reserve.demander(2);
    demandes[0].manque(new Error('404'));
    await expect(premiere).rejects.toThrow('404');
    expect(reserve.lire(2)).toBeNull();
    const seconde = reserve.demander(2);
    expect(demandes).toHaveLength(2);
    demandes[1].arrive(visuel(2));
    await seconde;
    expect([...reserve.disponibles]).toEqual([2]);
  });

  it('libère tout à la fermeture, y compris ce qui arrive après', async () => {
    const { demandes, charger } = chargeurPilote();
    const reserve = new Reserve(charger);
    const [a, b] = [visuel(0), visuel(1)];
    const premier = reserve.demander(0);
    demandes[0].arrive(a);
    await premier;
    const enRoute = reserve.demander(1);
    reserve.fermer();
    demandes[1].arrive(b);
    expect(await enRoute).toBeNull();
    expect([a.libere, b.libere]).toEqual([1, 1]);
    expect(reserve.disponibles.size).toBe(0);
  });

  it('repart de zéro après une fermeture (montage double de React en développement)', async () => {
    const { demandes, charger } = chargeurPilote();
    const reserve = new Reserve(charger);
    const perdue = reserve.demander(0);
    reserve.fermer();
    const gardee = reserve.demander(0);
    expect(demandes).toHaveLength(2);
    const [vieux, neuf] = [visuel(0), visuel(0)];
    demandes[1].arrive(neuf);
    expect(await gardee).toBe(neuf);
    demandes[0].arrive(vieux);
    expect(await perdue).toBeNull();
    expect([vieux.libere, neuf.libere]).toEqual([1, 0]);
    expect(reserve.lire(0)).toBe(neuf);
  });
});
