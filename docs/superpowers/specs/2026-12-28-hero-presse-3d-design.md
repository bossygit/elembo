# Hero 3D « De l'idée au textile » — conception

Date : 2026-12-28 · Branche : `feature/hero-presse-3d` · Statut : réalisé, en attente de relecture

## Intention

À l'arrivée sur l'accueil, on doit voir une presse thermique réaliste en action, comprendre
qu'Elembo imprime vraiment des t-shirts, et découvrir plusieurs créations à la suite. La scène
est une vraie scène Three.js, pas une vidéo ni une suite d'images.

**Ne pas faire** : cartoon, effets futuristes, lumières agressives, motif « flottant » devant le
textile, logo de marque tierce, mécanisme inventé.

**Hors périmètre** : commandes, paiements, partenaires, Supabase, hub-crm, déploiement.

## Ce que l'audit a établi

| Sujet | Constat |
|---|---|
| Rendu | `three` 0.186, `@react-three/fiber` 9, `drei` 10, `gsap` 3.15 déjà présents : rien à installer |
| T-shirt | `elembo-tshirt.glb`, cinq zones, 40 600 triangles, 2,47 Mo ; une seule forme : **portée** (18 cm de volume) |
| Procédé | Transfert **DTF** (« film imprimé puis pressé à chaud »), devant 21 × 30 cm, haut à 7 cm sous le col |
| Hero actuel | Composant serveur, quatre photos ; liens `/personnalisation`, `#collections`, `/univers/cadeaux` ; l'accueil **tutoie** |

## La presse

Réponses de l'atelier : machine **à coquille**, **noire**. Avec 220 V, 1 250 W et 15 × 15 pouces, le
seul modèle VEVOR trouvé qui réunit tout est la TL3838-1 (ouverture magnétique). C'est une
**déduction** : une photo de la machine de l'atelier la confirmera ou corrigera des détails.

Les cotes viennent de la vue de profil du fabricant, corrigée de la perspective. Repère : `s` vers
l'avant depuis le centre du plateau, `h` au-dessus du tapis, en mm.

| Point | Rôle | Fermé (s, h) |
|---|---|---|
| A | pivot du levier | −295, 176 |
| B | charnière du plateau chauffant | −273, 43 |
| D | coude du levier, tête de biellette | calculé |
| E | biellette sur le bras du plateau | −61,5, 96 |
| K | axe de la vis de pression | −9, 104 |

AD = 130,3 mm, DE = 117,4 mm, BE = 218 mm, coude du levier 24,7°. Contrôles : à 0°, la genouillère
A-D-E est à 0,44 mm de son allongement maximal (elle se verrouille juste avant le point mort), la
poignée est horizontale et le disque du levier touche l'électro-aimant ; à 35°, on retrouve la photo. **Le plateau pivote sur sa charnière ;
le levier et les biellettes s'en déduisent par le calcul**, jamais par des clés d'animation séparées.

Pièces indépendantes : `PRESSE_BATI`, `PRESSE_PLATEAU_BAS`, `PRESSE_PLATEAU_HAUT` (pivot B),
`PRESSE_LEVIER` (pivot A), `PRESSE_BIELLETTES` (pivot E), `PRESSE_MOLETTE`, `PRESSE_GAINE`,
`PRESSE_AFFICHEUR`. Aucun logo VEVOR sur le modèle.

## Évolution du t-shirt (documentée avant réalisation)

**Pourquoi.** Le modèle n'existe que porté. Posé tel quel sur un plateau de 38 cm, il traverserait
la machine. Il lui faut des formes supplémentaires.

**Ce qui est fait.** Un script part du `.blend` existant et produit un **fichier dérivé** réservé au
Hero : même coupe, mêmes coutures, même atlas de tissu, mêmes coordonnées de la zone avant. On
n'ajoute que des déformations (cibles de morphing) issues d'une simulation de tissu : arrivée, pose
sur le plateau, levée, présentation. Les zones dos, manches et col, jamais imprimées ici, ne sont
pas embarquées ; l'épaisseur intérieure n'est gardée qu'aux ouvertures.

**Ce qui ne change pas.** `public/models/elembo-tshirt/elembo-tshirt.glb`, le catalogue, le
configurateur, le studio et les fichiers de production.

**Placement du motif.** Coordonnées de la zone avant du catalogue (`getPrintArea(…, 'front', 'dtf')`) :
ce que montre le Hero est ce que l'atelier imprime.

## Déroulé d'un cycle (14 s)

| État | Durée | Ce qu'on voit |
|---|---|---|
| Arrivée | 0 – 2,4 | Le t-shirt vierge entre par la gauche, se pose, les pans retombent |
| Positionnement | 2,4 – 4,0 | Le film descend, s'aligne sur la poitrine |
| Pressage | 4,0 – 8,0 | Le levier s'abaisse, le compte à rebours tourne, lueur orange, réouverture |
| Révélation | 8,0 – 9,6 | Le film se décolle en s'enroulant, le motif reste |
| Présentation | 9,6 – 13,0 | Le t-shirt avance, se lève, se tourne vers la caméra |
| Sortie | 13,0 – 14,0 | Il sort par la droite ; couleur et motif changent **hors champ** |

L'état est une **fonction pure du temps** : pas d'accumulation, donc pas de dérive. Quatre
créations : slogan noir sur blanc, illustration sur noir, logo blanc sur orange, art sur beige.

## Approches comparées

1. **Tissu simulé hors ligne, rejoué en temps réel** — retenue. Vrais plis, coût d'exécution faible,
   compatible Android milieu de gamme. Prix : relancer un script si la chorégraphie change.
2. Tissu simulé dans le navigateur : trop lourd sur mobile, résultat variable.
3. Deux formes interpolées : léger, mais le tissu « fond » d'une forme à l'autre.

