"""
Simule le t-shirt du Hero : arrivée, pose sur le plateau, levée, présentation, sortie.

    python -I simule.py entree=/x/tshirt.npz sortie=/x/images.npz root=$PWD [fps=30] [sous=24]

Les instants viennent de src/lib/hero/cycle.json, partagé avec la scène.
"""

import json
import math
import os
import sys
import time

import numpy as np

ICI = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [ICI, os.path.join(ICI, "..", "elembo-presse")]
import geometrie as G  # noqa: E402
import tissu as TI  # noqa: E402

OPT = dict(a.split("=", 1) for a in sys.argv[1:] if "=" in a)
FPS, SOUS = int(OPT.get("fps", 30)), int(OPT.get("sous", 24))
CHRONO = json.load(open(os.path.join(OPT["root"], "src/lib/hero/cycle.json")))
DEBUT = {e["id"]: e["debut"] for e in CHRONO["etats"]}
T_POSE = DEBUT["positionnement"] + 1.0  # tissu au repos
T_LEVE, T_FIN = DEBUT["presentation"], CHRONO["duree"]

CENTRE = 0.452  # hauteur du patron posée au centre du plateau (motif DTF centré)
TAPIS = G.HAUTEUR_TAPIS / 1000
AZIMUT = 35.0  # caméra


def S(a, b, t):
    u = min(max((t - a) / (b - a), 0.0), 1.0)
    return u * u * u * (u * (6 * u - 15) + 10)


def Rx(d):
    c, s = math.cos(math.radians(d)), math.sin(math.radians(d))
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def Ry(d):
    c, s = math.cos(math.radians(d)), math.sin(math.radians(d))
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def Rz(d):
    c, s = math.cos(math.radians(d)), math.sin(math.radians(d))
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


ECART = 0.0028  # entre les deux couches
MARGE = 0.0035  # maille de 13 mm : sans marge, un coin de plateau passerait entre deux sommets
EPAIS = MARGE + ECART + 0.0005  # surface du devant au-dessus du tapis


def repere(t):
    """Repère de la poitrine : colonnes = droite, vers le col, dessus du textile."""
    if t < T_LEVE:
        # Vol latéral devant le plateau ouvert, puis engagement vers la charnière en descendant.
        r = 1 - t / 1.75
        x = -1.62 * (max(r, 0) ** 2.3 if r <= 1 else 1 + 2.3 * (r - 1))
        h = 0.05 * (1 - S(-0.4, 0.7, t)) + 0.050 * (1 - S(0.85, 1.6, t)) + 0.095 * (1 - S(1.15, 2.12, t))
        z = 0.25 * (1 - S(1.05, 2.05, t))
        rot = Rz(-13 * (1 - S(-0.5, 0.75, t))) @ Rx(-90 + 5 * (1 - S(0.9, 1.9, t)))
        return rot, np.array([x, TAPIS + EPAIS + h, z])
    q = t - T_LEVE
    a = math.radians(AZIMUT)
    z = 0.52 * S(0.12, 1.42, q)
    h = 0.045 * S(0.0, 0.55, q) + 0.335 * S(0.5, 1.82, q)
    x = -0.12 * S(0.4, 1.7, q)
    tangage = -90 + 80 * S(0.5, 1.8, q)
    lacet = 39 * S(0.55, 2.0, q) - 9 * S(1.8, 3.6, q)
    e = max(q - 3.28, 0.0) / 1.12
    dist = 2.05 * e**2.3
    roulis = -8 * S(3.35, 4.1, q)
    x += dist * math.cos(a)
    z += -dist * math.sin(a) + 0.10 * e**2
    h += 0.012 * math.sin(max(q - 1.7, 0) * 1.6) * (1 - S(3.2, 3.6, q)) + 0.10 * e**2
    return Ry(lacet) @ Rz(roulis) @ Rx(tangage), np.array([x, TAPIS + EPAIS + h, z])


