"""
Construit le t-shirt du Hero à partir du modèle existant et de la simulation.

    Blender -b --factory-startup -P scripts/blender/elembo-hero/tshirt.py -- \
        entree=/x/tshirt.npz images=/x/images.npz sortie=/x/tshirt-source.glb root=$PWD [ka=9] [kd=11]

La simulation est compressée en formes de base (analyse en composantes principales) : le GLB
contient la forme posée, `ka` + `kd` cibles de morphing et une animation « cycle » (repère de la
poitrine et poids). Attributs ajoutés au modèle d'origine :
  TEXCOORD_1  coordonnées de la zone avant (0..1, celles du catalogue ; -1 ailleurs)
  _OCCLUSION  occlusion par sommet : x = posé sur la presse, y = porté
"""

import json
import os
import struct
import sys

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ICI = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [ICI, os.path.join(ICI, "..", "elembo-presse")]
import geometrie as G  # noqa: E402

OPT = dict(a.split("=", 1) for a in sys.argv[sys.argv.index("--") + 1 :])
KA, KD = int(OPT.get("ka", 9)), int(OPT.get("kd", 11))
EPAISSEUR, RETOUR = 0.0018, 0.010
TEX = os.path.join(OPT["root"], "assets/3d/elembo-tshirt/textures")


def normales(P, tris):
    """Normales lissées ; P : (…, sommets, 3)."""
    out = np.empty_like(P)
    pl = tris.ravel()
    for f in range(len(P)):
        a, b, c = (P[f][tris[:, k]] for k in range(3))
        nf = np.repeat(np.cross(b - a, c - a), 3, 0)
        n = np.stack([np.bincount(pl, nf[:, k], P.shape[1]) for k in range(3)], 1)
        out[f] = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    return out


def ourlets(L, N, tris):
    """Retour intérieur aux ouvertures : donne une épaisseur aux bords sans doubler tout le tissu."""
    ar = {}
    for t in tris.tolist():
        for a, b in ((0, 1), (1, 2), (2, 0)):
            ar.setdefault((min(t[a], t[b]), max(t[a], t[b])), []).append((t[a], t[b], t[3 - a - b]))
    bords = [v[0] for v in ar.values() if len(v) == 1]
    som = sorted({i for a, b, _ in bords for i in (a, b)})
    idx = {s: k for k, s in enumerate(som)}
    vers = np.zeros((len(L), len(som), 3))
    for a, b, c in bords:
        milieu = (L[:, a] + L[:, b]) / 2
        for s in (a, b):
            vers[:, idx[s]] += L[:, c] - milieu
    vers /= np.linalg.norm(vers, axis=2, keepdims=True) + 1e-12
    n = N[:, som]
    r0 = L[:, som] - n * EPAISSEUR
    r1 = L[:, som] + vers * RETOUR - n * EPAISSEUR * 1.15
    base = L.shape[1]
    m = len(som)
    src, nt = [], []  # nouveaux triangles et sommet d'origine de chaque coin (pour ses UV)
    for a, b, _ in bords:
        i, j = idx[a], idx[b]
        A0, B0, A1, B1 = base + i, base + j, base + m + i, base + m + j
        for t in ((a, A0, b), (b, A0, B0), (A0, A1, B0), (B0, A1, B1)):
            nt.append(t)
            src.append([a if x in (a, A0, A1) else b for x in t])
    nn = np.concatenate([-n * 0.2 - vers, -n], 1)
    nn /= np.linalg.norm(nn, axis=2, keepdims=True)
    return np.concatenate([L, r0, r1], 1), np.concatenate([N, nn], 1), np.array(nt), np.array(src), len(som)


def acp(D, poids, k):
    """Base de k formes (pondérée par image) et poids par image."""
    A = D * poids[:, None]
    U, s, _ = np.linalg.svd(A @ A.T)
    W = U[:, :k] * np.sqrt(np.maximum(s[:k], 1e-12)) / poids[:, None]
    M = np.linalg.lstsq(W * poids[:, None], A, rcond=None)[0]
    # Poids ramenés à ±1 : les formes portent l'amplitude, mieux quantifiées ensuite
    e = np.abs(W).max(0)
    return W / e, M * e[:, None]


