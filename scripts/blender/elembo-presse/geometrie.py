"""
Elembo — presse à coquille : cotes et mécanisme (aucune dépendance à Blender).

Repère de travail, en millimètres : x vers la droite, s vers l'avant depuis le centre du
plateau, h au-dessus du tapis. Cotes relevées sur la vue de profil du fabricant, corrigée de la
perspective ; le détail et les contrôles sont dans docs/superpowers/specs/2026-12-28-hero-presse-3d-design.md.

Toutes les pièces sont décrites **presse fermée** (angle 0).
"""

import math

HAUTEUR_TAPIS = 115.0  # tapis au-dessus de la table
PLATEAU = 380.0  # 15 pouces
OUVERTURE_MAX = 37.0  # degrés, donnée du fabricant

A = (-295.4, 176.1)  # pivot du levier
B = (-273.0, 43.2)  # charnière du plateau chauffant
AD, DE, BE = 130.3, 117.4, 218.0
ANGLE_BE_FERME = 14.0  # degrés
COUDE = 24.7  # degrés entre AD et la branche de la poignée
DH = 349.7
K = (-9.0, 104.0)  # axe de la vis de pression


def polaire(o, r, deg):
    a = math.radians(deg)
    return (o[0] + r * math.cos(a), o[1] + r * math.sin(a))


def embiellage(ouverture):
    """Positions de E, D, H et angle du levier (AD) pour une ouverture donnée, en degrés."""
    e = polaire(B, BE, ANGLE_BE_FERME + ouverture)
    dx, dy = e[0] - A[0], e[1] - A[1]
    d = math.hypot(dx, dy)
    a = (AD * AD - DE * DE + d * d) / (2 * d)
    if a > AD:
        raise ValueError(f"embiellage impossible à {ouverture}° : |AE| = {d:.1f}")
    n = math.sqrt(AD * AD - a * a)
    ux, uy = dx / d, dy / d
    p = (A[0] + a * ux - n * uy, A[1] + a * uy + n * ux)  # solution haute : avant le point mort
    ang = math.degrees(math.atan2(p[1] - A[1], p[0] - A[0]))
    return {"E": e, "D": p, "H": polaire(p, DH, ang + COUDE), "levier": ang}


if __name__ == "__main__":
    for o in (0, 1, 5, 10, 20, 30, 35, OUVERTURE_MAX):
        r = embiellage(o)
        print(o, {k: (round(v, 1) if isinstance(v, float) else tuple(round(c, 1) for c in v)) for k, v in r.items()})
