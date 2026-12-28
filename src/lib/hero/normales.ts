// Normales des cibles de morphing du t-shirt, calculées au chargement.
//
// Le GLB ne contient que les positions des formes : leurs normales pèseraient plus lourd qu'elles.
// Une normale ne dépend pas linéairement des poids ; on cherche donc, pour chaque sommet, les écarts
// de normale qui collent le mieux (moindres carrés) aux vraies normales d'une série d'images de
// l'animation. Le calcul rend la main à chaque image pour ne jamais figer la page.

export type Partie = { position: Float32Array; index: ArrayLike<number>; formes: Float32Array[] };
export type Normales = { base: Float32Array; formes: Float32Array[] };

/** Images de l'animation retenues pour l'ajustement. */
const IMAGES = 56;
/** Pas de soudure (m), et décalage qui rend positifs des sommets situés à moins de 65 cm de l'origine. */
const PAS = 1e-5;
const CENTRE = 65536;

/** Groupes de sommets confondus : coutures d'UV, changements de matière, bords de deux panneaux. */
function coutures(parties: readonly Partie[]): Uint32Array[] {
  const vus = new Map<number, number[]>();
  let n = 0;
  for (const { position: p } of parties)
    for (let i = 0; i < p.length; i += 3, n++) {
      // Trois entiers de 17 bits dans un seul nombre : exact jusqu'à 2^53.
      const cle = Math.round(p[i] / PAS) + CENTRE + 131072 * (Math.round(p[i + 1] / PAS) + CENTRE + 131072 * (Math.round(p[i + 2] / PAS) + CENTRE));
      const g = vus.get(cle);
      if (g) g.push(3 * n);
      else vus.set(cle, [3 * n]);
    }
  return [...vus.values()].filter((g) => g.length > 1).map((g) => Uint32Array.from(g));
}

/** Inverse d'une petite matrice symétrique définie positive (Gauss-Jordan). */
function inverser(a: Float64Array, n: number): Float64Array {
  const inv = new Float64Array(n * n);
  for (let i = 0; i < n; i++) inv[i * n + i] = 1;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let l = c + 1; l < n; l++) if (Math.abs(a[l * n + c]) > Math.abs(a[p * n + c])) p = l;
    if (p !== c)
      for (const m of [a, inv])
        for (let k = 0; k < n; k++) [m[c * n + k], m[p * n + k]] = [m[p * n + k], m[c * n + k]];
    const d = 1 / a[c * n + c];
    for (const m of [a, inv]) for (let k = 0; k < n; k++) m[c * n + k] *= d;
    for (let l = 0; l < n; l++) {
      const f = a[l * n + c];
      if (l === c || f === 0) continue;
      for (const m of [a, inv]) for (let k = 0; k < n; k++) m[l * n + k] -= f * m[c * n + k];
    }
  }
  return inv;
}

/**
 * Normales d'une surface dans une pose donnée. Le long d'une couture, les panneaux partagent leur
 * normale tant qu'ils se prolongent ; pliés dos à dos (t-shirt à plat), chacun garde la sienne :
 * une arête franche au lieu d'un dégradé en dents de scie.
 */
function creerCalcul(triangles: Uint32Array, groupes: Uint32Array[], taille: number) {
  const brut = new Float32Array(taille);
  return (x: Float32Array, n: Float32Array) => {
    n.fill(0);
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t];
      const b = triangles[t + 1];
      const c = triangles[t + 2];
      const ux = x[b] - x[a], uy = x[b + 1] - x[a + 1], uz = x[b + 2] - x[a + 2];
      const vx = x[c] - x[a], vy = x[c + 1] - x[a + 1], vz = x[c + 2] - x[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
      n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
      n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
    }
    brut.set(n);
    for (const g of groupes) {
      let sx = 0, sy = 0, sz = 0;
      for (const i of g) { sx += brut[i]; sy += brut[i + 1]; sz += brut[i + 2]; }
      for (const i of g) {
        const ox = sx - brut[i], oy = sy - brut[i + 1], oz = sz - brut[i + 2];
        const cos = (ox * brut[i] + oy * brut[i + 1] + oz * brut[i + 2]) / (Math.hypot(ox, oy, oz) * Math.hypot(brut[i], brut[i + 1], brut[i + 2]) || 1);
        const u = Math.min(Math.max((cos + 0.3) / 0.8, 0), 1); // 1 : prolongement (< 60°) ; 0 : dos à dos (> 107°)
        const part = u * u * (3 - 2 * u);
        n[i] += part * ox; n[i + 1] += part * oy; n[i + 2] += part * oz;
      }
    }
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
    }
  };
}

/**
 * @param poids  poids des formes, image après image (images × formes)
 * @param reperes  géométrie servant à trouver les coutures, si ce n'est pas celle de `parties`
 */
export function* calculerNormales(parties: readonly Partie[], poids: Float32Array, reperes = parties): Generator<void, Normales[]> {
  const nf = parties[0].formes.length;
  const debuts: number[] = [];
  let taille = 0;
  for (const p of parties) {
    debuts.push(taille);
    taille += p.position.length;
  }

  const triangles = new Uint32Array(parties.reduce((s, p) => s + p.index.length, 0));
  const base = new Float32Array(taille);
  const formes = Array.from({ length: nf }, () => new Float32Array(taille));
  let q = 0;
  parties.forEach((p, k) => {
    for (let i = 0; i < p.index.length; i++) triangles[q++] = debuts[k] + 3 * p.index[i];
    base.set(p.position, debuts[k]);
    for (let f = 0; f < nf; f++) formes[f].set(p.formes[f], debuts[k]);
  });
  const normales = creerCalcul(triangles, coutures(reperes), taille);
  yield;

  const nBase = new Float32Array(taille);
  normales(base, nBase);
  const ecarts = Array.from({ length: nf }, () => new Float32Array(taille));
  if (nf > 0) {
    const total = poids.length / nf;
    const pas = Math.max(1, total / IMAGES);
    const images: Float32Array[] = [];
    for (let i = 0; i < total; i += pas) {
      const w = poids.subarray(Math.floor(i) * nf, Math.floor(i) * nf + nf);
      if (w.some((v) => v !== 0)) images.push(w);
    }
    // (WᵀW + λ)⁻¹ : λ évite d'amplifier les formes très peu utilisées.
    const a = new Float64Array(nf * nf);
    for (const w of images) for (let i = 0; i < nf; i++) for (let j = 0; j < nf; j++) a[i * nf + j] += w[i] * w[j];
    for (let i = 0; i < nf; i++) a[i * nf + i] = a[i * nf + i] * 1.0001 + 1e-9;
    const inv = inverser(a, nf);

    const x = new Float32Array(taille);
    const n = new Float32Array(taille);
    for (const w of images) {
      x.set(base);
      for (let f = 0; f < nf; f++) {
        const d = formes[f];
        const v = w[f];
        if (v !== 0) for (let i = 0; i < taille; i++) x[i] += v * d[i];
      }
      normales(x, n);
      for (let f = 0; f < nf; f++) {
        let g = 0;
        for (let j = 0; j < nf; j++) g += inv[f * nf + j] * w[j];
        if (Math.abs(g) < 1e-7) continue;
        const e = ecarts[f];
        for (let i = 0; i < taille; i++) e[i] += g * (n[i] - nBase[i]);
      }
      yield;
    }
  }

  // Un seul tableau par forme, partagé par les parties : aucune recopie.
  return parties.map((p, k) => {
    const morceau = (t: Float32Array) => t.subarray(debuts[k], debuts[k] + p.position.length);
    return { base: morceau(nBase), formes: ecarts.map(morceau) };
  });
}
