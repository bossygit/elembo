# Hero 3D « De l'idée au textile » — conception

Date : 2026-12-28 · Branche : `feature/hero-presse-3d` · Statut : en réalisation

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

AD = 130,3 mm, DE = 117,4 mm, BE = 218 mm, coude du levier 24,7°. Contrôles : à 0°, A, D et E sont
alignés à 0,5 mm près (point mort de la genouillère), la poignée est horizontale et le disque du
levier touche l'électro-aimant ; à 35°, on retrouve la photo. **Le plateau pivote sur sa charnière ;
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
| Arrivée | 0 – 2,2 | Le t-shirt vierge entre par la gauche, se pose, les pans retombent |
| Positionnement | 2,2 – 4,0 | Le film descend, s'aligne sur la poitrine |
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

- `src/lib/hero/` : chronologie, cinématique, créations — sans Three.js, testés.
- `src/components/accueil/hero/` : scène, presse, t-shirt, film, éclairage, chargeur.
- `src/components/accueil/Hero.tsx` : reste un composant serveur, contient tout le texte et les liens.
- Une seule instance de chaque modèle ; aucune allocation par image.

**Secours.** Affiche fixe tirée de la vraie scène, au même cadrage que le premier plan animé. Elle
reste seule si : pas de WebGL, mouvement réduit, économie de données, échec de chargement, contexte
perdu. Un bouton met l'animation en pause (WCAG 2.2.2).

## Budgets

- Texte et boutons visibles sans attendre la 3D ; LCP et CLS pas pires qu'avant.
- 3D différée, ≤ 2 Mo au total ; ≤ 60 000 triangles ; ≤ 40 appels de dessin.
- Rien ne tourne hors écran ni onglet masqué.
