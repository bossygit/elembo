"""
Solveur de tissu XPBD : prépare les contraintes, délègue les pas à tissu.c (compilé à la volée,
`cc` requis : outils de ligne de commande Xcode sur macOS).

Repère monde de la scène : mètres, x à droite, y vers le haut, z vers l'avant, table à y = 0.
"""

import ctypes
import os
import subprocess
import tempfile

import numpy as np

ICI = os.path.dirname(os.path.abspath(__file__))
TAILLE = 64


def _charge():
    src = os.path.join(ICI, "tissu.c")
    lib = os.path.join(tempfile.mkdtemp(prefix="tissu-"), "tissu.so")
    subprocess.run([os.environ.get("CC", "cc"), "-O3", "-ffast-math", "-shared", "-fPIC", "-o", lib, src, "-lm"], check=True)
    return ctypes.CDLL(lib)


def _p(a):
    return a.ctypes.data_as(ctypes.c_void_p)


D, I = ctypes.c_double, ctypes.c_int


class Tissu:
    def __init__(self, co3d, tris, zone, patron):
        self.c = _charge()
        self.n, self.tris = len(co3d), np.ascontiguousarray(tris, np.int32)
        aretes = {}
        for t, z, p in zip(tris.tolist(), zone.tolist(), patron):
            for a, b in ((0, 1), (1, 2), (2, 0)):
                i, j = t[a], t[b]
                k, u = ((i, j), a) if i < j else ((j, i), b)
                aretes.setdefault(k, []).append((t[3 - a - b], z, p[u], p[3 - a - b], p[a] - p[b]))
        d3 = lambda i, j: float(np.linalg.norm(co3d[i] - co3d[j]))
        e, le, l3, f, lf, f3 = [], [], [], [], [], []
        for (i, j), vs in aretes.items():
            # Au repos : longueur du patron (vraiment plat) ; 3D pour le col côtes, sans patron
            l = [float(np.hypot(*v[4])) for v in vs if v[1] < 5]
            e.append((i, j))
            le.append(np.mean(l) if l else d3(i, j))
            l3.append(d3(i, j))
            if len(vs) == 2 and vs[0][1] == vs[1][1]:  # flexion, jamais à travers une couture
                (a, z, pa, qa, _), (b, _, pb, qb, _) = vs
                if z == 5 or np.allclose(pa, pb, atol=2e-4):
                    f.append((a, b))
                    f3.append(d3(a, b))
                    lf.append(f3[-1] if z == 5 else float(np.linalg.norm(qa - qb)))
        rng = np.random.default_rng(7)  # ordre mélangé : pas de biais directionnel en Gauss-Seidel
        oe, of = rng.permutation(len(e)), rng.permutation(len(f))
        self.e, self.f = (np.ascontiguousarray(np.array(x, np.int32)[o]) for x, o in ((e, oe), (f, of)))
        self.le, self.l3 = np.array(le)[oe], np.array(l3)[oe]
        self.lf, self.f3 = np.array(lf)[of], np.array(f3)[of]
        self.couches = None
        self._q, self._nm = np.zeros((self.n, 3)), np.zeros((self.n, 3))

    def normales(self, p):
        out = np.zeros((self.n, 3))
        self.c.normales(self.n, _p(p), len(self.tris), _p(self.tris), _p(out))
        return out

    def definit_couches(self, plat, ecart):
        """À plat (x, y ; z = dessus), associe chaque sommet du dessus au triangle du dessous."""
        a, b, c = (plat[self.tris[:, k]][:, :2] for k in range(3))
        aire = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
        haut = aire > 0
        dh, db = np.zeros(self.n, bool), np.zeros(self.n, bool)
        dh[self.tris[haut].ravel()] = True
        db[self.tris[~haut].ravel()] = True
        self.dessus, self.dessous = dh & ~db, db & ~dh
        som = np.where(self.dessus)[0]
        tb = np.where(~haut & (np.abs(aire) > 1e-8))[0]
        A, B, C, S = a[tb], b[tb], c[tb], aire[tb]
        s, t, w = [], [], []
        for bloc in np.array_split(som, max(1, len(som) // 250)):
            q = plat[bloc][:, None, :2]
            w0 = ((B[:, 0] - q[..., 0]) * (C[:, 1] - q[..., 1]) - (B[:, 1] - q[..., 1]) * (C[:, 0] - q[..., 0])) / S
            w1 = ((C[:, 0] - q[..., 0]) * (A[:, 1] - q[..., 1]) - (C[:, 1] - q[..., 1]) * (A[:, 0] - q[..., 0])) / S
            ww = np.stack([w0, w1, 1 - w0 - w1], -1)
            m = ww.min(-1)
            k = m.argmax(1)
            ok = m[np.arange(len(bloc)), k] > -0.05
            s.append(bloc[ok])
            t.append(self.tris[tb[k[ok]]])
            w.append(ww[np.arange(len(bloc)), k][ok])
        s, t, w = np.concatenate(s), np.concatenate(t), np.concatenate(w)
        self.couches = (np.ascontiguousarray(s, np.int32), np.ascontiguousarray(t, np.int32), np.ascontiguousarray(w), ecart)
        return len(som), len(s)

    def _args(self, le, lf, flexion, couches=True):
        s, t, w, ec = (self.couches if couches else None) or (np.zeros(1, np.int32), np.zeros((1, 3), np.int32), np.zeros((1, 3)), 0.0)
        nc = len(s) if self.couches and couches else 0
        self._vivants = (le, lf, s, t, w)
        return (I(len(le)), _p(self.e), _p(le), I(len(lf)), _p(self.f), _p(lf), D(flexion), I(nc), _p(s), _p(t), _p(w), D(ec))

    def detend(self, p, iters, ecrase, flexion):
        v = np.zeros_like(p)
        self.c.detend(I(self.n), _p(p), _p(v), I(iters), D(ecrase), *self._args(self.le, self.lf, flexion))

    def image(self, p, v, dt, sous, but, obst, flexion, air, frein, forme3d=0.0, couches=True):
        """Avance de `sous` pas. but(k) → (positions visées, raideur par sommet, gravité)."""
        le = self.le * (1 - forme3d) + self.l3 * forme3d
        lf = self.lf * (1 - forme3d) + self.f3 * forme3d
        args = self._args(le, lf, flexion, couches)
        for k in range(sous):
            if k % 4 == 0:
                self.c.normales(I(self.n), _p(p), I(len(self.tris)), _p(self.tris), _p(self._nm))
            f, w, g = but(k)
            f, w = np.ascontiguousarray(f), np.ascontiguousarray(w)
            self.c.pas(I(self.n), _p(p), _p(v), _p(self._q), _p(self._nm), D(dt), _p(f), _p(w), D(g), D(air), D(frein), *args, I(len(obst)), _p(obst))


# ── Obstacles ────────────────────────────────────────────────────────────────────────────────
def _o(genre, mu):
    o = np.zeros(TAILLE)
    o[0], o[1] = genre, mu
    return o


def sol(y, mu):
    o = _o(0, mu)
    o[2] = y
    return o


def boite(mini, maxi, arrondi, mu, marge=0.0015, rot=None, origine=(0, 0, 0)):
    """Boîte à arêtes arrondies, décrite dans le repère (rot, origine)."""
    o = _o(1, mu)
    o[2:5], o[5:8] = (np.array(mini) + maxi) / 2, (np.array(maxi) - mini) / 2
    o[8], o[9] = arrondi, marge
    o[10:19] = np.eye(3).ravel() if rot is None else np.asarray(rot).ravel()
    o[19:22] = origine
    return o


def montant(demi, ys, zs):
    """Volume |x| < demi derrière une façade z = f(y)."""
    o = _o(2, 0.0)
    o[2], o[3] = demi, len(ys)
    o[4 : 4 + len(ys)], o[20 : 20 + len(zs)] = ys, zs
    return o
