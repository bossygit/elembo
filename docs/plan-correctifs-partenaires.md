# Elembo Partners — correctifs avant les premières commandes réelles

**Statut : sept blocs livrés le 3 décembre 2026 sur `fix/partenaires-bloquants`. Migrations appliquées en staging et en production le 7 décembre 2026 (§8) ; code fusionné dans `main` le 24 décembre 2026. Correctifs de relecture du 24 décembre 2026 (§9) : migration appliquée en production, pas encore en staging.**
Origine : audit de sécurité et de cohérence métier du 2 décembre 2026 (commit `0ef55d0` de `main`).
Références : `docs/elembo-partners.md` (Lot 1), `docs/plan-lot-2.md` (Lot 2, affectations).

---

## 1. Objectif

Corriger, avant de confier une commande réelle à un imprimeur, les défauts qui peuvent provoquer
une perte financière ou un conflit de production :

| Priorité | Bloc | Défaut de l'audit | Objectif |
|---|---|---|---|
| P0 | 1 | Annulation sans effet sur les affectations | Commande, tâche et affectation restent synchronisées |
| P0 | 2 | Double affectation d'une banderole | Une seule affectation active par travail physique |
| P0 | 3 | Quantités falsifiables | Le travail décrit et la quantité viennent de la base |
| P0 | 4 | Mode de calcul ignoré | Forfait, m², ml, pièce, lot, heure respectés ; la base calcule le montant |
| P0 | 5 | Tarifs envoyés aux rôles non autorisés | Aucun prix négocié hors admin / finance / responsable d'atelier |
| P1 | 6 | Commande non payée affectable (point 7) | Paiement exigé, dérogation admin motivée et tracée |
| P1 | 7 | Purge d'un brouillon actif (point 10) | L'inactivité tient compte de toute l'activité du dossier |

