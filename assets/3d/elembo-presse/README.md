# Presse thermique — modèle 3D du Hero

Presse à coquille noire, plateaux 38 × 38 cm (15 × 15 pouces), construite de façon procédurale par
`scripts/blender/elembo-presse/build.py` (Blender 4.5). Elle ne sert qu'à l'animation de l'accueil.

## Fidélité à la machine de l'atelier

Confirmé par l'atelier : machine VEVOR **à coquille**, **noire**, 220 V, 1 250 W, plateaux 12 × 15 et
15 × 15 pouces. Le seul modèle VEVOR trouvé qui réunit ces caractéristiques est la **TL3838-1**
([fiche](https://eur.vevor.com/heat-press-machine-c_11148/vevor-auto-open-heat-press-machine-15x15in-semi-automatic-magnetic-open-transfer-p_010764706192)) :
c'est une **déduction**. Les cotes viennent de la vue de profil du fabricant.

À vérifier sur une photo de la vraie machine : boîtier de commande et afficheur, électro-aimant
d'ouverture, forme de la poignée. Le plateau 12 × 15 n'est pas modélisé. Aucun logo ne figure sur le
modèle.

## Pièces et pivots

| Nœud | Pièce | Pivot |
|---|---|---|
| `PRESSE_BATI` | structure, boîtier, pieds | fixe |
| `PRESSE_PLATEAU_BAS` | plateau inférieur et son tapis | fixe |
| `PRESSE_PLATEAU_HAUT` | plateau chauffant et ses bras | charnière arrière (B) |
| `PRESSE_MOLETTE` | vis de pression | enfant du plateau chauffant |
| `PRESSE_LEVIER` | levier et poignée | axe du levier (A) |
| `PRESSE_BIELLETTES` | biellettes de la genouillère | attache sur le plateau (E) |
| `PRESSE_GAINE` | câble du plateau | forme `OUVERTE` |
| `PRESSE_AFFICHEUR` | compte à rebours | fixe |

C'est le **levier** qui est animé ; l'angle du plateau et des biellettes s'en déduit par la géométrie
du mécanisme (`src/lib/hero/presse.ts`, vérifié par `tests/heroPresse.test.ts`). Les mêmes cotes sont
dans `scripts/blender/elembo-presse/geometrie.py` et `reperes.json`.

## Régénérer

```bash
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
$BLENDER -b --factory-startup -P scripts/blender/elembo-presse/build.py -- root=$PWD px=1024 ech=48
node scripts/glb-compresser.mjs assets/3d/elembo-presse/elembo-presse-source.glb \
  public/models/elembo-hero/presse.glb --images=1024:82
npx vitest run tests/heroPresse.test.ts tests/heroModeles.test.ts
```

Une vingtaine de secondes. `elembo-presse-source.glb` (2,4 Mo) est un fichier intermédiaire, non
versionné. Après un changement visible, refaire les affiches : voir `docs/hero-3d.md`.

Aperçus (`preview-*.png`), avec Cycles :

```bash
$BLENDER -b assets/3d/elembo-presse/elembo-presse.blend -P scripts/blender/elembo-presse/rendu.py -- \
  sortie=/chemin vues=profil,trois-quarts,fermee,dos px=800 ech=48
```

`profil` reprend la caméra de la photo du fabricant, pour une comparaison directe.

## Conventions

glTF, mètres, Y vers le haut, avant de la machine vers +Z, origine au sol sous le centre du plateau,
dessus du tapis à 11,5 cm. Une seule matière : la couleur est portée par les sommets, la rugosité et le
métal par l'attribut `_MATIERE`, le grain et l'ombrage par une texture de 1 024 px.