def aplatit(co, tris, zone, patron, tissu):
    """Vêtement à plat (x, vers le col, épaisseur), à partir du patron, puis détendu."""
    n = len(co)
    s, c = np.zeros((n, 2)), np.zeros(n)
    for k in range(3):
        for z in (1, 2):
            m = zone == z
            p = patron[m, k].copy()
            if z == 2:
                p[:, 0] *= -1
            np.add.at(s, tris[m, k], p)
            np.add.at(c, tris[m, k], 1)
    ok = c > 0
    plat = np.zeros((n, 3))
    plat[ok, :2] = s[ok] / c[ok][:, None]
    # Manches et col : forme portée, écrasée et recalée sur l'emmanchure
    haut = co[:, 1] - co[ok, 1].min()
    plat[~ok, 0] = co[~ok, 0] + np.sign(co[~ok, 0]) * 0.05 * (np.abs(co[~ok, 0]) > 0.12)
    plat[~ok, 1] = haut[~ok]
    plat[:, 2] = np.sign(co[:, 2]) * 0.004 + co[:, 2] * 0.08
    plat = np.ascontiguousarray(plat)
    tissu.detend(plat, 500, 0.97, 0.25)
    print("couches :", tissu.definit_couches(plat, ECART), flush=True)
    tissu.detend(plat, 1500, 0.95, 0.25)
    tissu.detend(plat, 1500, 0.85, 0.25)
    r = np.linalg.norm(plat[tissu.e[:, 0]] - plat[tissu.e[:, 1]], axis=1) / tissu.le
    ep = [np.ptp(np.percentile(plat[m, 2], [2, 98])) * 1000 for m in (tissu.dessus, tissu.dessous)]
    print("à plat : allongement p1/p50/p99 = %.3f / %.3f / %.3f" % tuple(np.percentile(r, [1, 50, 99])), "ondulation dessus / dessous (mm) %.1f / %.1f" % tuple(ep))
    return plat


def obstacles():
    mm = 0.001
    o = [
        TI.sol(0.0025, 0.45),
        TI.boite((-0.19, TAPIS - 0.047, -0.19), (0.19, TAPIS, 0.19), 0.008, 0.55, MARGE),
        TI.boite((-0.068, TAPIS - 0.041, 0.185), (0.068, TAPIS - 0.019, 0.228), 0.008, 0.3, MARGE),
        TI.boite((-0.121, 0.0, -0.318), (0.121, 0.048, -0.25), 0.004, 0.3),
        TI.montant(0.060, (np.array([-85, -30, -8, 18, 52, 100, 150, 205]) + 115) * mm, np.array([-199.6, -199.6, -208, -224, -236, -247, -258, -275]) * mm),
        TI.montant(0.068, np.array([0.12, 0.35]), np.array([-0.292, -0.292])),
    ]
    # Plateau chauffant ouvert : boîte inclinée autour de la charnière
    b = np.array([0, TAPIS + G.B[1] * mm, G.B[0] * mm])
    R = Rx(G.OUVERTURE_MAX)  # monde → repère fermé
    org = b - R.T @ b
    o.append(TI.boite((-0.194, TAPIS, -0.194), (0.194, TAPIS + 0.05, 0.194), 0.008, 0.2, 0.001, rot=R, origine=org))

    def garde(p):
        q = (p - org) @ R.T
        e = np.maximum(np.abs(q - [0, TAPIS + 0.025, 0]) - [0.194, 0.025, 0.194], 0)
        return float(np.linalg.norm(e, axis=1).min())

    return np.array(o), garde


