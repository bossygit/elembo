// Compresse un GLB pour le web : géométrie réordonnée, quantifiée et encodée (meshopt), images en
// WebP. Le résultat se lit avec GLTFLoader et le décodeur livré avec three : aucune dépendance de
// plus dans le site.
//
//   node scripts/glb-compresser.mjs source.glb sortie.glb [--images=1024:80,256:85] [--sans-normales-de-forme]
//
// --images : une entrée par image du GLB, « côté maximal:qualité ».
// --sans-normales-de-forme : n'embarque que les positions des cibles de morphing ; leurs normales,
//   plus lourdes que les positions, sont recalculées au chargement (src/lib/hero/normales.ts).
// `meshoptimizer` et `sharp` sont déjà installés par drei et par Next ; ce script ne sert qu'à
// préparer les fichiers de public/models.

import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptEncoder as E } from 'meshoptimizer';
import sharp from 'sharp';

const EXT = 'EXT_meshopt_compression';
const COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const MAXI = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

/** Précision visée (m pour les positions, sans unité pour les normales). */
const TOLERANCE = { base: 0.00006, forme: 0.00024, normale: 0.012 };

function lire(chemin) {
  const b = readFileSync(chemin);
  const l = b.readUInt32LE(12);
  return { json: JSON.parse(b.subarray(20, 20 + l).toString()), bin: b.subarray(28 + l, 28 + l + b.readUInt32LE(20 + l)) };
}

/** Accesseur → nombres (entiers normalisés ramenés à 0..1), sommets creux compris. */
function valeurs({ json, bin }, i) {
  const a = json.accessors[i];
  const n = COMPS[a.type];
  const lisBloc = (vue, decalage, type, nb, comps, norm) => {
    const v = json.bufferViews[vue];
    const T = TYPES[type];
    const pas = v.byteStride ?? comps * T.BYTES_PER_ELEMENT;
    const out = new (type === 5126 || norm ? Float32Array : Uint32Array)(nb * comps);
    const dv = new DataView(bin.buffer, bin.byteOffset + (v.byteOffset ?? 0) + decalage);
    const lis = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[type];
    for (let k = 0; k < nb; k++)
      for (let c = 0; c < comps; c++) {
        const x = dv[lis](k * pas + c * T.BYTES_PER_ELEMENT, true);
        out[k * comps + c] = norm ? Math.max(x / MAXI[type], -1) : x;
      }
    return out;
  };
  const out = a.bufferView === undefined ? new Float32Array(a.count * n) : lisBloc(a.bufferView, a.byteOffset ?? 0, a.componentType, a.count, n, a.normalized);
  if (a.sparse) {
    const { count, indices, values } = a.sparse;
    const ix = lisBloc(indices.bufferView, indices.byteOffset ?? 0, indices.componentType, count, 1, false);
    const vx = lisBloc(values.bufferView, values.byteOffset ?? 0, a.componentType, count, n, a.normalized);
    for (let k = 0; k < count; k++) out.set(vx.subarray(k * n, k * n + n), ix[k] * n);
  }
  return { n, nb: a.count, x: out };
}

const octets = (t) => new Uint8Array(t.buffer, t.byteOffset, t.byteLength);