## Architecture

- `src/lib/hero/` : chronologie, cinématique, film, créations, cadrage, qualité, secours — sans React,
  testés sur les vrais modèles.
- `src/components/accueil/hero/` : `AnimationHero` (affiche, états, pause) puis, dans un paquet à part,
  `SceneAtelier` et ses éléments (presse, t-shirt, film, éclairage, caméra, chargement).
- `src/components/accueil/Hero.tsx` : reste un composant serveur, contient tout le texte et les liens.
- Une seule instance de chaque modèle ; aucune allocation par image. L'horloge avance image par image,
  sans rattraper une page figée.

**Affiche et secours.** Une image fixe, photographiée dans la scène à 11,5 s, s'affiche tout de suite.
La boucle commence à cet instant, dans la même pose : le fondu ne se voit pas (écart moyen de 1 à 2
niveaux sur 255). Elle est servie à la finesse de la scène, pas à celle de l'écran : 40 Ko sur un
téléphone. L'affiche reste seule sans WebGL, en mouvement réduit, en économie de données, si un
fichier manque ou après trois pertes du contexte graphique. Un visuel absent fait seulement sauter sa
création. Un bouton met l'animation en pause (WCAG 2.2.2).

## Ce que la réalisation a précisé

- **Tissu.** 20 formes de base tirées de la simulation. Le fichier n'embarque que leurs positions :
  les normales, plus lourdes, sont recalculées au chargement par tranches de 6 ms.
- **Impression.** Le motif est mélangé au tissu dans le shader, sous l'éclairage et les plis. Le film,
  déformé comme une feuille qu'on décolle, n'a plus d'encre quand il quitte le textile.
- **Profondeur.** Près des arêtes du plateau, les deux épaisseurs du tissu se croisent de 13,5 mm au
  pire. L'envers et le plateau sont reculés d'autant dans la profondeur, sans bouger à l'écran.
- **Lumière.** Studio calculé sur place, sans image HDR. Les reflets orange sont réservés à la machine :
  sur un coton clair ou une encre noire, ils se lisaient comme des taches.
- **Cadrage.** Deux cadres (large et compact). La caméra s'approche au pressage, suit le t-shirt qui se
  lève, puis le présente. Sur ordinateur, le tissu ne passe jamais derrière la légende une fois posé.
- **Démarrage.** Cachée par l'affiche, la scène se prépare en plusieurs fois : compilation, puis une
  image par pièce ajoutée. Les visuels sont décodés hors du fil principal, sinon chacun coûterait une
  image en retard pendant l'animation.
- **Mémoire.** three garde une texture partagée qui retient chaque rendu démonté ; la scène s'en
  détache en partant.

## Mise en page et textes

- Ordinateur : texte à gauche, scène à droite sur toute la hauteur, Hero entier dans le premier écran.
  Téléphone : titre, phrase et bouton, puis la scène, au-dessus de la barre de navigation.
- Titre proposé par la demande, passé au tutoiement de l'accueil. Les trois liens et les quatre points
  de réassurance sont conservés. Le collage de photos, la pastille tournante et le surtitre cèdent la
  place à la scène ; la mention « d'illustration » est gardée.
- « Notre impression. » se réchauffe pendant que la presse est fermée : seul effet ajouté au texte.
- Le décompte de l'afficheur est accéléré et aucune température n'est donnée : la scène montre le
  principe, pas un réglage de l'atelier.
- Le beige demandé n'est pas une couleur vendue au catalogue.

## Budgets

- Texte et boutons visibles sans attendre la 3D ; LCP sous 2,5 s, CLS sous 0,1, INP sous 200 ms ;
  le téléphone pas plus lent qu'avant.
- 3D différée, ≤ 2 Mo au total ; ≤ 60 000 triangles hors passe d'ombre ; ≤ 40 appels de dessin.
- Rien ne tourne hors écran ni onglet masqué.

Contrôlés par `tests/hero*.test.ts` et `scripts/e2e/hero.mjs`. Mode d'emploi : `docs/hero-3d.md`.

## Mesures (2026-12-28)

Versions de production servies en local, `main` contre la branche, mesurées en alternance : médiane de
trois passages dans Chrome. Le téléphone simulé reçoit 1,6 Mbit/s et un processeur quatre fois plus
lent que celui du Mac.

| | Ordinateur | Tablette | Téléphone |
|---|---|---|---|
| LCP, avant → après | 0,32 → 0,42 s | 0,56 → 0,63 s | 2,25 → 1,98 s |
| CLS, après | 0,002 | 0 | 0,0001 |
| Poids de la page, avant → après | 823 → 1 920 Ko | 885 → 1 974 Ko | 875 → 1 942 Ko |
| Scène prête | 2,1 s | 3,1 s | 11,3 s |
| Images par seconde | 60 | 60 | 60 |

- Appuis sur le téléphone simulé : 32 ms en médiane, 64 ms au pire pendant l'animation, 152 ms au pire
  pendant la mise en route.
- Scène : 34 000 triangles (69 000 avec la passe d'ombre), 23 appels de dessin.
- Le poids ajouté, téléchargé après la page : 779 Ko de modèles et de visuels, 278 Ko de code, dont le
  moteur 3D (234 Ko) que `/personnalisation` utilise déjà.
- Contraste des textes au pire instant : 5,2 au minimum (seuil : 4,5).
- Autres moteurs, sur ordinateur : un cycle joué sans erreur et rendu identique dans WebKit (Safari),
  scène prête en 2,2 s, et dans Firefox, prête en 1,5 s avec un gel de 0,3 s au démarrage.
- **Non mesuré** : un vrai téléphone, Android ou iPhone. Le processeur ralenti est simulé, pas la puce
  graphique.