def principal():
    d = np.load(OPT["entree"])
    co, tris, zone, patron = d["co"], d["tris"], d["zone"], d["patron"]
    t0 = time.time()
    tissu = TI.Tissu(co, tris, zone, patron)
    print(f"{tissu.n} sommets, {len(tissu.le)} arêtes, {len(tissu.lf)} flexions, {time.time() - t0:.1f} s", flush=True)
    plat = aplatit(co, tris, zone, patron, tissu)
    plat[:, 1] -= CENTRE
    m = (zone == 1)[:, None].repeat(3, 1).ravel()
    pt, pv = tris.ravel()[m], patron.reshape(-1, 2)[m]
    i0 = pt[np.argmin(((pv - [0, CENTRE]) ** 2).sum(1))]
    plat[:, 2] -= plat[i0, 2]
    porte = co - [0, co[i0, 1], co[i0, 2]]

    # Ce qui est tenu : la poitrine ; à la levée, les épaules aussi (comme à deux mains)
    dist = np.hypot(np.maximum(np.abs(plat[:, 0]) - 0.115, 0), np.maximum(np.abs(plat[:, 1]) - 0.15, 0))
    coeur = np.clip(1 - dist / 0.07, 0, 1) ** 1.5
    epaules = np.array([S(0.13, 0.21, y) for y in plat[:, 1]]) * np.array([S(0.05, 0.10, abs(x)) * (1 - S(0.27, 0.31, abs(x))) for x in plat[:, 0]])
    obst, garde = obstacles()
    dt = 1 / (FPS * SOUS)

    def but(t, phase):
        Rm, o = repere(t)
        if phase == "arrivee":
            forme = plat.copy()
            a = 1 - S(1.0, 1.95, t)
            forme[:, 2] -= a * (0.30 * np.maximum(np.abs(plat[:, 0]) - 0.08, 0) ** 2 + 0.16 * plat[:, 1] ** 2)
            w = coeur * 42 + (1 - coeur) * 17.0 * (1 - S(1.45, 2.05, t))
            g = 0.55 + 0.45 * S(1.4, 2.0, t)
        else:
            q = t - T_LEVE
            k = S(0.35, 1.6, q)
            forme = plat * (1 - k) + porte * k
            tenu = np.maximum(coeur * (1 - 0.45 * S(0.4, 1.2, q)), epaules * S(0.3, 0.95, q))
            w = tenu * 42 + (1 - tenu) * 15.0 * S(-0.05, 0.4, q)
            g = 1 - 0.45 * S(0.0, 0.5, q)
        return forme @ Rm.T + o, w, g

    images, temps, gardes = [], [], []

    def deroule(p, v, a, b_, phase):
        n = int(round((b_ - a) * FPS))
        for i in range(n + 1):
            t = a + i / FPS
            if t >= -1e-9 and not (phase == "depart" and i == 0):
                images.append(p.astype(np.float32).copy())
                temps.append(t)
                gardes.append(garde(p))
            if i == n:
                break
            calme = phase == "arrivee" and t > 2.25
            f3 = 0.0 if phase == "arrivee" else S(0.4, 1.6, t - T_LEVE)
            # Les couches ne sont superposées qu'à plat : dès que le vêtement prend du volume,
            # sommets et triangles associés ne se font plus face.
            tissu.image(p, v, dt, SOUS, lambda k: but(t + (k + 1) * dt, phase), obst, 0.06, 3.0, 9.0 if calme else 1.2, f3, couches=f3 < 0.12)

    t1 = time.time()
    p = np.ascontiguousarray(but(-0.5, "arrivee")[0])
    v = np.ascontiguousarray((but(-0.5 + dt, "arrivee")[0] - p) / dt)
    deroule(p, v, -0.5, T_POSE, "arrivee")
    n_arr = len(images)
    vr = np.linalg.norm(v, axis=1)
    print(f"arrivée : {n_arr} images, {time.time() - t1:.1f} s ; vitesse résiduelle p99 {np.percentile(vr, 99):.3f}, max {vr.max():.3f} m/s", flush=True)
    v[:] = 0
    deroule(p, v, T_LEVE, T_FIN, "depart")
    print(f"départ : {len(images) - n_arr} images, {time.time() - t1:.1f} s au total", flush=True)
    X = np.array(images)
    for nom, i, l in (("posé", n_arr - 1, tissu.le), ("présenté", n_arr + int(2.6 * FPS), tissu.l3), ("sortie", len(X) - 3, tissu.l3)):
        r = np.linalg.norm(X[i][tissu.e[:, 0]] - X[i][tissu.e[:, 1]], axis=1) / l
        print(f"{nom:9s} allongement p1/p50/p99 = %.3f / %.3f / %.3f" % tuple(np.percentile(r, [1, 50, 99])))
    # Couches traversées dans la zone du motif, tissu posé (hauteur du devant sous le dos)
    s, tt, w, _ = tissu.couches
    P = X[n_arr - 1].astype(float)
    ec = P[s][:, 1] - (P[tt][:, :, 1] * w).sum(1)
    zo = (np.abs(plat[s, 0]) < 0.12) & (np.abs(plat[s, 1]) < 0.17)
    print("posé, zone du motif : écart entre couches min %.1f mm, planéité %.1f mm" % (ec[zo].min() * 1000, np.ptp(P[s][zo][:, 1]) * 1000))
    ga = np.array(gardes) * 1000
    print("garde avec le plateau chauffant ouvert (mm) : arrivée %.1f, départ %.1f" % (ga[:n_arr].min(), ga[n_arr:].min()))
    reps = [repere(u) for u in temps]
    np.savez(OPT["sortie"], images=X, temps=np.array(temps), n_arrivee=n_arr, R=np.array([r[0] for r in reps]), o=np.array([r[1] for r in reps]), plat=plat, porte=porte, tris=tris)


if __name__ == "__main__":
    principal()