export async function compresser(entree, sortie, images = [], sansNormales = false) {
  await E.ready;
  const g = lire(entree);
  const j = g.json;
  const morceaux = [];
  let taille = 0;
  let secours = 0;
  const vues = [];
  const acces = [];
  const range = (u8) => {
    const p = taille;
    morceaux.push(Buffer.from(u8));
    taille += u8.length;
    const reste = -taille & 3;
    if (reste) morceaux.push(Buffer.alloc(reste));
    taille += reste;
    return p;
  };
  const vueEncodee = (brut, nb, pas, mode, filtre, cible) => {
    const c = E.encodeGltfBuffer(brut, nb, pas, mode);
    const v = { buffer: 1, byteOffset: secours, byteLength: nb * pas, extensions: { [EXT]: { buffer: 0, byteOffset: range(c), byteLength: c.length, byteStride: pas, count: nb, mode, ...(filtre && { filter: filtre }) } } };
    if (mode === 'ATTRIBUTES' && cible) v.byteStride = pas;
    if (cible) v.target = cible;
    secours += (nb * pas + 3) & ~3;
    return vues.push(v) - 1;
  };
  const vueBrute = (u8) => vues.push({ buffer: 0, byteOffset: range(u8), byteLength: u8.length }) - 1;

  /** Réels à exposant partagé : on garde juste assez de bits pour la tolérance. */
  const reels = (x, n, nb, tol, cible) => {
    let m = 0;
    for (const v of x) m = Math.max(m, Math.abs(v));
    const bits = Math.min(20, Math.max(3, Math.ceil(Math.log2(m / tol || 1)) + 2));
    return vueEncodee(E.encodeFilterExp(x, nb, n * 4, bits, 'SharedComponent'), nb, n * 4, 'ATTRIBUTES', 'EXPONENTIAL', cible);
  };
  const attribut = (nom, { n, nb, x }, forme) => {
    const a = { count: nb, type: Object.keys(COMPS)[n - 1] };
    if (nom === 'POSITION' || forme) {
      const tol = nom === 'NORMAL' ? TOLERANCE.normale : forme ? TOLERANCE.forme : TOLERANCE.base;
      Object.assign(a, { componentType: 5126, bufferView: reels(x, n, nb, tol, 34962) });
      if (nom === 'POSITION') {
        a.min = Array(n).fill(Infinity);
        a.max = Array(n).fill(-Infinity);
        x.forEach((v, k) => {
          a.min[k % n] = Math.min(a.min[k % n], v);
          a.max[k % n] = Math.max(a.max[k % n], v);
        });
      }
    } else if (nom === 'NORMAL') {
      const q = new Float32Array(nb * 4);
      for (let k = 0; k < nb; k++) q.set(x.subarray(3 * k, 3 * k + 3), 4 * k);
      Object.assign(a, { componentType: 5120, normalized: true, bufferView: vueEncodee(E.encodeFilterOct(q, nb, 4, 8), nb, 4, 'ATTRIBUTES', 'OCTAHEDRAL', 34962) });
    } else {
      // UV, couleurs, attributs maison : entiers 16 bits normalisés
      const signe = x.some((v) => v < 0);
      if (x.some((v) => Math.abs(v) > 1.0001)) throw new Error(`${nom} sort de [-1, 1]`);
      const T = signe ? Int16Array : Uint16Array;
      const q = new T(nb * n + (n === 3 ? nb : 0));
      const m = n === 3 ? 4 : n;
      const max = signe ? 32767 : 65535;
      for (let k = 0; k < nb; k++) for (let c = 0; c < n; c++) q[k * m + c] = Math.round(Math.max(-1, Math.min(1, x[k * n + c])) * max);
      Object.assign(a, { componentType: signe ? 5122 : 5123, normalized: true, bufferView: vueEncodee(octets(q), nb, m * 2, 'ATTRIBUTES', null, 34962) });
    }
    return acces.push(a) - 1;
  };

  let tri = 0;
  let som = 0;
  for (const mesh of j.meshes)
    for (const p of mesh.primitives) {
      const idx = Uint32Array.from(valeurs(g, p.indices).x);
      const [carte, nb] = E.reorderMesh(idx, true, true); // idx est réindexé sur place
      const reordonne = (i) => {
        const v = valeurs(g, i);
        const x = new Float32Array(nb * v.n);
        for (let k = 0; k < v.nb; k++) if (carte[k] !== 0xffffffff) for (let c = 0; c < v.n; c++) x[carte[k] * v.n + c] = v.x[k * v.n + c];
        return { n: v.n, nb, x };
      };
      for (const [nom, i] of Object.entries(p.attributes)) p.attributes[nom] = attribut(nom, reordonne(i), false);
      if (sansNormales) for (const c of p.targets ?? []) delete c.NORMAL;
      for (const c of p.targets ?? []) for (const [nom, i] of Object.entries(c)) c[nom] = attribut(nom, reordonne(i), true);
      const court = nb < 65536;
      const ib = court ? Uint16Array.from(idx) : idx;
      p.indices = acces.push({ count: idx.length, type: 'SCALAR', componentType: court ? 5123 : 5125, bufferView: vueEncodee(octets(ib), idx.length, court ? 2 : 4, 'TRIANGLES', null, 34963) }) - 1;
      tri += idx.length / 3;
      som += nb;
    }
  for (const an of j.animations ?? [])
    for (const c of an.channels) {
      const s = an.samplers[c.sampler];
      if (typeof s.input === 'number') {
        const t = valeurs(g, s.input);
        an.temps ??= acces.push({ count: t.nb, type: 'SCALAR', componentType: 5126, min: [t.x[0]], max: [t.x[t.nb - 1]], bufferView: vueBrute(octets(t.x)) }) - 1;
        const o = valeurs(g, s.output);
        const a = { count: o.nb, type: Object.keys(COMPS)[o.n - 1], componentType: 5126 };
        a.bufferView = c.target.path === 'weights' ? reels(o.x, o.nb / t.nb, t.nb, 0.0004) : vueBrute(octets(o.x));
        Object.assign(s, { input: an.temps, output: acces.push(a) - 1 });
      }
    }
  for (const an of j.animations ?? []) delete an.temps;

  const utiles = new Set(j.extensionsUsed ?? []);
  for (const [k, im] of (j.images ?? []).entries()) {
    const [cote, qualite] = (images[k] ?? '1024:80').split(':').map(Number);
    const v = j.bufferViews[im.bufferView];
    const src = g.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const w = await sharp(src).resize(cote, cote, { fit: 'inside', withoutEnlargement: true }).removeAlpha().webp({ quality: qualite, smartSubsample: true, effort: 6 }).toBuffer();
    Object.assign(im, { bufferView: vueBrute(w), mimeType: 'image/webp' });
    console.log(`  image ${im.name ?? k} : ${Math.round(w.length / 1024)} Ko`);
  }
  for (const t of j.textures ?? []) {
    const s = t.source ?? t.extensions?.EXT_texture_webp?.source;
    delete t.source;
    t.extensions = { EXT_texture_webp: { source: s } };
    utiles.add('EXT_texture_webp');
  }

  utiles.add(EXT);
  utiles.add('KHR_mesh_quantization');
  Object.assign(j, { accessors: acces, bufferViews: vues, buffers: [{ byteLength: taille }, { byteLength: secours, extensions: { [EXT]: { fallback: true } } }], extensionsUsed: [...utiles], extensionsRequired: [...utiles].filter((e) => e !== 'KHR_texture_transform') });
  let t = Buffer.from(JSON.stringify(j));
  t = Buffer.concat([t, Buffer.alloc(-t.length & 3, 0x20)]);
  const tete = Buffer.alloc(20);
  [0x46546c67, 2, 28 + t.length + taille, t.length, 0x4e4f534a].forEach((v, k) => tete.writeUInt32LE(v, k * 4));
  const tb = Buffer.alloc(8);
  tb.writeUInt32LE(taille, 0);
  tb.writeUInt32LE(0x004e4942, 4);
  const total = Buffer.concat([tete, t, tb, ...morceaux]);
  writeFileSync(sortie, total);
  console.log(`${sortie} : ${Math.round(total.length / 1024)} Ko (source ${Math.round(readFileSync(entree).length / 1024)} Ko), ${som} sommets, ${tri} triangles`);
}

if (process.argv[1]?.endsWith('glb-compresser.mjs')) {
  const [entree, sortie, ...opts] = process.argv.slice(2);
  await compresser(entree, sortie, opts.find((o) => o.startsWith('--images='))?.slice(9).split(','), opts.includes('--sans-normales-de-forme'));
}