def occlusion(P, N, tris, decor, portee):
    v, t = [Vector(p) for p in P], [tuple(x) for x in tris.tolist()]
    for q in decor:
        b = len(v)
        v += [Vector(p) for p in q]
        t += [(b, b + 1, b + 2), (b, b + 2, b + 3)]
    arbre = BVHTree.FromPolygons(v, t, all_triangles=True)
    n = 72
    k = np.arange(n) + 0.5
    r, phi = np.sqrt(k / n), k * 2.399963
    d = np.stack([r * np.cos(phi), r * np.sin(phi), np.sqrt(1 - r * r)], 1)
    ao = np.empty(len(P))
    for i in range(len(P)):
        nn = N[i]
        u = np.cross(nn, [0.3, 0.9, 0.1] if abs(nn[1]) < 0.9 else [1, 0, 0])
        u /= np.linalg.norm(u)
        w = np.cross(nn, u)
        o = Vector(P[i] + nn * 0.0022)
        s = 0.0
        for a, b, c in d:
            h = arbre.ray_cast(o, Vector(u * a + w * b + nn * c), portee)
            if h[3] is not None:
                s += 1 - (h[3] / portee) ** 0.7
        ao[i] = 1 - s / n
    return ao


def boite(a, b):
    x0, y0, z0 = a
    x1, y1, z1 = b
    return [
        [(x0, y1, z0), (x0, y1, z1), (x1, y1, z1), (x1, y1, z0)], [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)],
        [(x0, y0, z0), (x0, y1, z0), (x1, y1, z0), (x1, y0, z0)], [(x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0)],
        [(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)],
    ]


class Glb:
    def __init__(self):
        self.b, self.v, self.a = bytearray(), [], []

    def vue(self, octets, cible=None):
        while len(self.b) % 4:
            self.b.append(0)
        self.v.append({"buffer": 0, "byteOffset": len(self.b), "byteLength": len(octets), **({"target": cible} if cible else {})})
        self.b += octets
        return len(self.v) - 1

    def acc(self, x, genre, cible=None, bornes=False):
        ct = {"float32": 5126, "uint32": 5125, "uint16": 5123}[x.dtype.name]
        d = {"bufferView": self.vue(x.tobytes(), cible), "componentType": ct, "count": len(x), "type": genre}
        if bornes:
            y = x.reshape(len(x), -1)
            d["min"], d["max"] = y.min(0).tolist(), y.max(0).tolist()
        self.a.append(d)
        return len(self.a) - 1

    def image(self, chemin):
        return {"bufferView": self.vue(open(chemin, "rb").read()), "mimeType": "image/png"}

    def ecrit(self, chemin, j):
        while len(self.b) % 4:
            self.b.append(0)
        j.update(accessors=self.a, bufferViews=self.v, buffers=[{"byteLength": len(self.b)}])
        t = json.dumps(j, separators=(",", ":")).encode()
        t += b" " * (-len(t) % 4)
        with open(chemin, "wb") as f:
            f.write(struct.pack("<4sII", b"glTF", 2, 28 + len(t) + len(self.b)))
            f.write(struct.pack("<I4s", len(t), b"JSON") + t + struct.pack("<I4s", len(self.b), b"BIN\0") + self.b)


def quaternion(R):
    out = np.empty((len(R), 4))
    for i, m in enumerate(R):
        t = np.trace(m)
        if t > 0:
            s = 2 * np.sqrt(t + 1)
            q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
        else:
            a = int(np.argmax(np.diag(m)))
            b, c = (a + 1) % 3, (a + 2) % 3
            s = 2 * np.sqrt(1 + m[a, a] - m[b, b] - m[c, c])
            q = [0, 0, 0, (m[c, b] - m[b, c]) / s]
            q[a], q[b], q[c] = s / 4, (m[b, a] + m[a, b]) / s, (m[c, a] + m[a, c]) / s
        q = np.array(q) / np.linalg.norm(q)
        out[i] = -q if i and q @ out[i - 1] < 0 else q
    return out


