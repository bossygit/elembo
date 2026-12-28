"""
Aperçus de contrôle de la presse (Cycles).

    Blender -b assets/3d/elembo-presse/elembo-presse.blend -P scripts/blender/elembo-presse/rendu.py -- \
        sortie=/chemin vues=profil,trois-quarts,face,dos,fermee [px=900] [ech=48]

« profil » reprend la caméra de la vue de profil du fabricant (position retrouvée par calibration) :
elle se compare directement à la photo.
"""

import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geometrie as G  # noqa: E402

OPT = dict(a.split("=", 1) for a in sys.argv[sys.argv.index("--") + 1 :])
SORTIE = OPT["sortie"]
PX = int(OPT.get("px", "900"))
FOND = OPT.get("fond", "clair")
os.makedirs(SORTIE, exist_ok=True)


def P(x, s, h):
    return Vector((x, -s, h + G.HAUTEUR_TAPIS)) / 1000.0


def pose(ouverture):
    f, o = G.embiellage(0), G.embiellage(ouverture)
    ob = bpy.data.objects
    # Une rotation positive de l'angle (s, h) est une rotation négative autour de X (avant = -Y).
    ob["PRESSE_PLATEAU_HAUT"].rotation_euler.x = -math.radians(ouverture)
    ob["PRESSE_LEVIER"].rotation_euler.x = -math.radians(o["levier"] - f["levier"])
    a = lambda r: math.degrees(math.atan2(r["D"][1] - r["E"][1], r["D"][0] - r["E"][0]))
    b = ob["PRESSE_BIELLETTES"]
    b.location = P(0, *o["E"])
    b.rotation_euler.x = -math.radians(a(o) - a(f))
    ob["PRESSE_GAINE"].data.shape_keys.key_blocks["OUVERTE"].value = ouverture / G.OUVERTURE_MAX


def camera(pos, cible, focale, shift=(0, 0)):
    cam = bpy.data.objects.get("CAM_RENDU")
    if not cam:
        cam = bpy.data.objects.new("CAM_RENDU", bpy.data.cameras.new("CAM_RENDU"))
        bpy.context.scene.collection.objects.link(cam)
    cam.location = pos
    cam.rotation_euler = (cible - pos).to_track_quat("-Z", "Y").to_euler()
    cam.data.sensor_width = 36
    cam.data.lens = focale
    cam.data.shift_x, cam.data.shift_y = shift
    cam.data.clip_start = 0.01
    bpy.context.scene.camera = cam


def studio():
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.samples = int(OPT.get("ech", "48"))
    sc.cycles.use_denoising = True
    sc.render.resolution_x = sc.render.resolution_y = PX
    sc.view_settings.view_transform = "Standard"
    w = bpy.data.worlds.new("Studio")
    w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    c = 1.0 if FOND == "clair" else 0.02
    bg.inputs[0].default_value = (c, c, c, 1)
    bg.inputs[1].default_value = 1.0 if FOND == "clair" else 0.6
    sc.world = w
    for nom, pos, taille, e in (
        ("cle", (-1.6, -1.7, 1.9), 1.4, 90), ("contre", (1.8, 1.0, 1.7), 1.2, 60), ("haut", (0, 0, 2.4), 1.6, 50),
    ):
        l = bpy.data.lights.new(nom, "AREA")
        l.size, l.energy = taille, e
        o = bpy.data.objects.new(nom, l)
        o.location = pos
        o.rotation_euler = (Vector((0, 0, 0.2)) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(o)


studio()
for vue in OPT.get("vues", "profil").split(","):
    ouv = 0 if vue.startswith("fermee") else (35 if vue == "profil" else G.OUVERTURE_MAX)
    pose(ouv)
    if vue == "profil":
        p = P(-2090, -60.5, 445)
        camera(p, p + Vector((1, 0, 0)), 36 * 2.090 / 0.7917, (-0.045, -0.25))
    elif vue in ("trois-quarts", "fermee"):
        camera(P(-1130, 1620, 640), P(-20, -60, 175), 62)
    elif vue in ("droite", "fermee-droite"):
        camera(P(1180, 1650, 1000), P(0, -40, 150), 62)
    elif vue == "face":
        camera(P(0, 2150, 520), P(0, 0, 200), 66)
    elif vue == "dos":
        camera(P(0, -2150, 520), P(0, 0, 200), 66)
    bpy.context.scene.render.filepath = os.path.join(SORTIE, vue + ".png")
    bpy.ops.render.render(write_still=True)
