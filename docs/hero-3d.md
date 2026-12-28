# Hero 3D de l'accueil

La presse de l'atelier imprime quatre t-shirts l'un après l'autre, en temps réel (Three.js). Ce
document dit comment le modifier. La conception et les choix sont dans
`docs/superpowers/specs/2026-12-28-hero-presse-3d-design.md`.

![Les six étapes d'un cycle, sur ordinateur](captures/hero-3d-ordinateur.webp)

![Les mêmes étapes sur téléphone](captures/hero-3d-telephone.webp)

## Où se trouve quoi

| Besoin | Fichier |
|---|---|
| Textes, liens, boutons | `src/components/accueil/Hero.tsx` |
| Mise en page, halo du studio, fondus | `src/app/globals.css`, bloc « Hero » |
| Couleurs de t-shirt et visuels | `src/lib/hero/creations.ts` |
| Durée et enchaînement des étapes | `src/lib/hero/cycle.json` |
| Mouvement de la presse, du film, de la caméra | `src/lib/hero/mouvement.ts` |
| Cadrage sur ordinateur et sur téléphone | `src/lib/hero/cadrage.ts` |
| Quand rester sur l'image fixe | `src/lib/hero/secours.ts`, `affichage.ts` |
| Lumière, matières | `src/components/accueil/hero/Eclairage.tsx`, `materiaux.ts` |

`src/lib/hero` ne dépend ni de React ni de la scène : tout y est testé (`npx vitest run tests/hero`).

## Changer une création

1. Déposer le visuel dans `assets/hero/creations/<id>.svg`, sur fond transparent. Les textes utilisent
   les polices de `assets/banner/polices`, ou sont vectorisés. Puis `node scripts/hero/creations.mjs`.
2. Ajuster la ligne correspondante de `CREATIONS` : couleur du t-shirt, proportions du visuel.
3. Si c'est la première création, refaire les affiches et le texte alternatif de l'image dans `Hero.tsx`.

Le visuel est placé dans la zone d'impression réelle du catalogue (21 × 30 cm) : il n'y a rien à régler.

## Refaire les affiches

L'image fixe affichée avant la scène est photographiée dans la scène elle-même. À refaire après tout
changement de lumière, de cadrage, de modèle ou de première création, sinon le passage de l'une à
l'autre se voit :

```bash
npm run dev
node scripts/hero/affiches.mjs http://localhost:3000
```

Les largeurs produites sont listées dans ce script et dans `Hero.tsx` : les garder identiques. L'attribut
`sizes` y fait choisir une affiche aussi fine que la scène, pas plus : c'est elle qui fixe le temps
d'affichage de la page sur téléphone.

## Changer la durée d'une étape

Le tissu est simulé d'avance sur la chronologie de `cycle.json`. Après un changement, relancer la
simulation (Blender 4.5 et un compilateur C) :

```bash
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
PYTHON=$(ls /Applications/Blender.app/Contents/Resources/*/python/bin/python3.* | head -1)
T=$(mktemp -d)
$BLENDER -b assets/3d/elembo-tshirt/elembo-tshirt.blend -P scripts/blender/elembo-hero/extrait.py -- \
  sortie=$T/tshirt.npz root=$PWD
$PYTHON -I scripts/blender/elembo-hero/simule.py entree=$T/tshirt.npz sortie=$T/images.npz root=$PWD
$BLENDER -b --factory-startup -P scripts/blender/elembo-hero/tshirt.py -- \
  entree=$T/tshirt.npz images=$T/images.npz sortie=$T/tshirt-source.glb root=$PWD
node scripts/glb-compresser.mjs $T/tshirt-source.glb public/models/elembo-hero/tshirt.glb \
  --images=1024:70,256:82,128:82 --sans-normales-de-forme
```

Le t-shirt du configurateur (`public/models/elembo-tshirt`) n'est jamais modifié. Pour la presse, voir
`assets/3d/elembo-presse/README.md`.

## Vérifier

```bash
npx vitest run tests/hero
npm run build && npm start
HERO_URL=http://localhost:3000 HERO_CAPTURES=/chemin node scripts/e2e/hero.mjs
```

En développement, `window.__elemboHero` permet de figer la scène : mettre l'animation en pause, puis
`__elemboHero.aller(6)` (secondes) ou `await __elemboHero.creation(2)`. Cet outil n'existe pas en
production.
