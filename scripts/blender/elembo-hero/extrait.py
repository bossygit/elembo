"""
Lit elembo-tshirt.blend (jamais modifié) et en sort les données utiles au Hero :
surface extérieure, zones, atlas du tissu, coordonnées de la zone avant, patron à plat.

    Blender -b assets/3d/elembo-tshirt/elembo-tshirt.blend -P scripts/blender/elembo-hero/extrait.py -- sortie=/x.npz root=$PWD
"""

import json
import os
import sys

import bpy
import numpy as np

OPT = dict(a.split("=", 1) for a in sys.argv[sys.argv.index("--") + 1 :])
RECTS = {int(k): v for k, v in json.load(open(os.path.join(OPT["root"], "assets/3d/elembo-tshirt/zones.json")))["print_rects_pattern_m"].items() if k.isdigit()}
ZONES = {1: "TSHIRT_FRONT_PRINT", 2: "TSHIRT_BACK_PRINT", 3: "TSHIRT_LEFT_SLEEVE_PRINT", 4: "TSHIRT_RIGHT_SLEEVE_PRINT"}


def tab(coll, champ, n, k, typ=np.float32):
    a = np.empty(n * k, typ)
    coll.foreach_get(champ, a)
    return a.reshape(n, k) if k > 1 else a


corps = bpy.data.objects["TSHIRT_BODY"].data
co = tab(corps.vertices, "co", len(corps.vertices), 3, np.float32).astype(np.float64)
zone = tab(corps.attributes["zone"].data, "value", len(corps.polygons), 1, np.int32)
uv = tab(corps.uv_layers["UV_ATLAS"].data, "uv", len(corps.loops), 2)

# Solidify garde d'abord les sommets et les faces d'origine (surface extérieure).
n_ext = len(co) // 2
ext = [p for p in corps.polygons if max(p.vertices) < n_ext]
print("sommets", len(co), "extérieurs", n_ext, "faces extérieures", len(ext), "zones", {z: int(sum(zone[p.index] == z for p in ext)) for z in range(0, 6)})

# Les surfaces d'impression ont été créées face par face dans cet ordre : même index, même face.
imp = {}
for z, nom in ZONES.items():
    me = bpy.data.objects[nom].data
    imp[z] = (me, tab(me.uv_layers["UV_PRINT"].data, "uv", len(me.loops), 2), iter(me.polygons))

tris, tz, tuv, tpat, tav = [], [], [], [], []
ecart = 0.0
for p in ext:
    z = int(zone[p.index])
    li = list(p.loop_indices)
    vi = list(p.vertices)
    pat = [(np.nan, np.nan)] * len(vi)
    av = [(-1.0, -1.0)] * len(vi)
    if z in imp:
        me, u, it = imp[z]
        q = next(it)
        x0, y0, w, h = RECTS[z]
        ql = list(q.loop_indices)
        pc = np.array([me.vertices[i].co for i in q.vertices])
        ecart = max(ecart, float(np.abs(pc - co[vi]).max()))
        pat = [(x0 + u[i][0] * w, y0 + u[i][1] * h) for i in ql]
        if z == 1:
            av = [tuple(u[i]) for i in ql]
    for k in range(1, len(vi) - 1):
        t = (0, k, k + 1)
        tris.append([vi[i] for i in t])
        tz.append(z)
        tuv.append([uv[li[i]] for i in t])
        tpat.append([pat[i] for i in t])
        tav.append([av[i] for i in t])
print("écart max surface d'impression / tissu (mm)", round(ecart * 1000, 3))
c = co[:n_ext]
loc = np.stack([c[:, 0], c[:, 2], -c[:, 1]], 1)  # repère glTF : x, y haut, z avant
np.savez(OPT["sortie"], co=loc, tris=np.array(tris, np.int32), zone=np.array(tz, np.int32), uv=np.array(tuv, np.float32), patron=np.array(tpat, np.float64), avant=np.array(tav, np.float32))
print("triangles", len(tris), "étendue", np.round(loc.min(0), 3), np.round(loc.max(0), 3))
