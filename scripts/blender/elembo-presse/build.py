"""
Elembo — presse thermique à coquille : construction procédurale complète.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        -P scripts/blender/elembo-presse/build.py -- root=$PWD [px=1024] [ech=48]

Produit assets/3d/elembo-presse/ : .blend, textures, repères et elembo-presse-source.glb, à passer
ensuite dans scripts/glb-compresser.mjs (voir le README du dossier).

Chaque pièce mobile est un objet séparé dont l'origine est son vrai pivot : la scène n'a qu'à
le faire tourner. Une seule matière pour toute la machine, donc un appel de dessin par pièce :
  - la couleur est portée par les sommets (COLOR_0), la rugosité et le métal par `_MATIERE` ;
  - une seule texture `presse_grain` : R = occlusion, V = grain de rugosité, B = grain de couleur
    (0,5 = neutre). La nature des matières n'étant pas dans la texture, elle ne peut pas baver.
"""

import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geometrie as G  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OPT = dict(a.split("=", 1) if "=" in a else (a, "1") for a in ARGS)
ROOT = os.path.abspath(OPT.get("root", os.getcwd()))
OUT = os.path.join(ROOT, "assets/3d/elembo-presse")
TEX = os.path.join(OUT, "textures")
GLB_DIR = os.path.join(ROOT, "public/models/elembo-presse")
PX = int(OPT.get("px", "1024"))
ECH = int(OPT.get("ech", "48"))
for d in (TEX, GLB_DIR):
    os.makedirs(d, exist_ok=True)

# ── Matières : couleur (sRGB), rugosité, métal, amplitude du grain ───────────────────────────
MATIERES = {
    "metal_noir": ("#1b1c1e", 0.46, 0.0, 0.05),
    "metal_dessus": ("#1d1e20", 0.42, 0.0, 0.05),
    "plastique": ("#161618", 0.55, 0.0, 0.05),
    "mousse": ("#242529", 0.92, 0.0, 0.04),
    "teflon": ("#6d6f73", 0.44, 0.35, 0.05),
    "chrome": ("#c9ccd0", 0.22, 1.0, 0.05),
    "acier_brosse": ("#d5d7da", 0.33, 1.0, 0.07),
    "filetage": ("#6f7276", 0.38, 1.0, 0.05),
    "caoutchouc": ("#121213", 0.82, 0.0, 0.05),
    "vide": ("#050506", 0.9, 0.0, 0.0),
    "rouge": ("#c81e1e", 0.35, 0.0, 0.03),
    "etiquette": ("#e8b413", 0.5, 0.0, 0.03),
    "etiquette_claire": ("#d9dce0", 0.5, 0.0, 0.03),
    "ecran": ("#08090b", 0.12, 0.0, 0.02),
}
ORDRE = list(MATIERES)


def P(x, s, h):
    """mm (x, avant, au-dessus du tapis) → m Blender (Z en haut, avant = -Y, table = 0)."""
    return Vector((x, -s, h + G.HAUTEUR_TAPIS)) / 1000.0