def principal():
    src, sim = np.load(OPT["entree"]), np.load(OPT["images"])
    X, R, o, T, na = sim["images"].astype(np.float64), sim["R"], sim["o"], sim["temps"], int(sim["n_arrivee"])
    chrono = json.load(open(os.path.join(OPT["root"], "src/lib/hero/cycle.json")))
    debut = {e["id"]: e["debut"] for e in chrono["etats"]}
    tris = src["tris"]
    L = np.einsum("fvi,fij->fvj", X - o[:, None], R)
    N = normales(L, tris)
    nv = L.shape[1]
    L, N, t_our, s_our, nb = ourlets(L, N, tris)
    print(f"{nv} sommets + {2 * nb} d'ourlet")

    base, nbase = L[na - 1], N[na - 1]
    lots = []
    for nom, tr, k in (("arrivée", slice(0, na), KA), ("départ", slice(na, None), KD)):
        D = (L[tr] - base).reshape(len(L[tr]), -1)
        t = T[tr]
        w = np.ones(len(t))
        if nom == "départ":  # la pose finale est regardée longtemps : elle compte davantage
            w[(t > debut["presentation"] + 1.6) & (t < debut["sortie"] + 0.2)] = 2.5
            w[t > debut["sortie"] + 0.65] = 0.3  # presque hors champ
        W, M = acp(D, w, k)
        DN = (N[tr] - nbase).reshape(len(L[tr]), -1)
        MN = np.linalg.lstsq(W, DN, rcond=None)[0]
        e = np.linalg.norm((D - W @ M).reshape(len(D), -1, 3), axis=2) * 1000
        q = np.sqrt((e**2).mean(1))
        nr = nbase + (W @ MN).reshape(len(D), -1, 3)
        nr /= np.linalg.norm(nr, axis=2, keepdims=True)
        ang = np.degrees(np.arccos(np.clip((nr * N[tr]).sum(2), -1, 1)))
        print(f"{nom} : {k} formes, écart moyen {np.sqrt((e ** 2).mean()):.2f} mm, pire image {q.max():.2f} mm à t={t[q.argmax()]:.2f} s, normales {np.median(ang):.1f}° (p95 {np.percentile(ang, 95):.0f}°)")
        if nom == "départ":
            print(f"  pose présentée : écart {q[np.argmin(np.abs(t - debut['presentation'] - 2.6))]:.2f} mm")
        lots.append((W, M.reshape(k, -1, 3), MN.reshape(k, -1, 3)))
    morphs = [(p, n) for _, M, MN in lots for p, n in zip(M, MN)]

    # Occlusion par sommet, posé (avec la presse) et porté
    mm, tp = 0.001, G.HAUTEUR_TAPIS / 1000
    decor = [[(-2, 0, -2), (-2, 0, 2), (2, 0, 2), (2, 0, -2)]] + boite((-0.19, 0.068, -0.19), (0.19, tp, 0.19)) + boite((-0.06, 0, -0.42), (0.06, 0.32, -0.235))
    pm = X[na - 1]
    ao_pose = occlusion(pm, N[na - 1, :nv] @ R[na - 1].T, tris, decor, 0.16)
    ip = int(np.argmin(np.abs(T - debut["presentation"] - 2.6)))
    ao_porte = occlusion(L[ip, :nv], N[ip, :nv], tris, [], 0.16)
    vois = np.zeros(nv)
    ao = np.stack([ao_pose, ao_porte], 1)
    for _ in range(2):  # lisse le bruit d'échantillonnage
        s = ao.copy()
        c = np.ones(nv)
        for a, b in ((0, 1), (1, 2), (2, 0)):
            for i, j in ((a, b), (b, a)):
                for k in range(2):
                    s[:, k] += np.bincount(tris[:, i], ao[tris[:, j], k], nv)
                c += np.bincount(tris[:, i], minlength=nv)
        ao = s / c[:, None]
    print("occlusion médiane posé / porté : %.2f / %.2f" % tuple(np.median(ao, 0)))

    # Coins : triangles d'origine puis ourlets (UV recopiées du bord)
    coin_uv, coin_av, coin_z = src["uv"].reshape(-1, 2), src["avant"].reshape(-1, 2), src["zone"]
    uv_som = np.zeros((nv, 2))
    uv_som[tris.ravel()] = coin_uv
    zone_som = np.zeros(nv, int)
    zone_som[tris.ravel()] = np.repeat(coin_z, 3)
    tt = np.concatenate([tris, t_our])
    zt = np.concatenate([coin_z, zone_som[s_our[:, 0]]])
    uvc = np.concatenate([coin_uv, uv_som[s_our.ravel()]])
    avc = np.concatenate([coin_av, np.full((s_our.size, 2), -1.0)])
    orig = np.concatenate([np.arange(nv), np.zeros(2 * nb, int)])
    orig[t_our.ravel()] = s_our.ravel()
    aoc = ao[orig]
    aoc[nv:] *= 0.55  # l'intérieur des ouvertures reste sombre

    g = Glb()
    prims = []
    total = 0
    for mat, choix in ((0, zt != 5), (1, zt == 5)):
        coins = np.where(np.repeat(choix, 3))[0]
        cle = np.column_stack([tt.ravel()[coins], np.round(uvc[coins] * 16384), np.round(avc[coins] * 16384)]).astype(np.int64)
        _, prem, inv = np.unique(cle, axis=0, return_index=True, return_inverse=True)
        c = coins[prem]
        s = tt.ravel()[c]
        f32 = lambda x: np.ascontiguousarray(x, np.float32)
        att = {
            "POSITION": g.acc(f32(base[s]), "VEC3", 34962, True),
            "NORMAL": g.acc(f32(nbase[s]), "VEC3", 34962),
            "TEXCOORD_0": g.acc(f32(np.column_stack([uvc[c][:, 0], 1 - uvc[c][:, 1]])), "VEC2", 34962),
            "TEXCOORD_1": g.acc(f32(np.where(avc[c][:, :1] < 0, -1, np.column_stack([avc[c][:, 0], 1 - avc[c][:, 1]]))), "VEC2", 34962),
            "_OCCLUSION": g.acc(f32(aoc[s]), "VEC2", 34962),
        }
        cibles = [{"POSITION": g.acc(f32(p[s]), "VEC3", 34962, True), "NORMAL": g.acc(f32(n[s]), "VEC3", 34962)} for p, n in morphs]
        prims.append({"attributes": att, "indices": g.acc(inv.reshape(-1).astype(np.uint32), "SCALAR", 34963), "material": mat, "targets": cibles})
        total += len(s)
        print(f"  matière {mat} : {len(s)} sommets, {int(choix.sum())} triangles")

    # Animation : repère et poids. Entre la pose et la levée, tout est immobile.
    K = len(morphs)
    P = np.zeros((len(T), K))
    P[:na, :KA] = lots[0][0]
    P[na:, KA:] = lots[1][0]
    P[na - 1] = 0
    i = na
    temps = np.concatenate([T[:na], [debut["presentation"]], T[na:]])
    P = np.insert(P, i, 0, axis=0)
    tr = np.insert(o, i, o[na - 1], axis=0)
    q = quaternion(np.insert(R, i, R[na - 1], axis=0))
    f32 = lambda x: np.ascontiguousarray(x, np.float32)
    at = g.acc(f32(temps), "SCALAR", None, True)
    samp = [{"input": at, "output": g.acc(f32(x), ty), "interpolation": "LINEAR"} for x, ty in ((tr, "VEC3"), (q, "VEC4"), (P.ravel(), "SCALAR"))]

    rep = json.load(open(os.path.join(OPT["root"], "assets/3d/elembo-tshirt/zones.json")))["atlas"]["meters_per_uv"]
    image = [g.image(os.path.join(TEX, n)) for n in ("fabric_atlas_basecolor.png", "fabric_knit_normal.png", "fabric_rib_normal.png")]

    def matiere(nom, tex, pas, force):
        e = rep / pas
        return {
            "name": nom, "doubleSided": True,
            "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0, "roughnessFactor": 0.93},
            "normalTexture": {"index": tex, "scale": force, "extensions": {"KHR_texture_transform": {"scale": [e, e]}}},
        }

    g.ecrit(OPT["sortie"], {
        "asset": {"version": "2.0", "generator": "elembo-hero/tshirt.py"},
        "extensionsUsed": ["KHR_texture_transform"],
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "ELEMBO_TSHIRT_HERO", "mesh": 0, "translation": o[na - 1].tolist(), "rotation": q[na].tolist()}],
        "meshes": [{"name": "TSHIRT_BODY", "primitives": prims, "weights": [0.0] * K}],
        "materials": [matiere("FABRIC", 1, 0.02, 0.55), matiere("FABRIC_RIB", 2, 0.01, 0.8)],
        "textures": [{"source": k, "sampler": 0} for k in range(3)],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "images": image,
        "animations": [{"name": "cycle", "samplers": samp, "channels": [{"sampler": k, "target": {"node": 0, "path": c}} for k, c in enumerate(("translation", "rotation", "weights"))]}],
    })
    print(f"{total} sommets, {sum(len(p) for p in [tt])} triangles, {K} cibles, {os.path.getsize(OPT['sortie']) // 1024} Ko (source)")


if __name__ == "__main__":
    principal()