Le point 9 de l'audit (montants lisibles par l'API) est traité dans le bloc 5 (confidentialité)
et dans le bloc 4 (prix unitaire réellement appliqué dans l'instantané).

## 2. Décision métier — point 7 (3 décembre 2026)

- **Par défaut** : une commande doit être payée (`PAYEE`, `A_PRODUIRE`, `EN_PRODUCTION`,
  `CONTROLE_QUALITE`, `PRETE`, `EN_LIVRAISON`, `LIVREE`) pour être affectée à un atelier. Le statut
  `PAYEE` n'est atteignable qu'avec un paiement confirmé (trigger existant) : c'est un critère fiable.
- **Exception** : un administrateur disposant de la permission `affectations.derogation_paiement`
  peut affecter une commande non payée, avec un **motif obligatoire**, conservé dans l'instantané
  de l'affectation (immuable) et dans le journal d'audit.

## 3. Règles de travail

- Branche dédiée `fix/partenaires-bloquants`, **un commit par bloc** : chaque bloc se retire seul
  par `git revert`.
- **Une migration par bloc**, avec son script de retour arrière dans `supabase/rollbacks/`. Une
  migration qui remplace une fonction déjà modifiée par un bloc précédent repart de la version de
  ce bloc ; son retour arrière restaure cette version.
- Chaque bloc ajoute :
  - des tests unitaires (Vitest) des règles pures et des contrôles serveur ;
  - des assertions SQL dans `supabase/tests/correctifs_partenaires.sql` (base réelle, `ROLLBACK`
    final), avec deux ateliers A et B, les rôles d'atelier `RESPONSABLE`, `PRODUCTION`, `LECTURE`
    et les rôles staff `admin`, `atelier`, `commercial`, `finance` ;
  - des tests négatifs (refus attendus) pour chaque rôle concerné.
- Validation de chaque bloc **avant** le suivant : `npx tsc --noEmit`, `npx vitest run`, migration
  appliquée sur la base **locale**, `supabase/tests/*.sql` exécutés, retour arrière rejoué puis
  migration réappliquée.
- **Interdit** sur ce chantier : toute action sur staging ou production (migration distante,
  déploiement, données), tout `push`. Ces étapes attendent une validation explicite.

## 4. Blocs

### Bloc 1 — Annulation (P0)

Règles :

1. Commande → `ANNULEE` ou `REMBOURSEMENT_A_TRAITER` (une commande payée ne s'annule qu'en
   passant par le remboursement, qui ne mène qu'à `ANNULEE`) : les propositions `PROPOSEE` sont
   annulées dans la même transaction ; une affectation `ACCEPTEE` l'est aussi tant que la
   commande n'a pas été livrée (`livree_le` nul).
2. Après livraison, une affectation acceptée est conservée (le travail est fait) : le staff la
   clôture ou l'annule lui-même.
3. Tâche → `ANNULE` : son affectation active est annulée (motif « Tâche annulée »).
4. Tâche → `TERMINE` refusée tant qu'une proposition attend la réponse de l'atelier.
5. `terminer_affectation` refuse une commande annulée (défense en profondeur).
6. L'atelier reçoit l'e-mail d'annulation (file `notifications`, comme une annulation staff).

SQL : triggers `after update of statut` sur `commandes` et `travaux_production`, garde
`before update of statut` sur `travaux_production`, `terminer_affectation` remplacée.
Serveur : les actions « statut de commande » et « modifier une tâche » notifient les affectations
annulées par la base.

### Bloc 2 — Une seule affectation par banderole (P0)

Une banderole convertie a deux voies d'affectation : l'objet `BANDEROLE` et la tâche « Impression
grand format » de sa commande. Règles :

1. Sur une commande issue d'une banderole, la tâche « Impression grand format » **ne s'affecte
   pas comme tâche** : elle s'affecte depuis la fiche banderole (qui porte support et surface).
2. Une proposition verrouille la commande (`for update`) : deux propositions simultanées sur la
   même commande sont sérialisées.
3. À l'acceptation d'une banderole, la tâche « Impression grand format » reçoit aussi l'atelier
   (et le perd à l'annulation), pour que production, coûts et filtres voient le même imprimeur.

UI : le dossier de production n'affiche pas le formulaire sur cette tâche et renvoie vers la fiche.

### Bloc 3 — Description et quantité venant de la base (P0)

1. Nouvelle fonction `description_travail(objet, commande, tâche, banderole)` : support, quantité,
   surface et libellé **lus en base** (banderole : `demandes_grand_format` ; tâche : étape et
   pièces de la commande). `proposer_affectation` l'utilise et **ignore** ces champs du formulaire.
2. Quantité de base dérivée du travail selon le mode du tarif (bloc 4). Une quantité différente
   (ou non dérivable) exige la permission `affectations.couts` **et** un motif ; la base exige le
   motif dans ce cas.

### Bloc 4 — Modes de calcul et montant calculé par la base (P0)

| Mode | Quantité de base dérivée | Montant |
|---|---|---|
| `AU_M2` | surface totale (m²) | prix du palier (quantité arrondie au supérieur) × surface, à la centaine supérieure |
| `A_LA_PIECE` | nombre de pièces | prix × pièces, à la centaine supérieure |
| `FORFAIT` | 1 | prix (jamais multiplié) |
| `AU_METRE_LINEAIRE`, `PAR_LOT`, `A_L_HEURE` | non dérivable : saisie `affectations.couts` + motif | prix × quantité (lots arrondis au supérieur), à la centaine supérieure |

La base calcule elle-même montant et prix unitaire (`montant_tarif`) pour un tarif validé ; le
serveur ne sert plus qu'à l'aperçu. L'instantané garde le **prix unitaire réellement appliqué**
(palier compris).

### Bloc 5 — Confidentialité des tarifs et des montants (P0 + point 9)

1. Le formulaire de proposition ne reçoit les prix et paliers que si le rôle a `affectations.couts`
   (sinon : identifiant, nom, version, mode). Aucun « montant calculé » affiché sans cette permission.
2. RLS : lecture directe de `affectations_production` réservée à admin et finance (le back-office
   lit par `service_role`, inchangé).
3. Portail : `mes_affectations()` et `mon_affectation()` masquent aussi le prix unitaire hors
   `RESPONSABLE`.

### Bloc 6 — Paiement avant affectation (P1, point 7)

`proposer_affectation` refuse une commande non payée, sauf motif de dérogation transmis ; colonne
`derogation_paiement_motif` (figée). Le serveur n'envoie ce motif que pour un rôle disposant de
`affectations.derogation_paiement` (admin) et journalise `AFFECTATION_DEROGATION_PAIEMENT`.

### Bloc 7 — Purge des brouillons (P1, point 10)

`derniere_activite_partenaire()` : la plus récente des modifications de la fiche, des machines,
capacités, services, tarifs, fichiers, disponibilités, comptes et des connexions de ses membres.
`brouillons_abandonnes()` et `archiver_brouillon()` (revérification au moment d'archiver)
l'utilisent.

## 5. Hors périmètre de ce chantier

Points faibles de l'audit non traités ici (à planifier) : montant nul en montant négocié, partage
de fichiers non atomique, garde de suspension fondée sur le formulaire, identité modifiable après
validation, réactivation d'un membre désactivé par Smart Vision, validation de tarif à date
future, envois de fichiers non confirmés, robustesse du cron quotidien, contrôle de version à la
validation d'un tarif (point 6 de l'audit).

## 6. Suivi d'exécution

Base locale de vérification : `supabase_db_elembo` (Postgres 17), alignée sur `main` le 03/12/2026
(migrations `20261127120000` et `20261127120100` appliquées localement), sauvegardée avant travaux.
Aucune action sur staging ni production.

**Bloc 1 — annulation (03/12/2026).** Migration `20261203120000_affectations_annulation.sql` +
retour arrière ; actions « statut de commande » et « modifier une tâche » : relevé des travaux
actifs avant la transition, audit et e-mail d'annulation à l'atelier après.
Constat en cours de route : une commande payée ne peut pas passer directement à `ANNULEE` (elle
passe par `REMBOURSEMENT_A_TRAITER`, qui ne mène qu'à `ANNULEE`) ; la règle couvre donc les deux
statuts, le remboursement étant le cas réel.
Tests : `tests/correctifsAnnulation.test.ts` (9) ; `supabase/tests/correctifs_partenaires.sql`
§1.1 à 1.6. Le script échoue sans la migration (« 1.1 : remboursement sans annulation des
travaux ») et passe avec ; retour arrière rejoué puis migration réappliquée.
`tsc` OK, `vitest` 1 172 OK, 6 scripts SQL OK.
Risque résiduel : une affectation acceptée d'une commande déjà livrée puis remboursée reste
`ACCEPTEE` (choix assumé : travail fait) ; le staff la clôture ou l'annule.

**Bloc 2 — une seule affectation par banderole (03/12/2026).** Migration
`20261203120100_affectations_banderole_unique.sql` + retour arrière : `banderole_de_tache()`,
verrou de la commande et refus de la double voie dans `proposer_affectation`, tâche d'impression
synchronisée avec la banderole (acceptation, annulation), gardes de tâche du bloc 1 étendues à la
banderole. Dossier de production : renvoi vers la fiche banderole et suivi de son affectation.
Tests : `tests/correctifsBanderole.test.ts` (10) ; script SQL §2.1 à 2.6 — échoue sans la
migration (« 2.1 : tâche d'impression de banderole affectable comme tâche »), passe avec ; retour
arrière rejoué. `tsc` OK, `vitest` 1 181 OK, 6 scripts SQL OK.
Changement de comportement : l'impression d'une banderole se propose depuis sa fiche, ouverte à
admin, commercial et finance (`grand_format.voir`) ; le rôle `atelier` ne la propose plus depuis
le dossier de production (conforme à la matrice : l'imprimeur d'une banderole relève du chiffrage).

**Bloc 3 — travail et quantité décrits par la base (03/12/2026).** Migration
`20261203120200_affectations_description_travail.sql` + retour arrière : `description_travail()`,
`quantite_base_derivee()`, `proposer_affectation` qui ignore la description du formulaire et
exige un motif pour toute quantité de base non dérivée. Serveur : `decrireTravail`,
`quantiteDeBase` (même règle qu'en SQL), `validerProposition` réserve la saisie d'une quantité à
`affectations.couts` ; l'action ne lit plus libellé, support, quantité ni surface ; le formulaire
affiche la quantité tirée du travail et ne la rend modifiable qu'avec « coûts » (motif exigé).
Tests : `tests/correctifsQuantites.test.ts` (9), `tests/affectationsService.test.ts` réécrit (13,
dont les refus pour un rôle sans « coûts ») ; script SQL §3.1 à 3.5 — échoue sans la migration
(« 3.1 : description reprise du formulaire (BACHE / 600 / 99 / Faux libellé) »), passe avec ;
retour arrière rejoué. `supabase/tests/affectations.sql` : motif ajouté aux deux propositions
dont la quantité au m² est saisie sur une tâche sans surface (règle nouvelle, assertions
inchangées). `tsc` OK, `vitest` 1 197 OK, 6 scripts SQL OK.
Changement de comportement : sur une tâche sans surface en base (textile, objets), un tarif au m²
ne s'applique plus qu'avec une quantité saisie et motivée par admin ou finance.

**Bloc 4 — mode de calcul et montant calculé par la base (03/12/2026).** Migration
`20261203120300_affectations_montant_tarif.sql` + retour arrière : `montant_tarif()` (paliers,
forfait, lots, arrondi exact) ; `proposer_affectation` fige ce montant et le prix unitaire
appliqué en ignorant celui de l'appelant pour un tarif validé. TypeScript : `calculerMontant`
tient compte du mode et arrondit au centime avant la centaine (même formule qu'en SQL) ; l'audit
de la proposition retient l'instantané relu en base.
Constat en cours de route : l'ancien arrondi (`Math.ceil(prix × q / 100)`) surfacturait 100 FCFA
sur certains produits flottants (ex. 1 500 × 2,2 = 3 300,000…05 → 3 400) ; 37 cas sur une grille
courante de prix et de surfaces.
Tests : `tests/correctifsMontants.test.ts` (10), `tests/partenairesAffectations.test.ts` adapté
(mode de calcul passé au calcul) ; script SQL §4.1 à 4.6 — échoue sans la migration (« 4.1 :
forfait mal calculé (300000) »), passe avec ; retour arrière rejoué. `tsc` OK, `vitest` 1 207 OK,
6 scripts SQL OK.
Risque résiduel : le coût estimé d'une banderole (`src/lib/partenaires/coutGrandFormat.ts`) garde
l'arrondi naïf (écart possible de 100 FCFA avec l'affectation) ; à aligner dans un prochain lot.

**Bloc 5 — confidentialité des prix et montants (03/12/2026).** Migration
`20261203120400_affectations_confidentialite.sql` + retour arrière : lecture directe de
`affectations_production` réservée à admin et finance ; `mes_affectations()` et `mon_affectation()`
masquent le prix unitaire hors `RESPONSABLE`. Serveur : `tarifPourFormulaire` /
`tarifsParPartenaire(partenaires, avecPrix)` — sans `affectations.couts`, le composant client ne
reçoit ni prix, ni paliers, ni conditions, et n'affiche aucun montant.
Tests : `tests/correctifsConfidentialite.test.ts` (8) ; script SQL §5.1 à 5.5 (sessions simulées :
staff atelier, commercial, finance, admin ; responsable, production et lecture de A ; atelier B ;
écriture directe refusée) — échoue sans la migration (« 5.1 : le rôle atelier lit les montants
des affectations »), passe avec ; retour arrière rejoué. `tsc` OK, `vitest` 1 215 OK, 6 scripts
SQL OK.
Risque résiduel (hors audit) : la lecture directe de `partenaires` (dont l'ancien prix au m²
`tarifs`) et de `travaux_production.cout_fcfa` reste ouverte à tout le personnel par l'API ; même
traitement à prévoir.

**Bloc 6 — paiement avant affectation (03/12/2026).** Migration
`20261203120500_affectations_paiement.sql` + retour arrière : colonne figée
`derogation_paiement_motif` ; `proposer_affectation` refuse une commande non payée sans motif.
Serveur : permission `affectations.derogation_paiement` (admin), contrôlée avant tout accès à la
base ; audit `AFFECTATION_DEROGATION_PAIEMENT` ; `STATUTS_COMMANDE_PAYEE` / `commandePayee`
(même liste qu'en SQL). Formulaire : motif demandé à l'admin, règle expliquée et envoi bloqué pour
les autres rôles, sur le dossier de production comme sur la fiche banderole.
Tests : `tests/correctifsPaiement.test.ts` (7, dont le refus serveur pour atelier, commercial et
finance) ; script SQL §6.1 à 6.5 — échoue sans la migration (« 6.1 : commande non payée affectée
sans dérogation »), passe avec ; retour arrière rejoué. `tsc` OK, `vitest` 1 221 OK, 6 scripts
SQL OK.

**Bloc 7 — purge des brouillons (03/12/2026).** Migration
`20261203120600_partenaires_purge_activite.sql` + retour arrière : `derniere_activite_partenaire()`
(fiche, machines, capacités, services, tarifs, fichiers, disponibilités, invitations, connexions des
membres), `brouillon_purgeable()`, `brouillons_abandonnes()` et `archiver_brouillon(…, p_jours)`
qui revérifie sous verrou. Serveur (`entretien.ts`) : revérification juste avant la suppression
des fichiers du bucket ; un dossier en échec n'interrompt plus la purge des autres ni l'envoi des
notifications du cron.
Tests : `tests/correctifsPurge.test.ts` (6) ; script SQL §7.1 à 7.3 — échoue sans la migration
(« 7.1 : dossier actif (machine récente) proposé à la purge »), passe avec ; retour arrière
rejoué. `supabase/tests/affectations.sql` §9 : le logo du dossier purgé est daté d'il y a 91 jours
(un dépôt du jour compte désormais comme activité). `tsc` OK, `vitest` 1 227 OK, ESLint OK sur les
fichiers modifiés, 6 scripts SQL OK.

## 7. Rapport final (03/12/2026)

**Commits** (un par bloc, chacun réversible par `git revert` + son script de retour arrière) :
`90e4031` plan · `a5f61fc` bloc 1 · `302f8be` bloc 2 · `d6c8318` bloc 3 · `59e5542` bloc 4 ·
`421abb2` bloc 5 · `623b930` bloc 6 · bloc 7 (dernier commit de code).
36 fichiers, dont 7 migrations, 7 retours arrière, 1 script SQL de recette et 7 fichiers de tests Vitest.

**Vérifications finales** (base locale `supabase_db_elembo`, Postgres 17) :

- les 7 retours arrière rejoués dans l'ordre inverse : base revenue à l'état de `main`, les cinq
  scripts SQL historiques passent, `correctifs_partenaires.sql` échoue (attendu) ;
- les 7 migrations réappliquées dans l'ordre : les six scripts SQL passent ;
- `npx tsc --noEmit` : OK ; `npx vitest run` : 1 227 tests OK, 32 ignorés (les 5 fichiers
  d'intégration qui exigent `SUPABASE_TEST_*`, inchangés) ; ESLint : OK sur les fichiers modifiés ;
  `next build` : OK.

**Changements visibles pour les équipes** :

- une commande payée annulée (remboursement) arrête automatiquement le travail confié à l'atelier,
  qui reçoit l'e-mail d'annulation ;
- l'impression d'une banderole se propose depuis sa fiche (admin, commercial) et plus depuis le
  dossier de production : le rôle `atelier` ne la propose plus ;
- la quantité de base est celle du travail ; la modifier, ou appliquer un tarif au mètre linéaire,
  par lot ou à l'heure, est réservé à admin et finance, avec un motif ;
- un forfait n'est plus multiplié par la surface ; l'arrondi ne surfacture plus 100 FCFA ;
- atelier et commercial ne voient plus aucun prix négocié, ni à l'écran ni dans la page envoyée ;
- une commande non payée ne s'affecte qu'avec une dérogation motivée de l'administration.

**Risques résiduels** :

- coût estimé des banderoles (`coutGrandFormat.ts`) avec l'ancien arrondi (écart de 100 FCFA
  possible avec l'affectation) ;
- `partenaires.tarifs` (ancien prix au m²) et `travaux_production.cout_fcfa` restent lisibles par
  tout le personnel via l'API ;
- une affectation acceptée d'une commande livrée puis remboursée reste `ACCEPTEE` (choix assumé) ;
- points de l'audit hors de ce chantier : §5 ci-dessus (dont la validation d'un tarif sans
  contrôle de version et la robustesse générale du cron) ;
- tests d'intégration Supabase (`SUPABASE_TEST_*`) toujours ignorés en local : la sécurité des
  parcours repose sur `supabase/tests/*.sql`, à exécuter sur staging avant production.

**Mise en service — à faire seulement après validation explicite** :

1. relecture des 8 commits ; `push` de la branche et ouverture d'une pull request ;
2. sauvegarde du schéma et des données de staging puis de production (script existant) ;
3. staging : `supabase db push` des 7 migrations (dans l'ordre), puis
   `supabase/tests/correctifs_partenaires.sql`, `affectations.sql` et `elembo_partners.sql` à
   distance ; vérifier qu'il ne reste rien (tout est en `ROLLBACK`) ;
4. preview Vercel branchée sur staging : parcours proposition → acceptation → remboursement,
   banderole, commande non payée (admin / commercial) ;
5. production : migrations **avant** le déploiement du code (le code appelle `description_travail`,
   `brouillon_purgeable` et `archiver_brouillon(…, p_jours)`), puis fusion dans `main`.

## 8. Mise en service des migrations (07/12/2026)

**Staging** (`wbbvpslpagptvlnvhiqo`) : les 7 migrations étaient déjà appliquées (sauvegarde
`backups/schema|donnees-wbbvpslpagptvlnvhiqo-20261207T082841Z.sql`). Contrôlé en lecture seule :
version finale de `proposer_affectation` (dérogation, `description_travail`, `montant_tarif`,
verrou), 7 nouvelles fonctions, colonne `derogation_paiement_motif`, `archiver_brouillon(p_id,
p_motif, p_jours)`. Recette à distance (`db query --remote`) : `correctifs_partenaires.sql`,
`affectations.sql` et `elembo_partners.sql` passent ; aucune donnée de test ne subsiste.

**Production** (`ogshtnmbeequefisqwcz`) : sauvegarde du schéma et des données
(`backups/schema|donnees-ogshtnmbeequefisqwcz-20261207T161603Z.sql`, avec SHA-256), simulation
(exactement les 7 migrations), puis `supabase db push --remote=ogshtnmbeequefisqwcz`, sans changer
la liaison de la CLI (toujours sur le staging). Mêmes contrôles qu'en staging, plus : lecture
directe de `affectations_production` réservée à admin et finance, aucune fonction de service
exécutable par `anon` ou `authenticated`. Scripts de recette **non exécutés** en production (ils
créent des comptes fictifs).

**Compatibilité** : le code de `main` en production garde les mêmes signatures
(`proposer_affectation` inchangée, `archiver_brouillon` gagne un paramètre par défaut). Jusqu'à la
fusion, il applique déjà les nouvelles règles de la base : une commande non payée ou une quantité de
base non dérivée y est refusée.

Reste à faire : preview Vercel sur staging (parcours de l'étape 4), puis fusion dans `main`.

## 9. Correctifs de relecture de la PR (24/12/2026)

Trois défauts signalés par la relecture automatique de la PR n° 3, confirmés dans le code.
Migration `20261224120000_affectations_purge_relecture.sql` + retour arrière.

1. **Commande annulée affectable par dérogation.** `proposer_affectation` refuse désormais
   `ANNULEE` et `REMBOURSEMENT_A_TRAITER`, avec ou sans motif, sous le verrou de la commande ; le
   formulaire est remplacé par une explication (`commandeArretee`).
2. **Imprimeur d'une banderole non prévenu.** Quand la tâche « Impression grand format » est
   annulée, `affectationsActives({ tacheId })` relève aussi l'affectation de la banderole
   (`banderole_de_tache`) : audit et e-mail d'annulation partent. Aucun changement en base.
3. **Purge d'un brouillon.** Le serveur archive d'abord (inactivité revérifiée sous verrou), puis
   supprime les objets du bucket et enfin les lignes `partenaire_fichiers`, que
   `archiver_brouillon` ne retire plus. Une suppression interrompue est reprise au cron suivant.
   Audit : `PARTENAIRE_BROUILLON_PURGE` (archivage), `PARTENAIRE_BROUILLON_FICHIERS` (fichiers).

**Vérifications** : `tsc` OK, `vitest` 1 239 OK (32 ignorés, inchangés), ESLint OK sur les fichiers
modifiés, `next build` OK. SQL sur la base locale, dans des transactions annulées : les six scripts
passent avec la migration, `correctifs_partenaires.sql` (§8.1) et `affectations.sql` (§9) échouent
sans elle, et le retour arrière redonne exactement les fonctions d'origine.

**Production (24/12/2026)** : sauvegarde du schéma et des données
(`backups/schema-ogshtnmbeequefisqwcz-20261224T125608Z.sql`,
`backups/donnees-ogshtnmbeequefisqwcz-20261224T125457Z.sql`, avec SHA-256), simulation (exactement
cette migration), puis `supabase db push --remote=ogshtnmbeequefisqwcz`, à la demande de Smart Vision
**sans passage préalable par le staging**, alors en pause chez Supabase. Avant l'application, les
deux fonctions remplacées étaient identiques à celles de la base locale où les tests sont passés.

**Fusion (24/12/2026)** : PR n° 3 fusionnée dans `main` à la demande de Smart Vision, sans le parcours
sur la preview (§7, étape 4).

**Reste à faire** : réactiver le staging, y appliquer la migration et y faire ce parcours avant de
confier une première commande réelle à un atelier.