# ── Pièces ───────────────────────────────────────────────────────────────────────────────────
class Piece:
    def __init__(self, nom, pivot=(0.0, 0.0, -G.HAUTEUR_TAPIS)):
        self.nom, self.pivot = nom, P(*pivot)
        self.bm = bmesh.new()

    def _ajoute(self, bm, mat, chanfrein=0.0, seg=2, angle=30.0):
        if chanfrein > 0:
            bm.normal_update()
            lim = math.radians(angle)
            aretes = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > lim]
            bmesh.ops.bevel(
                bm, geom=aretes, offset=chanfrein / 1000, segments=seg, profile=0.5, affect="EDGES", clamp_overlap=True
            )
        idx = ORDRE.index(mat)
        for f in bm.faces:
            f.material_index = idx
        me = bpy.data.meshes.new("_t")
        bm.to_mesh(me)
        bm.free()
        self.bm.from_mesh(me)
        bpy.data.meshes.remove(me)

    def boite(self, mat, x, s, h, chanfrein=1.5, seg=2, arrondi=0.0, sans=None):
        """x, s, h : intervalles. arrondi : rayon des quatre arêtes verticales. sans : face jamais vue."""
        bm = bmesh.new()
        coins = [(x[0], s[0]), (x[1], s[0]), (x[1], s[1]), (x[0], s[1])]
        bas = [bm.verts.new(P(a, b, h[0])) for a, b in coins]
        haut = [bm.verts.new(P(a, b, h[1])) for a, b in coins]
        bm.faces.new(bas)
        bm.faces.new(haut[::-1])
        vert = []
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((bas[i], haut[i], haut[j], bas[j]))
        for i in range(4):
            vert.append(bm.edges.get((bas[i], haut[i])))
        if arrondi > 0:
            bmesh.ops.bevel(bm, geom=vert, offset=arrondi / 1000, segments=6, profile=0.5, affect="EDGES")
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        if sans:
            z = P(0, 0, h[0] if sans == "bas" else h[1]).z
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(abs(v.co.z - z) < 1e-6 for v in f.verts)], context="FACES_ONLY")
        self._ajoute(bm, mat, chanfrein, seg)

    def profil(self, mat, pts, x0, x1, chanfrein=0.8, seg=1, angle=30.0):
        """Polygone (s, h) extrudé entre x0 et x1."""
        bm = bmesh.new()
        a = [bm.verts.new(P(x0, s, h)) for s, h in pts]
        b = [bm.verts.new(P(x1, s, h)) for s, h in pts]
        bm.faces.new(a)
        bm.faces.new(b[::-1])
        n = len(pts)
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], b[i], b[j], a[j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._ajoute(bm, mat, chanfrein, seg, angle)

    def tour(self, mat, centre, axe, prof, n=24, phase=0.0, rayon=None):
        """Solide de révolution. prof : [(position sur l'axe, rayon)…]. rayon(ang, r) : modulation."""
        axe = Vector(axe).normalized()
        u = axe.orthogonal().normalized()
        v = axe.cross(u)
        bm = bmesh.new()
        anneaux = []
        for t, r in prof:
            if r <= 1e-6:
                anneaux.append([bm.verts.new(centre + axe * t / 1000)])
                continue
            an = []
            for i in range(n):
                a = phase + 2 * math.pi * i / n
                rr = rayon(a, r) if rayon else r
                an.append(bm.verts.new(centre + (axe * t + (u * math.cos(a) + v * math.sin(a)) * rr) / 1000))
            anneaux.append(an)
        for p, q in zip(anneaux, anneaux[1:]):
            if len(p) == 1 and len(q) == 1:
                continue
            for i in range(n):
                j = (i + 1) % n
                if len(p) == 1:
                    bm.faces.new((p[0], q[i], q[j]))
                elif len(q) == 1:
                    bm.faces.new((p[i], q[0], p[j]))
                else:
                    bm.faces.new((p[i], q[i], q[j], p[j]))
        for an, fin in ((anneaux[0], 0), (anneaux[-1], 1)):
            if len(an) > 1:
                bm.faces.new(an if fin else an[::-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._ajoute(bm, mat)

    def cylindre(self, mat, p0, p1, r, n=20, ch=0.8):
        d = (p1 - p0).length * 1000
        self.tour(mat, p0, p1 - p0, [(0, r - ch), (ch, r), (d - ch, r), (d, r - ch)], n)

    def boulon(self, x, s, h, sens, r=11.0, tige=5.0):
        """Rondelle, écrou hexagonal et bout de tige filetée, posés sur une tôle (sens = ±1 en x)."""
        c, ax = P(x, s, h), Vector((sens, 0, 0))
        self.tour("chrome", c, ax, [(0, r), (1.4, r), (1.8, r - 0.5)], 24)
        e = 8.0
        self.tour(
            "chrome", c + ax * 0.0018, ax, [(0, r * 0.86), (e - 1.2, r * 0.86), (e, r * 0.74)], 6, phase=math.radians(17)
        )
        self.tour("filetage", c + ax * (e + 1.6) / 1000, ax, [(0, r * 0.42), (tige - 0.8, r * 0.42), (tige, r * 0.34)], 12)

    def vis_dessus(self, x, s, h, r=6.0):
        c, ax = P(x, s, h), Vector((0, 0, 1))
        self.tour("chrome", c, ax, [(0, r + 2), (1.2, r + 2), (1.5, r + 1.6)], 20)
        self.tour("chrome", c + ax * 0.0015, ax, [(0, r), (5.0, r), (6.0, r - 1)], 6, phase=0.3)
        self.tour("filetage", c + ax * 0.0075, ax, [(0, 3.0), (5.0, 3.0), (5.6, 2.4)], 10)

    def tube(self, mat, chemin, r, n=10, anneaux=0, relief=0.0):
        """Tube le long d'une polyligne (mm Blender-mètres déjà convertis). anneaux : gaine annelée."""
        pts = [Vector(p) for p in chemin]
        bm = bmesh.new()
        ref = Vector((0.13, 0.31, 0.94))
        prec = None
        lignes = []
        for i, p in enumerate(pts):
            t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            u = (ref - t * ref.dot(t)).normalized() if prec is None else (prec - t * prec.dot(t)).normalized()
            prec = u
            w = t.cross(u)
            rr = r + (relief if anneaux and i % 2 else 0.0)
            lignes.append([bm.verts.new(p + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * rr / 1000) for k in range(n)])
        for a, b in zip(lignes, lignes[1:]):
            for k in range(n):
                bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
        bm.faces.new(lignes[0][::-1])
        bm.faces.new(lignes[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._ajoute(bm, mat)

    def objet(self, coll, mats):
        me = bpy.data.meshes.new(self.nom)
        bmesh.ops.transform(self.bm, matrix=Matrix.Translation(-self.pivot), verts=self.bm.verts)
        bmesh.ops.dissolve_degenerate(self.bm, dist=1e-6, edges=self.bm.edges)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in mats:
            me.materials.append(m)
        par_sommet = np.zeros(len(me.vertices), np.int32)
        for f in me.polygons:
            par_sommet[list(f.vertices)] = f.material_index
        val = [MATIERES[n] for n in ORDRE]
        coul = np.array([[*lin(v[0]), 1.0] for v in val], np.float32)[par_sommet]
        rm = np.array([[v[1], v[2]] for v in val], np.float32)[par_sommet]
        me.color_attributes.new("Couleur", "FLOAT_COLOR", "POINT").data.foreach_set("color", coul.ravel())
        me.attributes.new("_MATIERE", "FLOAT2", "POINT").data.foreach_set("vector", rm.ravel())
        ob = bpy.data.objects.new(self.nom, me)
        ob.location = self.pivot
        coll.objects.link(ob)
        bpy.context.view_layer.objects.active = ob
        for o in bpy.context.selected_objects:
            o.select_set(False)
        ob.select_set(True)
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38))
        mod = ob.modifiers.new("Normales", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
        mod.weight = 60
        bpy.ops.object.modifier_apply(modifier=mod.name)
        return ob


def arc(c, r, a0, a1, n=8):
    return [G.polaire(c, r, a0 + (a1 - a0) * i / n) for i in range(n + 1)]


def bezier(p, n):
    out = []
    for i in range(n + 1):
        t = i / n
        q = [Vector(v) for v in p]
        while len(q) > 1:
            q = [a.lerp(b, t) for a, b in zip(q, q[1:])]
        out.append(q[0])
    return out


# ── Bâti ─────────────────────────────────────────────────────────────────────────────────────
def bati(ferme):
    p = Piece("PRESSE_BATI")
    A, B = G.A, G.B
    for s in (-284.0, 39.0):  # deux traverses au sol, embouts plastique
        p.boite("metal_noir", (-112, 112), (s - 32, s + 32), (-115, -70), 2.5)
        for c in (-1, 1):
            a, b = sorted((c * 110, c * 121))
            p.boite("plastique", (a, b), (s - 34, s + 34), (-115, -67), 3.0)
    for c in (-1, 1):  # longerons sous le plateau
        a, b = sorted((c * 44, c * 48))
        p.boite("metal_noir", (a, b), (-344, 78), (-84, -46), 0.8, 1)
    p.boite("metal_noir", (-48, 48), (-150, 78), (-50, -46), 0.6, 1)
    p.boite("metal_noir", (-46, 46), (-338, -150), (-84, -80), 0.6, 1)

    # Flasques : tôle pliée, bord arrière incliné, sommet arrondi autour du pivot du levier.
    contour = (
        [(-347, -84), (-347, -64)]
        + arc(A, 25, 172, 20, 8)
        + [(-258, 150), (-247, 100), (-236, 52), (-224, 18), (-208, -8), (-199.6, -30), (-199.6, -84)]
    )
    for c in (-1, 1):
        a, b = sorted((c * 48, c * 52))
        p.profil("metal_noir", contour, a, b, 0.9, 1)
        # Fentes d'aération obliques
        for cs, ch in [(-291, 96), (-289, 62), (-287, 26), (-286, -12)]:
            for ds in (0, 23):
                if ds and ch > 80:
                    continue
                u = Vector((0, -math.sin(math.radians(38)), math.cos(math.radians(38))))
                m = P(c * 52.15, cs + ds, ch - ds * 0.25)
                bm = bmesh.new()
                lar = Vector((0, u.z, -u.y)) * 0.0022
                q = [m - u * 0.008 - lar, m + u * 0.008 - lar, m + u * 0.008 + lar, m - u * 0.008 + lar]
                vs = [bm.verts.new(v) for v in (q if c > 0 else q[::-1])]
                bm.faces.new(vs)
                bm.normal_update()
                if bm.faces[:][0].normal.x * c < 0:
                    bmesh.ops.reverse_faces(bm, faces=bm.faces)
                p._ajoute(bm, "vide")
        p.boulon(c * 52, *A, c, 11.5, 6)
        p.boulon(c * 52, *B, c, 11.0, 6)
        p.boulon(c * 52, -232.8, 2.2, c, 6.5, 3)
        p.boulon(c * 52, -332.5, -65, c, 9.5, 5)
        for cs, ch in ((-326, 8), (-322, -18)):
            p.tour("chrome", P(c * 52, cs, ch), (c, 0, 0), [(0, 3.4), (1.6, 3.0), (2.2, 0)], 12)
    # Axes et entretoises entre flasques
    p.cylindre("chrome", P(-48, *A), P(48, *A), 6.0)
    p.cylindre("filetage", P(-48, *B), P(48, *B), 7.0)
    p.cylindre("etiquette_claire", P(-48, -232.8, 2.2), P(48, -232.8, 2.2), 5.2)
    p.cylindre("etiquette_claire", P(-48, -332.5, -65), P(48, -332.5, -65), 7.5)

    # Boîtier de commande : coque moulée, dessus incliné de 17° vers l'opérateur.
    prof = [
        (-300, 14), (-296, 110), (-291, 203), (-298, 207), (-376, 231), (-396, 229), (-406, 214),
        (-407, 190), (-404, 166), (-397, 140), (-388, 107), (-375, 73), (-356, 42), (-337, 20), (-318, 12),
    ]
    p.profil("plastique", prof, -64, 64, 9.0, 3, 12.0)
    # Joue métallique entre boîtier et flasques
    p.profil("metal_noir", [(-344, -60), (-287, 200), (-283, 200), (-339, -60)], -58, 58, 0.8, 1)
    # Cadre de l'afficheur (l'écran est un objet séparé, à texture animée)
    n = Vector((0, -math.sin(math.radians(17)), math.cos(math.radians(17))))
    t = Vector((0, -math.cos(math.radians(17)), -math.sin(math.radians(17))))
    c0 = P(0, -342, 220.4)
    bm = bmesh.new()
    for z, (dx, dt) in enumerate(((47, 37), (45.5, 35.5))):
        for sx, st in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            bm.verts.new(c0 + Vector((sx * dx, 0, 0)) / 1000 + t * st * dt / 1000 + n * (0.0 + 2.2 * z) / 1000)
    bm.verts.ensure_lookup_table()
    v = bm.verts
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((v[i], v[j], v[4 + j], v[4 + i]))
    bm.faces.new((v[4], v[5], v[6], v[7]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    p._ajoute(bm, "ecran", 0.6, 1)
    # Interrupteur rouge à bascule et plaque signalétique (côté droit)
    p.boite("vide", (63.5, 66), (-371, -345), (84, 124), 1.0, 1)
    p.boite("rouge", (65, 69), (-367, -349), (88, 120), 1.6, 2)
    p.boite("etiquette_claire", (63.8, 64.4), (-376, -340), (140, 180), 0.2, 1)
    # Prise de la gaine (côté gauche)
    p.tour("plastique", P(-62, -352, 100), (-1, 0, 0), [(0, 13), (8, 13), (10, 11), (16, 10), (18, 8)], 20)
    p.tour("chrome", P(-63, -340, 64), (-1, 0, 0), [(0, 7), (3, 7), (4, 5), (4.1, 0)], 16)
    # Cordon d'alimentation : presse-étoupe, puis boucle vers l'arrière et la table
    p.tour("plastique", P(18, -352, 38), (0, 0.8, -0.6), [(0, 10), (10, 10), (12, 7.5), (22, 6.5)], 16)
    chem = bezier([P(18, -369, 25), P(18, -430, -20), P(12, -470, -90), P(-10, -486, -111.5), P(-70, -520, -111.5), P(-150, -560, -111.5), P(-190, -700, -111.5), P(-160, -900, -111.5)], 34)
    p.tube("caoutchouc", chem, 3.6, 8)
    return p


def plateau_bas():
    p = Piece("PRESSE_PLATEAU_BAS")
    d = G.PLATEAU / 2
    p.boite("metal_noir", (-d, d), (-d, d), (-47, -13), 1.6, 2, arrondi=3.5, sans="haut")
    p.boite("mousse", (-d + 1.5, d - 1.5), (-d + 1.5, d - 1.5), (-13, 0), 2.2, 3, arrondi=5, sans="bas")
    # Poignée en U
    y0, yh = d, (-41, -19)
    ext = [(-68, y0 - 1), (-60, y0 + 30), (-52, y0 + 38), (52, y0 + 38), (60, y0 + 30), (68, y0 - 1)]
    inn = [(50, y0 - 1), (44, y0 + 17), (39, y0 + 21), (-39, y0 + 21), (-44, y0 + 17), (-50, y0 - 1)]
    bm = bmesh.new()
    bas = [bm.verts.new(P(x, s, yh[0])) for x, s in ext + inn]
    haut = [bm.verts.new(P(x, s, yh[1])) for x, s in ext + inn]
    m = len(ext)
    for i in range(m - 1):
        a, b, c, e = i, i + 1, 2 * m - 2 - i, 2 * m - 1 - i
        bm.faces.new((bas[a], bas[b], bas[c], bas[e]))
        bm.faces.new((haut[e], haut[c], haut[b], haut[a]))
    n = 2 * m
    for i in range(n):
        j = (i + 1) % n
        if i in (m - 1, n - 1):
            continue
        bm.faces.new((bas[i], haut[i], haut[j], bas[j]))
    bm.faces.new((bas[m - 1], bas[m], haut[m], haut[m - 1]))
    bm.faces.new((bas[n - 1], bas[0], haut[0], haut[n - 1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    p._ajoute(bm, "plastique", 4.0, 3, 25)
    return p


def plateau_haut(ferme):
    p = Piece("PRESSE_PLATEAU_HAUT", (0, *G.B))
    d = G.PLATEAU / 2 - 2
    p.boite("teflon", (-d, d), (-d, d), (0, 8), 1.2, 2, arrondi=9, sans="haut")
    # Coque : flanc droit puis large chanfrein arrondi
    bm = bmesh.new()
    e = 193.5
    niveaux = [(6, e), (34, e), (40, e - 1.2), (45, e - 4.2), (48, e - 9)]
    anneaux = []
    for h, r in niveaux:
        an = []
        rc = 20.0 - (e - r) * 0.4
        for cx, cs, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
            for k in range(6):
                a = math.radians(a0 + 90 * k / 5)
                an.append(bm.verts.new(P(cx * (r - rc) + rc * math.cos(a), cs * (r - rc) + rc * math.sin(a), h)))
        anneaux.append(an)
    for a, b in zip(anneaux, anneaux[1:]):
        for i in range(len(a)):
            j = (i + 1) % len(a)
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(anneaux[-1])  # dessous ouvert : fermé par la plaque chauffante
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    p._ajoute(bm, "metal_dessus")
    for cx in (-1, 1):  # butées de coin
        for cs in (-1, 1):
            p.tour("caoutchouc", P(cx * 173, cs * 173, 47.5), (0, 0, 1), [(0, 7.5), (6, 6.8), (8.5, 5), (9.2, 0)], 14)
    # Platine de fixation, vis, bride de la vis de pression
    p.boite("metal_noir", (-62, 62), (-74, 66), (48, 52), 1.0, 2, arrondi=8, sans="bas")
    for cx in (-50, 50):
        for cs in (-61, 53):
            p.vis_dessus(cx, cs, 52)
    kx = G.K[0]
    p.tour("acier_brosse", P(0, kx, 52), (0, 0, 1), [(0, 30), (12, 30), (13.5, 28.5), (13.6, 12)], 32)
    for cx in (-1, 1):  # colonnes de guidage
        p.cylindre("chrome", P(cx * 22, -62, 52), P(cx * 22, -62, 88), 5.0)
    # Bras : deux flasques, de la charnière à la vis de pression
    B = G.B
    bras = (
        arc(B, 17, 200, 350, 7)
        + [(-243, 70), (-226, 86), (-206, 88.5)]
        + arc((K_ := G.K[0] + 4, 104), 15.5, -90, 90, 8)
        + [(-225, 119.5), (-250, 113), (-272, 92), (-286, 66)]
    )
    for c in (-1, 1):
        a, b = sorted((c * 31, c * 35.5))
        p.profil("metal_noir", bras, a, b, 0.9, 1)
    p.boite("metal_noir", (-31, 31), (kx - 15, kx + 15), (91, 117), 2.0, 2)  # traverse filetée
    p.boite("metal_noir", (-31, 31), (-232, -206), (92, 96), 0.6, 1)
    # Électro-aimant, sous le disque du levier
    p.boite("metal_noir", (-31, 31), (-176, -98), (89, 93), 0.6, 1)
    p.tour("acier_brosse", P(0, -137, 93), (0, 0, 1), [(0, 29), (18.5, 29), (20, 27.5), (20, 13), (19, 12.5), (19, 0)], 32)
    # Axe de biellette
    p.cylindre("chrome", P(-46, *ferme["E"]), P(46, *ferme["E"]), 6.0)
    p.cylindre("filetage", P(-36, *B), P(36, *B), 9.0)
    # Presse-étoupe de la gaine
    p.tour("plastique", P(-100, -124, 47), (0.0, 0.5, 0.86), [(0, 12), (7, 12), (9, 9.5), (18, 8.6)], 18)
    return p


def molette():
    k = G.K[0]
    p = Piece("PRESSE_MOLETTE", (0, k, 104))
    prof = [(0, 5.4)]
    z = 0.0
    while z < 72:  # filetage : anneaux serrés
        prof += [(z + 1.8, 6.6), (z + 3.6, 5.4)]
        z += 3.6
    p.tour("filetage", P(0, k, 65), (0, 0, 1), prof, 12)
    p.tour("chrome", P(0, k, 117), (0, 0, 1), [(0, 11), (7, 11), (8.5, 9.5), (8.6, 0)], 20)

    def etoile(a, r):
        return r * (1 + 0.075 * math.cos(7 * a)) if r > 20 else r

    corps = [(0, 14), (5, 15), (8, 28), (11, 31), (21, 31), (24.5, 28.5), (25.5, 24), (24.2, 19), (24.2, 0)]
    p.tour("plastique", P(0, k, 126), (0, 0, 1), corps, 56, rayon=etoile)
    return p


def levier(f):
    p = Piece("PRESSE_LEVIER", (0, *G.A))
    A, D = G.A, f["D"]
    a1, a2 = f["levier"], f["levier"] + G.COUDE
    dirh = (math.cos(math.radians(a2)), math.sin(math.radians(a2)))
    norm = (-dirh[1], dirh[0])
    r = 14.0

    def pt(t, o):  # t le long de la branche de la poignée depuis D, o en travers
        return (D[0] + dirh[0] * t + norm[0] * o, D[1] + dirh[1] * t + norm[1] * o)

    # Partie basse + âme : A → D → 105 mm au-delà
    n1 = (-math.sin(math.radians(a1)), math.cos(math.radians(a1)))
    contour = arc(A, r, a1 + 90, a1 + 270, 8) + [(D[0] - n1[0] * r + 3, D[1] - n1[1] * r), pt(105, -r), pt(105, r), (D[0] + n1[0] * r - 3, D[1] + n1[1] * r)]
    for c in (-1, 1):
        a, b = sorted((c * 37.5, c * 42.5))
        p.profil("metal_noir", contour, a, b, 0.9, 1)
    # Branches : évasement puis partie droite (feuillard plié)
    prof = [(103, 40), (106, 40.5), (112, 42.5), (160, 58.5), (166, 60), (172, 60.2), (200, 60.2)]
    for c in (-1, 1):
        bm = bmesh.new()
        lignes = []
        for t, x in prof:
            lignes.append([bm.verts.new(P(c * (x + dx), *pt(t, o))) for dx, o in ((-2.5, -r), (2.5, -r), (2.5, r), (-2.5, r))])
        for u, v in zip(lignes, lignes[1:]):
            for k in range(4):
                bm.faces.new((u[k], u[(k + 1) % 4], v[(k + 1) % 4], v[k]))
        bm.faces.new(lignes[0][::-1])
        bm.faces.new(lignes[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        p._ajoute(bm, "metal_noir", 0.8, 1, 35)
        x0, x1 = sorted((c * 57.7, c * 62.7))
        bout = [pt(199, -r)] + arc(pt(338, 0), r, a2 - 90, a2 + 90, 8) + [pt(199, r)]
        p.profil("metal_noir", bout, x0, x1, 0.8, 1)
        p.tour("chrome", P(c * 62.6, *pt(338, 0)), (c, 0, 0), [(0, 6), (3, 6), (4.2, 4.6), (4.3, 0)], 16)
    # Âme entre les flasques (tôle), côté dos
    q = [pt(14, 6), pt(104, 6), pt(104, 9.5), pt(14, 9.5)]
    p.profil("metal_noir", q, -38, 38, 0.6, 1)
    # Disque magnétique brossé, face au plateau
    c = P(0, *pt(33, 6))
    ax = Vector((0, norm[0], -norm[1]))
    p.tour("acier_brosse", c, ax, [(0, 31), (11.5, 31), (13, 29.5), (13.01, 6), (11, 5.4), (11, 0)], 40)
    p.tour("metal_noir", P(0, *pt(33, 9.5)), -ax, [(0, 8), (6, 7.4), (9, 5), (9.6, 0)], 16)
    # Étiquette jaune du dos
    q = [pt(58, 9.5), pt(82, 9.5), pt(82, 9.9), pt(58, 9.9)]
    p.profil("etiquette", q, -33, 33, 0, 1)
    # Axes et boulons en D
    p.cylindre("chrome", P(-46, *D), P(46, *D), 6.0)
    # Poignée : manchon à quatre creux pour les doigts
    long = 118.0

    def manchon(t):
        u = t / long
        creux = 1.9 * math.sin(4 * math.pi * u) ** 2 if 0.06 < u < 0.94 else 0
        return 14.2 - creux

    prf = [(0, 11.5), (1.5, 13.6)] + [(t, manchon(t)) for t in np.linspace(3, long - 3, 34)] + [(long - 1.5, 13.6), (long, 11.5)]
    p.tour("caoutchouc", P(-long / 2, *pt(338, 0)), (1, 0, 0), prf, 22)
    return p


def biellettes(f):
    p = Piece("PRESSE_BIELLETTES", (0, *f["E"]))
    E, D = f["E"], f["D"]
    a = math.degrees(math.atan2(D[1] - E[1], D[0] - E[0]))
    contour = arc(E, 14, a + 90, a + 270, 8) + arc(D, 14, a - 90, a + 90, 8)
    for c in (-1, 1):
        x0, x1 = sorted((c * 43.2, c * 47.8))
        p.profil("metal_noir", contour, x0, x1, 0.9, 1)
        p.boulon(c * 47.8, *E, c, 11.0, 5)
        p.boulon(c * 47.8, *D, c, 11.0, 5)
    return p


def chemin_gaine(ouverture):
    """Gaine annelée : part du boîtier, suit le plateau. Même nombre de points à toute ouverture."""
    def tourne(x, s, h):
        q = G.polaire(G.B, math.hypot(s - G.B[0], h - G.B[1]), math.degrees(math.atan2(h - G.B[1], s - G.B[0])) + ouverture)
        return P(x, *q)

    depart = P(-79, -352, 100)
    fin, avant = tourne(-100, -133, 63), tourne(-100, -168, 116)
    k = ouverture / G.OUVERTURE_MAX
    creux = tourne(-104, -226, 60)
    bas = P(-112, -300, 44 + 6 * k)
    return bezier([depart, P(-118, -356, 100), P(-124, -338, 30), bas, bas, creux, avant, avant, fin], 84)


def gaine():
    p = Piece("PRESSE_GAINE")
    p.tube("caoutchouc", chemin_gaine(0), 7.4, 9, anneaux=1, relief=1.6)
    return p


def afficheur():
    n = Vector((0, -math.sin(math.radians(17)), math.cos(math.radians(17))))
    t = Vector((0, -math.cos(math.radians(17)), -math.sin(math.radians(17))))
    c0 = P(0, -342, 220.4) + n * 0.0026
    me = bpy.data.meshes.new("PRESSE_AFFICHEUR")
    vs = [c0 + Vector((x, 0, 0)) / 1000 + t * y / 1000 for x, y in ((-42, 32), (42, 32), (42, -32), (-42, -32))]
    me.from_pydata([v - c0 for v in vs], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name="UV")
    for i, c in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[i].uv = c
    ob = bpy.data.objects.new("PRESSE_AFFICHEUR", me)
    ob.location = c0
    return ob


# ── Matières et précalcul ────────────────────────────────────────────────────────────────────
def lin(c):
    c = c.lstrip("#")
    v = np.array([int(c[i : i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def materiaux():
    """Une matière de précalcul par nature : grain de rugosité (V) et de couleur (B), 0,5 = neutre."""
    mats = []
    for nom, (_, rug, _met, grain) in MATIERES.items():
        m = bpy.data.materials.new("bake_" + nom)
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        sortie = nt.nodes.new("ShaderNodeOutputMaterial")
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        em = nt.nodes.new("ShaderNodeEmission")
        em.name = "EMISSION"
        nt.links.new(em.outputs[0], sortie.inputs[0])

        def bruit(echelle, detail):
            n = nt.nodes.new("ShaderNodeTexNoise")
            n.inputs["Scale"].default_value, n.inputs["Detail"].default_value = echelle, detail
            nt.links.new(geo.outputs["Position"], n.inputs["Vector"])
            return n.outputs["Fac"]

        def plage(src, amplitude):
            r = nt.nodes.new("ShaderNodeMapRange")
            nt.links.new(src, r.inputs["Value"])
            r.inputs["From Min"].default_value, r.inputs["From Max"].default_value = 0.3, 0.7
            r.inputs["To Min"].default_value, r.inputs["To Max"].default_value = 0.5 - amplitude, 0.5 + amplitude
            return r.outputs[0]

        mousse = nom == "mousse"
        comb = nt.nodes.new("ShaderNodeCombineColor")
        comb.name = "GRAIN"
        nt.links.new(plage(bruit(13, 6), min(0.5 * grain / rug, 0.2)), comb.inputs[1])
        nt.links.new(plage(bruit(430 if mousse else 18, 3 if mousse else 5), 0.2 if mousse else 0.045), comb.inputs[2])
        img = nt.nodes.new("ShaderNodeTexImage")
        img.name = "CIBLE"
        nt.nodes.active = img
        mats.append(m)
    return mats


def precalcul(pieces, mats, groupes):
    """Cuit masque, grain et occlusion sans marge, puis dilate le tout : aucune pièce ne déborde."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = False
    scene.render.bake.margin = 0
    scene.render.bake.use_clear = False
    bpy.context.view_layer.update()

    def cuit(nom, lots, genre, ech):
        im = bpy.data.images.new(nom, PX, PX, alpha=False, float_buffer=True)
        im.colorspace_settings.name = "Non-Color"
        scene.cycles.samples = ech
        for m in mats:
            m.node_tree.nodes["CIBLE"].image = im
        for lot in lots:
            for o in pieces:
                o.hide_render = o not in lot
                o.select_set(o in lot)
            bpy.context.view_layer.objects.active = lot[0]
            bpy.ops.object.bake(type=genre)
        for o in pieces:
            o.hide_render = False
        return tableau(im)[..., :3].copy()

    def emission(src):
        for m in mats:
            nt = m.node_tree
            e = nt.nodes["EMISSION"].inputs["Color"]
            for lk in list(e.links):
                nt.links.remove(lk)
            if src:
                nt.links.new(nt.nodes[src].outputs[0], e)
            else:
                e.default_value = (1, 1, 1, 1)

    emission(None)
    masque = cuit("masque", [pieces], "EMIT", 1)[..., 0] > 0.5
    emission("GRAIN")
    grain = cuit("grain", [pieces], "EMIT", 1)
    w = bpy.data.worlds.new("W")
    scene.world = w
    w.light_settings.distance = 0.16
    # Occlusion : chaque groupe rigide seul, sinon le plateau fermé noircirait le tapis
    ao = cuit("ao", groupes, "AO", ECH)[..., 0]
    tex = np.dstack([np.clip(ao, 0, 1) ** 0.9, grain[..., 1], grain[..., 2]])
    tex[~masque] = 0
    plein = masque.copy()
    for _ in range(12):  # dilatation par la moyenne des voisins déjà remplis
        s, c = np.zeros_like(tex), np.zeros(plein.shape)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            v = np.roll(plein, (dy, dx), (0, 1))
            s += np.roll(tex, (dy, dx), (0, 1)) * v[..., None]
            c += v
        n = (~plein) & (c > 0)
        tex[n] = s[n] / c[n][:, None]
        plein |= n
    tex[~plein] = (1, 0.5, 0.5)
    print(f"atlas : {masque.mean() * 100:.0f} % utilisés", flush=True)
    return tex


def tableau(im):
    a = np.empty(PX * PX * 4, np.float32)
    im.pixels.foreach_get(a)
    return a.reshape(PX, PX, 4)


def principal():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    coll = bpy.data.collections.new("PRESSE")
    scene.collection.children.link(coll)
    mats = materiaux()
    f = G.embiellage(0)

    obj = {}
    for p in (bati(f), plateau_bas(), plateau_haut(f), molette(), levier(f), biellettes(f), gaine()):
        obj[p.nom] = p.objet(coll, mats)
    ecran = afficheur()
    coll.objects.link(ecran)

    pieces = list(obj.values())
    # Un seul dépliage pour toute la machine
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in pieces:
        o.data.uv_layers.new(name="UV")
        o.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0, area_weight=0.0, correct_aspect=False, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, margin_method="ADD", margin=0.0022, shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")

    groupes = [
        [obj["PRESSE_BATI"], obj["PRESSE_PLATEAU_BAS"]],
        [obj["PRESSE_PLATEAU_HAUT"], obj["PRESSE_MOLETTE"]],
        [obj["PRESSE_LEVIER"]],
        [obj["PRESSE_BIELLETTES"]],
        [obj["PRESSE_GAINE"]],
    ]
    tex = precalcul(pieces, mats, groupes)
    im = bpy.data.images.new("presse_grain", PX, PX, alpha=False)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(np.dstack([tex, np.ones(tex.shape[:2])]).astype(np.float32).ravel())
    im.filepath_raw = os.path.join(TEX, "presse_grain.png")
    im.file_format = "PNG"
    im.save()

    # Matière finale unique. Pour Blender, couleur et rugosité sont relues des attributs.
    m = bpy.data.materials.new("PRESSE")
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    to = nt.nodes.new("ShaderNodeTexImage")
    to.image = bpy.data.images.load(os.path.join(TEX, "presse_grain.png"))
    to.image.colorspace_settings.name = "Non-Color"
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(to.outputs[0], sep.inputs[0])
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Couleur"
    nt.links.new(vc.outputs[0], bsdf.inputs["Base Color"])
    at = nt.nodes.new("ShaderNodeAttribute")
    at.attribute_name = "_MATIERE"
    sx = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(at.outputs["Vector"], sx.inputs[0])
    nt.links.new(sx.outputs[0], bsdf.inputs["Roughness"])
    nt.links.new(sx.outputs[1], bsdf.inputs["Metallic"])
    grp = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
    grp.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    gn = nt.nodes.new("ShaderNodeGroup")
    gn.node_tree = grp
    nt.links.new(sep.outputs[0], gn.inputs["Occlusion"])
    me_ecran = bpy.data.materials.new("PRESSE_ECRAN")
    me_ecran.use_nodes = True
    b2 = me_ecran.node_tree.nodes["Principled BSDF"]
    b2.inputs["Base Color"].default_value = (0.004, 0.005, 0.006, 1)
    b2.inputs["Roughness"].default_value = 0.15
    ecran.data.materials.append(me_ecran)
    for o in pieces:
        o.data.materials.clear()
        o.data.materials.append(m)
        o.data.polygons.foreach_set("material_index", np.zeros(len(o.data.polygons), np.int32))

    # Gaine ouverte : cible de morphing
    g = obj["PRESSE_GAINE"]
    g.shape_key_add(name="Basis")
    sk = g.shape_key_add(name="OUVERTE")
    pf, po = chemin_gaine(0), chemin_gaine(G.OUVERTURE_MAX)
    co = np.empty(len(g.data.vertices) * 3)
    g.data.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3) + np.array(g.location)
    A0 = np.array([tuple(v) for v in pf])
    A1 = np.array([tuple(v) for v in po])
    i = np.argmin(((co[:, None, :] - A0[None]) ** 2).sum(-1), axis=1)
    sk.data.foreach_set("co", (co - A0[i] + A1[i] - np.array(g.location)).ravel())

    # Hiérarchie
    racine = bpy.data.objects.new("PRESSE", None)
    coll.objects.link(racine)
    for o in [*pieces, ecran]:
        o.parent = racine
    mol, ph = obj["PRESSE_MOLETTE"], obj["PRESSE_PLATEAU_HAUT"]
    mol.parent = ph
    mol.location = mol.location - ph.location
    tri = {}
    for o in [*pieces, ecran]:
        o.data.calc_loop_triangles()
        tri[o.name] = len(o.data.loop_triangles)
    print("TRIANGLES", tri, sum(tri.values()), flush=True)

    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in [racine, *pieces, ecran]:
        o.select_set(True)
    glb = os.path.join(OUT, "elembo-presse-source.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb, export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
        export_morph=True, export_morph_normal=False, export_try_sparse_sk=False, export_animations=False, export_image_format="AUTO",
        export_attributes=True, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
    )
    reperes = {
        "hauteur_tapis_m": G.HAUTEUR_TAPIS / 1000, "plateau_m": G.PLATEAU / 1000, "ouverture_max_deg": G.OUVERTURE_MAX,
        "A": G.A, "B": G.B, "AD": G.AD, "DE": G.DE, "BE": G.BE, "angle_be_ferme_deg": G.ANGLE_BE_FERME,
        "coude_deg": G.COUDE, "triangles": tri,
    }
    with open(os.path.join(OUT, "reperes.json"), "w") as fh:
        json.dump(reperes, fh, indent=2, ensure_ascii=False)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "elembo-presse.blend"), relative_remap=True)
    print("GLB", os.path.getsize(glb) // 1024, "Ko", flush=True)


if __name__ == "__main__":
    principal()
