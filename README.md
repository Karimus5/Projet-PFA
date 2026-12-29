# Plateforme intelligente de gestion des réclamations clients

[![CI/CD](https://github.com/Karimus5/Projet-PFA/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Karimus5/Projet-PFA/actions/workflows/ci.yml)

PFA 2026-2027 — architecture microservices (Spring Boot / Spring Cloud) et classification par IA.
Cahier des charges : [`docs/cahier-des-charges.pdf`](docs/cahier-des-charges.pdf).

**État actuel :** `config-server` (8888), `discovery-service` / Eureka (8761), `api-gateway` (8080),
`auth-service` (8081, PostgreSQL `auth_db`), `claim-service` (8082, PostgreSQL `claim_db` :
réclamations, statuts, commentaires, affectations, pièces jointes, classement IA avec repli manuel,
mises à jour en direct) et le **frontend React** (5173 : tableaux de bord par rôle, réclamations,
notifications, statistiques, administration).
Module IA (`services/ai-classifier-service/`, FastAPI, port 8000, localhost uniquement) : classement
automatique des nouvelles réclamations par claim-service, avec repli vers le classement manuel.
`notification-service` (8083, PostgreSQL `notification_db`) : notifications dans l'application
(BF10), alimentées par les événements que claim-service publie dans **RabbitMQ**.
`stats-service` (8084, PostgreSQL `stats_db`) : statistiques pour l'administrateur (BF24-BF26),
modèle de lecture alimenté par les mêmes événements.
Schémas d'architecture (services, événements, SSE, bases, parcours) : [`docs/architecture.md`](docs/architecture.md).

**Mode d'exécution :** l'application s'exécute en local. Docker Compose ne lance que les bases de
données et le broker de messages ; les services tournent directement avec Maven, Python et Node,
sans conteneur. C'est le mode de **référence**.

**Mode Docker (supplémentaire, volet DevOps) :** toute la plateforme en conteneurs avec
`docker compose up --build` (frontend sur http://localhost:5173). Voir la section
[Mode Docker](#mode-docker-supplémentaire) et [`docs/DOCKER.md`](docs/DOCKER.md).

**CI/CD :** GitHub Actions teste le projet, construit les images Docker et les publie sur GHCR depuis
`main` (sans déploiement automatique). Voir [`docs/CICD.md`](docs/CICD.md).

**En bref (machine déjà installée) :**
```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1 -Demo    # plateforme de démonstration
powershell -ExecutionPolicy Bypass -File scripts\seed-demo.ps1          # données de démonstration
# ... http://localhost:5173 ...
powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1           # arrêt
powershell -ExecutionPolicy Bypass -File scripts\run-all-tests.ps1      # tous les tests + reports/tests-summary.md
```

## Installation depuis zéro (machine Windows propre)
1. **Installer les outils** (redémarrer le terminal après chaque installation pour relire le PATH) :
   - JDK 17 ou plus (testé : OpenJDK 25), par exemple dans `%USERPROFILE%\.jdks\openjdk-25` ;
   - Docker Desktop (WSL 2), puis le lancer une fois ;
   - Node.js 22 LTS (≥ 22.12 ; testé 22.20) avec npm ;
   - Python **3.12** (lanceur `py`) ;
   - Git.
2. **Récupérer le dépôt** puis, depuis sa racine :
   ```powershell
   Copy-Item .env.example .env ; notepad .env      # remplir : voir « Configuration locale » ci-dessous
   ```
   Générer `JWT_SECRET` et `AI_SERVICE_API_KEY` avec les commandes de la section suivante
   (les valeurs ne sont jamais affichées ni versionnées).
3. **Module IA** (environnement virtuel, une fois) :
   ```powershell
   cd services\ai-classifier-service
   py -3.12 -m venv venv
   .\venv\Scripts\python.exe -m pip install -r requirements.txt
   cd ..
   ```
4. **Frontend** (une fois) :
   ```powershell
   cd frontend
   npm install
   npx playwright install chromium     # navigateur des tests de bout en bout (~150 Mo, hors dépôt)
   cd ..
   ```
5. **Premier lancement** : `powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1 -Demo`.
   Le script vérifie Docker, `.env`, `JAVA_HOME`, le venv, `node_modules` et les ports, lance
   PostgreSQL et RabbitMQ, crée les bases manquantes, puis ouvre une fenêtre par service. Le
   premier démarrage télécharge Maven et les dépendances (plusieurs minutes).
6. **Données de démonstration** : `powershell -ExecutionPolicy Bypass -File scripts\seed-demo.ps1`,
   puis ouvrir http://localhost:5173.

En cas de problème : voir [Dépannage](#dépannage).

## Prérequis (Windows)
- JDK 17 ou plus récent (testé avec JDK 25), avec `JAVA_HOME` pointant dessus.
- Docker Desktop (uniquement pour PostgreSQL et RabbitMQ).
- Maven n'est pas nécessaire : le projet fournit le wrapper `mvnw.cmd`.
- Node.js ≥ 22.12 et npm (testé avec Node 22.20 / npm 10.9) pour le frontend.
- Python 3.12 (testé avec 3.12.10, lanceur `py`) pour le module IA.

Vérifier / corriger `JAVA_HOME` dans PowerShell (pour la session en cours) :
```powershell
$env:JAVA_HOME = "C:\Users\stert\.jdks\openjdk-25"
& "$env:JAVA_HOME\bin\java" -version
```
Pour le rendre permanent : *Paramètres système > Variables d'environnement*.

## Configuration locale : fichier `.env`
Le fichier `.env` (à la racine, jamais versionné) est lu par Docker Compose **et** par les services
Spring. Partir du modèle :
```powershell
Copy-Item .env.example .env     # si .env n'existe pas encore
notepad .env
```

| Variable          | Rôle                                                                  |
|-------------------|-----------------------------------------------------------------------|
| `POSTGRES_USER`, `POSTGRES_PASSWORD` | identifiants PostgreSQL (conteneur + services)      |
| `POSTGRES_DB`     | base par défaut de l'image (`postgres`) ; les bases des services sont créées par `docker/postgres/init/` |
| `POSTGRES_PORT`   | port exposé (5432 ; changer si un PostgreSQL local occupe déjà ce port) |
| `JWT_SECRET`      | **obligatoire**, au moins 32 caractères, partagé par auth-service et la gateway (signature / vérification) |
| `JWT_EXPIRATION`  | durée de validité des jetons (`1h` par défaut)                        |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | compte ADMIN créé au 1er démarrage d'auth-service s'il n'existe aucun admin |
| `CLAIMS_STORAGE_DIR` | facultatif : dossier des pièces jointes de claim-service, **hors du dépôt** (défaut `<dossier utilisateur>/reclamations-data/attachments` ; écrire le chemin avec des `/`) |
| `AI_SERVICE_API_KEY` | clé partagée service IA ↔ claim-service (≥ 16 caractères). **Obligatoire pour le service IA** (refuse de démarrer sans) ; absente côté claim-service → classement automatique désactivé |
| `AI_SERVICE_URL` | facultatif : URL du service IA vue par claim-service (défaut `http://localhost:8000`) |
| `AI_SERVICE_HOST`, `AI_SERVICE_PORT` | facultatifs : écoute du service IA (défaut `127.0.0.1` et `8000`) |
| `RABBITMQ_USER`, `RABBITMQ_PASSWORD` | **obligatoires pour Docker Compose** : compte RabbitMQ créé au 1er démarrage du conteneur, utilisé aussi par claim-service et notification-service |
| `RABBITMQ_PORT`, `RABBITMQ_MANAGEMENT_PORT` | ports publiés (5672 pour AMQP, 15672 pour l'interface de gestion) |
| `RABBITMQ_HOST` | facultatif : hôte du broker vu par les services (défaut `localhost`) |

Générer un `JWT_SECRET` aléatoire (à coller dans `.env`) :
```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))
```
Ajouter `AI_SERVICE_API_KEY` à `.env` sans l'afficher (depuis la racine du projet, une seule fois) :
```powershell
$k = [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
Add-Content -Path .env -Value "`r`nAI_SERVICE_API_KEY=$k" -Encoding ascii; Remove-Variable k   # `r`n : au cas où .env ne finit pas par un saut de ligne
```
Format du fichier : `CLE=valeur`, sans guillemets ni espaces autour de `=`, sans `\`.

## Compiler et tester
```powershell
.\mvnw.cmd clean verify
```
Les tests n'ont besoin ni de Docker ni des autres services (H2 en mémoire pour auth-service,
claim-service et notification-service ; les en-têtes de la gateway sont simulés). Aucun test ne
contacte RabbitMQ : la publication est désactivée ou dirigée vers un port fermé, et l'écoute de
notification-service ne démarre pas (sauf dans le test « broker arrêté », vers un port fermé).
Frontend : `cd frontend; npm test; npm run build`.
Module IA : `cd services\ai-classifier-service; .\venv\Scripts\python.exe -m pytest` (voir plus bas).
Tout d'un coup, avec résumé : voir [Tous les tests](#tous-les-tests-run-all-testsps1).

## Démarrer et arrêter avec les scripts (étape 10)
Scripts PowerShell 5.1 (UTF-8 avec BOM), à lancer depuis la racine du dépôt :

| Script | Rôle |
|---|---|
| `scripts\start-all.ps1 [-Demo] [-NoAi] [-NoFrontend] [-TimeoutSec 240]` | vérifie l'environnement, lance PostgreSQL + RabbitMQ puis chaque service **dans sa fenêtre**, dans l'ordre, en attendant `/actuator/health` (ou `/health`, ou la page Vite) avant le suivant ; vérifie enfin le routage par la gateway |
| `scripts\stop-all.ps1 [-Infra]` | arrête **uniquement** les fenêtres lancées par start-all (PID et date de démarrage enregistrés dans `.run\platform.json`) ; `-Infra` arrête aussi les conteneurs (`docker compose stop`, données conservées) |

- `-Demo` : plateforme de **démonstration** (voir ci-dessous) ; sans `-Demo` : bases de travail.
- Les vérifications ne tuent rien : un port occupé est **signalé** avec le processus qui l'occupe.
- `JAVA_HOME` absent ou invalide → `%USERPROFILE%\.jdks\openjdk-25` est utilisé.
- La sortie de chaque service est aussi copiée dans `.run\logs\<service>.log` (ignoré par Git).
- Une seule plateforme à la fois (mêmes ports) : `stop-all` avant de changer de mode.

## Démonstration (base séparée, étape 10)
La démonstration utilise des données **séparées** de la base de travail (décision utilisateur :
profil Spring `demo`) :

| Élément | Travail | Démonstration |
|---|---|---|
| Bases PostgreSQL | `auth_db`, `claim_db`, `notification_db`, `stats_db` | `auth_db_demo`, `claim_db_demo`, `notification_db_demo`, `stats_db_demo` |
| RabbitMQ | hôte virtuel `/` | hôte virtuel `demo` (sinon un environnement consommerait les événements restés en file de l'autre) |
| Pièces jointes | `~/reclamations-data/attachments` | `~/reclamations-data/attachments-demo` (`CLAIMS_DEMO_STORAGE_DIR`) |
| Configuration | `config-repo/<service>.yml` | + `config-repo/<service>-demo.yml` et `application-demo.yml` |

Le profil n'est donné qu'aux 4 services qui ont une base (config-server garde son profil `native`).
L'admin est celui du `.env`, créé dans `auth_db_demo` au premier démarrage.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1 -Demo
powershell -ExecutionPolicy Bypass -File scripts\seed-demo.ps1
powershell -ExecutionPolicy Bypass -File scripts\shift-demo-dates.ps1   # facultatif : délais réalistes
```

- **`seed-demo.ps1`** (par l'API, refuse de tourner si la plateforme n'est pas en mode démo ;
  `-AllowWorkDb` pour passer outre) : 6 agents (2 par service), 5 clients, 30 réclamations
  (`scripts\demo\demo-data.json`, personnes fictives) dans tous les statuts et les 3 catégories,
  commentaires publics et internes, un complément, 3 pièces jointes générées (PDF, PNG),
  classements IA confirmés, corrigés et « à confirmer », classements manuels (confiance faible),
  une réclamation rejetée, une réouverte ; puis resynchronisation des statistiques. **Idempotent**
  (comptes et réclamations existants réutilisés, rien n'est supprimé). Les textes ont été vérifiés
  avec le modèle v1.0.0 : l'IA classe (ou non) comme prévu. Service IA arrêté → classement manuel,
  signalé.
- **Comptes** : l'admin du `.env` ; agents et clients en `prenom.nom@demo-reclamations.ma`
  (affichés à la fin du seed). Mots de passe **générés**, enregistrés dans
  `demo-accounts.local.json` à la racine (ignoré par Git, jamais affiché) : l'ouvrir pour se
  connecter pendant la démonstration.

  | Rôle | Comptes |
  |---|---|
  | Agents Facturation | Karim Idrissi, Salma Ouazzani |
  | Agents Support technique | Hamza Berrada, Imane Alaoui |
  | Agents Livraison | Mehdi Lahlou, Rania Fassi |
  | Clients | Sara Benali, Youssef El Amrani, Nadia Chraibi, Omar Tazi, Leila Bennani |
- **`shift-demo-dates.ps1`** (décision utilisateur : script séparé, confirmation `OUI`) : comme tout
  est créé en quelques secondes, les délais moyens affichent 0,0 h. Le script réécrit par SQL les
  dates des réclamations des clients de démonstration, **uniquement** dans `claim_db_demo` et
  `notification_db_demo` (dernière étape il y a 1 à 25 jours, étapes humaines espacées de 1 à 23 h,
  ordre conservé), supprime leurs lignes dans `stats_db_demo` puis relance la resynchronisation.
  Une réclamation n'est décalée qu'une fois (table témoin `demo_date_shift`). Les dates affichées
  ne sont alors plus les dates réelles.
- **`reset-demo.ps1`** : recrée **à zéro** les 4 bases `_demo`, l'hôte virtuel `demo` et le dossier
  `attachments-demo` (confirmation `DEMO`, services arrêtés). Liste fixe + contrôle du suffixe
  `_demo` : les bases de travail ne sont jamais visées.

Remettre la démonstration à neuf :
```powershell
powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1
powershell -ExecutionPolicy Bypass -File scripts\reset-demo.ps1          # taper DEMO
powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1 -Demo
powershell -ExecutionPolicy Bypass -File scripts\seed-demo.ps1
powershell -ExecutionPolicy Bypass -File scripts\shift-demo-dates.ps1    # taper OUI
```

## Tests de bout en bout (Playwright)
`frontend/e2e/` : 7 fichiers, parcours principaux dans un vrai navigateur (Chromium) contre la
plateforme de **démonstration** lancée (frontend 5173 + gateway 8080) : inscription et connexion ;
réclamation de bout en bout (client → admin → agent → client) ; refus d'accès par rôle (pages et
API) ; notifications (RabbitMQ → cloche → détail) ; classement IA (badge client, panneau et
confirmation admin, confiance faible) ; statistiques (période, export CSV, resynchronisation) ;
mise à jour en direct entre deux contextes de navigateur (SSE, commentaire interne jamais visible).

Pourquoi Playwright : les tests Vitest simulent l'API (jsdom) ; seuls des tests dans un vrai
navigateur prouvent la chaîne complète (CORS, JWT, gateway, RabbitMQ, SSE). Installation :
dépendance de développement `@playwright/test` (version exacte) + `npx playwright install chromium`
(Chromium seul, dans le cache utilisateur, hors dépôt).

```powershell
cd frontend
npm run test:e2e            # exige start-all.ps1 -Demo (refus sinon ; E2E_ALLOW_WORK_DB=1 pour passer outre)
npm run test:e2e:report     # rapport HTML (frontend/playwright-report, ignoré par Git)
```
Chaque exécution crée ses propres comptes (`@e2e-reclamations.ma`, mots de passe aléatoires jamais
écrits) : aucun test ne dépend du seed ni d'un autre test. Les tests IA sont ignorés si le service
IA est arrêté. Vitest ignore `e2e/` (`include` limité à `src/`).

## Tous les tests (`run-all-tests.ps1`)
```powershell
powershell -ExecutionPolicy Bypass -File scripts\run-all-tests.ps1        # demande l'accord avant d'arrêter les services
powershell -ExecutionPolicy Bypass -File scripts\run-all-tests.ps1 -Yes   # accord donné d'avance (affiché dans le résumé)
```
Ordre : `mvnw clean verify` (services arrêtés d'abord : sous Windows, `spring-boot:run` verrouille
`target/`), pytest, Vitest, démarrage de la plateforme de démonstration, scripts d'intégration
(`test-notifications`, `test-live-updates`, `test-stats`), Playwright. Résumé (tests, réussites,
échecs, ignorés, durées, versions des outils, commit) affiché et écrit dans
**`reports/tests-summary.md`** (versionné : preuve pour le rapport) ; journaux complets dans
`reports/logs/` (ignoré). Options : `-SkipMaven`, `-SkipPython`, `-SkipFrontend`,
`-SkipIntegration`, `-SkipE2E`, `-StopAfter`. `test-claim-service.ps1` n'y figure pas : il affiche
ses résultats pour une lecture humaine, sans verdict OK/ECHEC.

## Dépannage
| Symptôme | Cause et solution |
|---|---|
| `java` est un Java 8, ou « JAVA_HOME is not defined correctly » | `JAVA_HOME` pointe vers un dossier supprimé. Session : `$env:JAVA_HOME = "$env:USERPROFILE\.jdks\openjdk-25"` ; permanent : *Paramètres > Variables d'environnement*. Les scripts utilisent ce JDK par défaut. |
| `mvn` introuvable | Normal : utiliser `.\mvnw.cmd` (Maven est téléchargé par le wrapper). |
| `npm`, `node`, `py` ou `docker` introuvable juste après une installation | PATH non relu : fermer et rouvrir le terminal (ou la session Windows). |
| « Ports occupés » au démarrage | `start-all` liste le processus et son PID sans rien arrêter. Une plateforme lancée par les scripts : `stop-all.ps1`. Sinon fermer la fenêtre concernée, ou `Stop-Process -Id <PID>` après avoir vérifié ce que c'est. Un PostgreSQL local sur 5432 : changer `POSTGRES_PORT` dans `.env`. |
| Docker « failed to connect to the docker API » | Docker Desktop n'est pas lancé : `start-all` tente de le lancer (3 min max) ; sinon le démarrer à la main. |
| config-server ne démarre pas : « You need to configure a uri for the git repository » | Une variable `SPRING_PROFILES_ACTIVE` remplace son profil `native` : ne pas la définir globalement (les scripts ne la posent que pour les 4 services avec base). |
| La gateway répond 503 juste après le démarrage | Eureka n'a pas encore propagé le service (≤ 30 s) ; `start-all` attend ce routage. |
| Base `*_db` ou `*_db_demo` inexistante | `start-all` crée les bases manquantes (création seulement). À la main : voir [PostgreSQL](#postgresql-docker-compose). |
| `mvnw clean` échoue : fichier verrouillé dans `target\` | Un service tourne encore : `stop-all.ps1`. |
| `ExecutionPolicy` : « l'exécution de scripts est désactivée » | Lancer par `powershell -ExecutionPolicy Bypass -File scripts\...` (aucun changement permanent). |
| Guillemets cassés avec `docker exec ... psql -c "..."` | PowerShell 5.1 retire les guillemets imbriqués : envoyer le SQL par l'**entrée standard** de `psql` (`... \| docker exec -i reclamations-postgres sh -c 'psql ...'`), comme le font les scripts. |
| SQL ou JSON refusé : caractère invisible au début | PowerShell 5.1 ajoute un **BOM** (`Out-File`, `>`). Écrire avec `[IO.File]::WriteAllText(..., (New-Object Text.UTF8Encoding($false)))` ou le retirer (`tr -d '\357\273\277'`). |
| Corps de requête invalide en envoyant un fichier | Un tableau d'octets envoyé par le pipeline devient une suite de nombres : utiliser `[byte[]]` / `,$bytes` (voir `Invoke-ApiUpload` dans `scripts\lib\Common.ps1`). |
| Erreur HTTP sans message avec `Invoke-RestMethod` (PowerShell 5.1) | `ErrorDetails` est souvent vide : lire le flux de la réponse, ou utiliser `HttpClient` comme les scripts. |
| Variables qui s'écrasent dans un script | PowerShell ignore la casse : `$ag` et `$AG` sont la même variable. |
| Accents illisibles dans la console | `[Console]::OutputEncoding = [Text.Encoding]::UTF8` ; scripts enregistrés en UTF-8 **avec BOM**. |
| Heures des journaux Maven / Spring décalées d'une heure par rapport à l'horloge du PC | Windows calcule « Morocco Standard Time » en UTC+00:00, Java (base IANA Africa/Casablanca) en UTC+01:00. `reports/tests-summary.md` donne l'heure du PC avec son fuseau et l'heure UTC, et signale l'écart. Rien à corriger dans le projet (réglage du système). |
| Délais moyens à 0,0 h en démonstration | Normal juste après le seed : `shift-demo-dates.ps1`. |
| Playwright : « Plateforme non lancée en mode démonstration » | Lancer `start-all.ps1 -Demo` (garde-fou volontaire). |

## Mode Docker (supplémentaire)
Le lancement local ci-dessus reste la référence. Le mode Docker conteneurise **toute** la
plateforme (7 services Spring, service IA, frontend nginx) avec le même `docker-compose.yml`, les
mêmes conteneurs PostgreSQL / RabbitMQ et les **mêmes bases de travail**. Guide complet :
[`docs/DOCKER.md`](docs/DOCKER.md).

```powershell
powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1   # les deux modes partagent le port 8080
docker compose up --build -d --wait                              # construit et démarre (≈ 75 s une fois construit)
docker compose ps                                                # tous les services « healthy »
docker compose down                                              # arrêt (données conservées)
```

> ⚠️ Ne jamais lancer `docker compose down -v` : `-v` supprime le volume `postgres-data`, donc les
> bases de travail.

Ports publiés : 5173 (frontend nginx, qui relaie `/api` vers la gateway), 8080 (gateway), 5432,
5672 et 15672 comme avant. Les autres ports restent internes, et le service IA n'est ni publié
ni enregistré dans Eureka.

## Lancer la plateforme à la main (dans cet ordre)
Attendre que chaque service affiche `Started ...Application` avant de lancer le suivant.

**0 — PostgreSQL et RabbitMQ** (Docker Compose ; `RABBITMQ_USER` / `RABBITMQ_PASSWORD` requis
dans `.env`, voir [RabbitMQ](#rabbitmq-docker-compose))
```powershell
docker compose up -d postgres rabbitmq
docker compose ps               # STATUS : healthy (RabbitMQ met ~15 s)
```
Interface de gestion RabbitMQ : http://localhost:15672 (identifiants du `.env`).

**Terminal 1 — Config Server**
```powershell
.\mvnw.cmd -pl services/config-server spring-boot:run
```
Vérifier : http://localhost:8888/sample-service/default

**Terminal 2 — Eureka**
```powershell
.\mvnw.cmd -pl services/discovery-service spring-boot:run
```
Tableau de bord : http://localhost:8761

**Terminal 3 — API Gateway** (le Config Server fournit les routes ; `JWT_SECRET` requis dans `.env`)
```powershell
.\mvnw.cmd -pl services/api-gateway spring-boot:run
```
Vérifier : http://localhost:8080/actuator/health → `{"status":"UP"}`

**Terminal 4 — auth-service** (PostgreSQL et `.env` requis)
```powershell
.\mvnw.cmd -pl services/auth-service spring-boot:run
```
Au premier démarrage, Flyway crée la table `users` et le compte ADMIN initial est créé
(log `Compte ADMIN initial créé`). `AUTH-SERVICE` apparaît dans Eureka en ~30 s.

**Terminal 5 — claim-service** (PostgreSQL avec la base `claim_db`, voir
[PostgreSQL](#postgresql-docker-compose) si votre volume existait avant cette étape)
```powershell
.\mvnw.cmd -pl services/claim-service spring-boot:run
```
Vérifier : http://localhost:8082/actuator/health → `{"status":"UP"}` (vérification locale
uniquement : en dehors de ce test, on passe toujours par la gateway). Flyway crée le schéma et les
catégories / services d'exemple ; `CLAIM-SERVICE` apparaît dans Eureka en ~30 s.

**Terminal 6 — notification-service** (PostgreSQL avec la base `notification_db` : voir
[PostgreSQL](#postgresql-docker-compose) si votre volume existait avant cette étape ; RabbitMQ)
```powershell
.\mvnw.cmd -pl services/notification-service spring-boot:run
```
Vérifier : http://localhost:8083/actuator/health → `{"status":"UP"}` (vérification locale
uniquement ; `DOWN` tant que RabbitMQ est arrêté). Au démarrage, le service déclare dans RabbitMQ
sa file `notification-service.claim-events` et la dead letter (onglet *Queues* de l'interface de
gestion). `NOTIFICATION-SERVICE` apparaît dans Eureka en ~30 s. Il peut démarrer avant RabbitMQ :
il retente la connexion toutes les 5 s.

**Terminal 6 bis — stats-service** (PostgreSQL avec la base `stats_db` : voir
[PostgreSQL](#postgresql-docker-compose) si votre volume existait avant cette étape ; RabbitMQ)
```powershell
.\mvnw.cmd -pl services/stats-service spring-boot:run
```
Vérifier : http://localhost:8084/actuator/health → `{"status":"UP"}` (vérification locale
uniquement ; `DOWN` tant que RabbitMQ est arrêté). Il déclare sa file `stats-service.claim-events`
et sa dead letter ; `STATS-SERVICE` apparaît dans Eureka en ~30 s. **Première fois** : lancer la
resynchronisation (voir [Statistiques](#statistiques-stats-service-via-la-gateway)) pour compter
les réclamations existantes.

**Terminal 7 — Service IA** (`AI_SERVICE_API_KEY` requise dans `.env` ; modèle déjà entraîné et
versionné). Peut être lancé avant ou après claim-service : s'il est absent, les réclamations restent
simplement en `NEW` (classement manuel).
```powershell
cd services\ai-classifier-service
.\venv\Scripts\python.exe -m api      # installation du venv : voir « Module IA » plus bas
```
Vérifier : http://127.0.0.1:8000/health → `{"status":"UP","modelVersion":"1.0.0",...}` ;
documentation OpenAPI : http://127.0.0.1:8000/docs. Le service n'écoute que sur `127.0.0.1` et
n'est pas routé par la gateway.

Depuis IntelliJ : lancer `ConfigServerApplication`, `DiscoveryServiceApplication`,
`ApiGatewayApplication`, `AuthServiceApplication`, `ClaimServiceApplication`,
`NotificationServiceApplication` puis `StatsServiceApplication` (répertoire de travail = racine du projet).

**Terminal 8 — Frontend React** (une fois la gateway et auth-service démarrés)
```powershell
cd frontend
npm install        # la première fois seulement
npm run dev
```
Ouvrir http://localhost:5173 (port imposé : c'est l'origine autorisée par le CORS de la gateway).

## Frontend (`frontend/`)
Vite + React 19 + React Router 7 + Tailwind CSS 4, en JavaScript. Le frontend n'appelle **que**
l'API Gateway.

| Commande          | Rôle |
|-------------------|------|
| `npm run dev`     | serveur de développement sur http://localhost:5173 |
| `npm test`        | tests Vitest + Testing Library (aucun backend nécessaire : API simulée) |
| `npm run build`   | build de production dans `frontend/dist/` |

**Variable d'environnement** : `VITE_API_URL` (défaut `http://localhost:8080`). Pour la changer,
copier `frontend/.env.example` en `frontend/.env`.

**Pages** :

| Route                     | Rôles  | Contenu |
|---------------------------|--------|---------|
| `/connexion`, `/inscription` | public | écran partagé (visuel du cycle de vie sur grand écran) ; validation côté client (email valide, mot de passe de 8 caractères minimum) |
| `/`                       | tous   | **tableau de bord propre au rôle** (voir ci-dessous) ; page d'arrivée après connexion |
| `/profil`                 | tous   | modifier son nom, changer son mot de passe en saisissant l'ancien |
| `/notifications`          | tous   | notifications de l'utilisateur, plus récentes d'abord, 10 par page ; filtre **Toutes / Non lues** (`?filtre=non-lues&page=...`) ; clic = marquée comme lue + ouverture de la réclamation ; « Marquer comme lue » par ligne ; « Tout marquer comme lu » ; états vide, chargement, erreur (Réessayer) |
| `/reclamations`           | tous   | liste paginée (10 par page) filtrable par statut (`?statut=...&page=...` dans l'URL) ; client : « Mes réclamations » ; agent : réclamations de ses services ou affectées (badge « vous ») ; admin : toutes, bouton « Nouvelles à classer » ; agents et admins : case **« À confirmer »** (`?aconfirmer=1`, envoie `toConfirm=true`, combinable avec le statut et la page) |
| `/reclamations/nouvelle`  | CLIENT | titre, description, pièces jointes facultatives (pas de catégorie : le classement est fait ensuite) |
| `/reclamations/:id`       | tous   | détail, historique, commentaires, pièces jointes et actions selon le rôle (voir ci-dessous) ; panneau « Classification » (IA) pour les agents et admins |
| `/admin/referentiels`     | ADMIN  | services et catégories (création, modification, suppression), agents rattachés à chaque service (choisis parmi les comptes AGENT actifs) |
| `/admin/utilisateurs`     | ADMIN  | liste, création d'un agent ou admin, changement de rôle, activation/désactivation |
| `/admin/ia`               | ADMIN  | « Intelligence artificielle » : indicateurs du classement automatique (`ai-stats`) en cartes expliquées, bouton « Exporter les corrections (CSV) » ; états chargement, erreur (Réessayer), aucune donnée |
| `/admin/statistiques`     | ADMIN  | « Statistiques » (stats-service, étape 9b) : période dans l'adresse, indicateurs, répartitions, évolution, charge des agents, export CSV, resynchronisation (voir ci-dessous) |
| `/403`, `*`               | —      | accès refusé, page introuvable |

Le menu latéral s'adapte au rôle (sections Pilotage / Administration / Compte, repliable sur
ordinateur, tiroir sur mobile) ; « Statistiques » (admin) mène à `/admin/statistiques`.
L'en-tête porte le fil d'Ariane, la **cloche des
notifications**, le bouton de thème et le menu du compte (profil, déconnexion).

**Notifications (étape 8b)** — `src/notifications/`, `src/components/notifications/`,
`src/pages/NotificationsPage.jsx`, API `src/api/notificationsApi.js` (les 4 endpoints de
notification-service, aucun autre) :
- **Cloche** : pastille du nombre de non lues (« 9+ » au-delà de 9), nom accessible
  « Notifications, 3 non lues ». Compteur relu toutes les **30 s seulement quand l'onglet est
  visible**, tout de suite au retour sur l'onglet, et après chaque marquage ; en cas d'échec le
  délai double (60 s, 120 s… jusqu'à 5 min).
- **Panneau** : 8 dernières notifications (icône selon le type, texte, date relative « il y a
  5 min », pastille des non lues), clic = marquée comme lue + ouverture de la réclamation, « Tout
  marquer comme lu », lien vers la page. Clavier : focus dans le panneau à l'ouverture, flèches
  haut / bas, **Échap** referme et rend le focus à la cloche ; clic extérieur ou Tab hors du
  panneau le ferment.
- **Toasts** : à l'arrivée d'une notification pendant que l'application est ouverte (repérée par
  son id, plus grand que le dernier connu) ; rien pour l'existant à l'ouverture ; **jamais plus
  de 3** à la fois (au-delà de 3 arrivées d'un coup : un seul résumé « 5 nouvelles notifications »).
- **Service indisponible** : cloche barrée « Notifications (service indisponible) », panneau et
  page avec « Réessayer » ; le reste de l'application n'est pas bloqué (l'ouverture d'une
  réclamation depuis une notification n'attend pas le marquage).
- Limite : si, entre deux relectures (30 s), une notification arrive ET une autre est lue
  ailleurs (autre onglet), le compteur ne monte pas et aucun toast n'est affiché ; la notification
  apparaît quand même dans le panneau et la page.

**Tableaux de bord** (`src/pages/DashboardPage.jsx`, données dans `src/dashboard/dashboardData.js`) —
aucun endpoint dédié : un compte = `totalElements` d'une liste filtrée demandée avec `size=1`.

| Rôle | Contenu |
|------|---------|
| Client | en cours de traitement, **à valider par vous** (résolues), clôturées ; répartition par statut (liens filtrés) ; dernière activité ; bouton « Nouvelle réclamation » (état vide illustré si aucune réclamation) |
| Agent | à confirmer (`toConfirm`), à traiter (ASSIGNED), en cours, **affectées à moi** ; liste de ses réclamations ouvertes ; statuts de ses services |
| Admin | nouvelles à classer, à confirmer, total, utilisateurs par rôle (`GET /api/auth/admin/users`) ; répartition par statut ; résumé du classement automatique (`ai-stats`) |

Chaque bloc se charge indépendamment (squelette, erreur avec « Réessayer »). **Limites dues à
l'API** (signalées, rien n'est inventé) : la liste ne filtre pas par agent affecté, donc « affectées
à moi » lit au plus 100 réclamations ASSIGNED et 100 IN_PROGRESS (`size` maximal) et filtre sur
`assignedAgent.id` ; au-delà, le compte est affiché « ≥ N ». La liste est triée par date de
**création** : « dernière activité » = mises à jour les plus récentes parmi les 100 réclamations
les plus récentes. Pas de tri ni de recherche dans la liste (non proposés par le backend).

**Retours visuels** : toasts (`useToast`, succès 5 s, erreurs jusqu'à fermeture, `role="alert"`)
à la place des bandeaux ; modales de confirmation accessibles (`useConfirm`, `role="alertdialog"`,
piège de focus, Échap) à la place de `window.confirm` : **aucune fenêtre du navigateur n'est
utilisée** ; squelettes de chargement ; états vides illustrés avec une action ; erreurs avec
« Réessayer ». Les erreurs de saisie restent affichées sous les champs.

**Détail en direct (étape R)** — `src/api/claimStream.js` (`fetch` en flux + `SseParser` :
le jeton part dans l'en-tête Authorization, jamais dans l'URL ; EventSource ne le permet pas),
`src/claims/useClaimLiveUpdates.js`, `src/components/claims/LiveIndicator.jsx` :
- à l'ouverture du détail, le flux est ouvert ; chaque événement (regroupés sur 150 ms) relit
  `GET /api/claims/{id}` **sans écran de chargement** ; réponse identique → aucun rendu ; une
  réponse plus ancienne qu'une autre déjà affichée est ignorée ;
- le **brouillon** du commentaire (et du complément) est conservé ; le défilement n'est jamais
  forcé : si la fin des échanges est visible, défilement doux vers le nouveau message, sinon un
  bouton **« Nouveau message »** ; son propre commentaire n'apparaît qu'une fois (liste lue du
  serveur, clé = id) ;
- reconnexion automatique à délai croissant (1 s, 2 s, 4 s… 30 s), relecture complète à chaque
  reconnexion ; après **3 échecs** : **actualisation périodique** (15 s, onglet visible
  seulement) avec un nouvel essai du flux toutes les 2 min ;
- flux fermé en quittant la page ou après 2 min d'onglet caché (« En pause »), tout est relu au
  retour ; accès retiré → « Réclamation introuvable » ; 401 → déconnexion habituelle ;
- indicateur discret « En direct » / « Connexion… » / « Actualisation périodique » / « En
  pause » (`role="status"`, annoncé poliment).

**Statistiques (étape 9b, backend non modifié)** — `src/pages/AdminStatsPage.jsx`, `src/stats/`
(`period.js`, `excelCsv.js`), API `src/api/statsApi.js` (les 6 endpoints de stats-service, aucun
autre) :
- **Période** dans l'adresse : `?periode=7j|30j|90j` (30 jours par défaut, jusqu'à aujourd'hui
  inclus) ou `?periode=perso&du=AAAA-MM-JJ&au=AAAA-MM-JJ`. Dates contrôlées avant tout appel
  (format, 2000-2100, début ≤ fin, 7 ans au plus), message sous le champ. Le filtre s'applique à
  la **date de création** ; les quatre blocs (`overview`, `breakdown`, `timeline`, `agents`) sont
  relus ensemble à chaque changement. Évolution **par jour jusqu'à 92 jours, par semaine
  au-delà** (le service limite à 366 points). Pas d'option « toutes périodes » (l'évolution a
  besoin de bornes) : pour comparer avec les listes, choisir une période personnalisée qui couvre
  tout.
- **Indicateurs**, chacun avec sa définition : total, ouvertes (nouvelles, classées, affectées, en
  cours), résolues, clôturées, rejetées, taux de résolution = (résolues + clôturées) / total,
  délai moyen de **prise en charge** (création → premier passage « En cours ») et de **résolution**
  (création → dernière résolution), en heures avec une décimale ; **« — »** (jamais 0) quand le
  service renvoie `null` (aucune réclamation mesurable).
- **Graphiques maison** (`components/ui/Charts.jsx`, pas de bibliothèque : 4 graphiques simples
  ne justifient pas les ~100 Ko de Recharts) : barres par statut / catégorie / service (valeurs et
  pourcentages écrits, infobulle) ; colonnes **créées (pleines) / résolues (hachurées)**, donc
  sans dépendre de la couleur, infobulle par point et **tableau** des valeurs (lu par les
  lecteurs d'écran, affichable avec « Afficher le tableau »). Les résolues de l'évolution sont
  comptées à la date de leur dernière résolution (réclamations aujourd'hui résolues ou clôturées).
- **Charge des agents** : tableau (agent, affectées sur la période, par statut, ouvertes
  actuellement, délai moyen de résolution), cartes sous 768 px, barres des ouvertes. Une phrase
  rappelle que l'indicateur sert à **répartir la charge, pas à classer les agents**, et que
  « Ouvertes actuellement » **ignore le filtre de période**. Nom affiché à l'écran (admin)
  **suivi du numéro** (« Agent Facturation (n° 23) », `agentId` de l'API) pour distinguer deux
  agents de même nom ; « Agent n° 23 » si le nom est inconnu. Case **« Afficher aussi les agents
  inactifs »** (décochée par défaut, compteur « N agents masqués ») : inactif = aucune réclamation
  créée sur la période ET aucune ouverte ; le graphique « Ouvertes actuellement » ne montre, par
  défaut, que les agents qui en ont au moins une. Remarque : l'API ne renvoie que les agents qui
  ont au moins une réclamation sur la période ou une ouverte ; le compteur du tableau vaut donc
  normalement 0 (la case sert surtout au graphique).
- **Export CSV** : appel authentifié (Blob, jeton dans l'en-tête, jamais dans l'URL) avec la même
  période. Le serveur renvoie de l'UTF-8 sans BOM à virgules ; le frontend l'adapte à **Excel en
  français** (décision utilisateur) : BOM UTF-8, séparateur `;`, décimales à virgule, contenu
  inchangé (mêmes lignes, protection contre les formules conservée). Les agents y sont désignés
  par leur **numéro** (« Agent n° 12 »), ce que la page indique.
- **Resynchroniser** : modale de confirmation (relit l'état du service de réclamations et corrige
  les écarts, sans modifier de réclamation ni notifier), état « en cours », résultat (lues,
  créées, corrigées, déjà à jour) en encadré et en toast, puis chiffres relus ; erreur (409 déjà
  en cours, 502 claim-service indisponible) signalée, chiffres inchangés.
- Lien vers `/admin/ia` pour le module IA (aucun indicateur IA dupliqué). États chargement
  (squelettes), erreur (Réessayer), « Aucune donnée sur cette période » (la charge actuelle reste
  affichée). Agent ou client sur l'adresse → page 403, aucun appel.
- Limite : les jours des préréglages sont ceux du navigateur ; le service les interprète dans son
  fuseau (Africa/Casablanca), identique sur une machine réglée à l'heure du Maroc.

**Détail d'une réclamation** : référence `R-0042`, ancienneté (« Ouverte depuis 3 jours »,
« Clôturée après 5 jours », dates lues dans l'historique), **barre de progression du cycle de vie**
(Nouvelle → Clôturée, étape actuelle `aria-current="step"`, rejet affiché à part), échanges avec
initiales des auteurs (messages internes ambrés), historique en frise (« Système » pour l'IA).

**Listes** : un seul tableau sémantique, affiché en cartes sous 768 px ; lignes entièrement
cliquables (un seul arrêt de tabulation par ligne) ; badges de statut « pastille + libellé ».

### Identité visuelle (« Console de service »)
- **Jetons** dans `src/index.css` : variables CSS (`--surface`, `--fg-muted`, `--accent`…)
  redéfinies pour le thème sombre et exposées en classes Tailwind (`bg-surface`, `text-fg-muted`,
  `border-line`, `bg-accent`, `bg-chart-1`…) : plus besoin de paires `dark:`. Rayons 6 px
  (contrôles) / 8 px (cartes), ombres légères, menu latéral sombre dans les deux thèmes.
- **Couleurs** : graphite (zinc) + un seul accent sarcelle (#0f766e clair / #2dd4bf sombre).
  Contrastes texte ≥ 4,5:1 vérifiés dans les deux thèmes ; couleurs de graphique (#0d9488 /
  #d97706) validées (contraste ≥ 3:1, séparation daltonisme).
- **Typographie** : IBM Plex Sans (interface) et IBM Plex Mono (références, dates, chiffres),
  auto-hébergées via `@fontsource` (sous-ensemble latin, woff2, aucun CDN).
- **Icônes** : `lucide-react` (importées une à une : seules les icônes utilisées sont embarquées).
- **Logo** : bulle + coche (`components/layout/Logo.jsx`, `public/favicon.svg`).
- **Graphiques maison** (`components/ui/Charts.jsx` : barres, barre partie/tout, tuiles) : 7 valeurs
  au plus, une bibliothèque (Recharts ≈ 100 Ko gzip + d3) ne se justifiait pas ; HTML accessible
  (listes chiffrées, `role="img"` étiqueté).
- **Performance** : pages chargées à la demande (`React.lazy`), connexion et inscription
  embarquées ; paquet principal 351 Ko → 298 Ko (104 → 94 Ko gzip).

### Audit Lighthouse (mobile, build de production, API simulée)
| Page | Avant (perf. / access. / bonnes pratiques / SEO) | Après, clair | Après, sombre |
|------|------|------|------|
| /connexion | 100 / 100 / 100 / 91 | 100 / 100 / 100 / 100 | 100 / 100 / 100 / 100 |
| /reclamations | 100 / 100 / 100 / 91 | 98 / 100 / 100 / 100 | 99 / 100 / 100 / 100 |
| /reclamations/42 | 100 / **90** / 100 / 91 | 99 / 100 / 100 / 100 | 98 / 100 / 100 / 100 |
| /admin/utilisateurs | 100 / 100 / 100 / 91 | 99 / 100 / 100 / 100 | 99 / 100 / 100 / 100 |
| / (tableau de bord) | (redirection) | 99 / 100 / 100 / 100 | 99 / 100 / 100 / 100 |

Avant : contraste insuffisant et `<dl>` mal formé sur le détail, `robots.txt` absent. Après :
aussi 99-100 / 100 / 100 / 100 sur /admin/referentiels, /admin/ia et /profil. La performance
varie de ±2 points d'une exécution à l'autre (mesure locale).

**Règles d'affichage des réclamations** (`src/claims/claimRules.js`, copie des règles du
claim-service : les actions interdites sont masquées, le serveur revérifie tout) :

| Action sur le détail | Client (propriétaire) | Agent | Admin |
|----------------------|-----------------------|-------|-------|
| Commentaire public / interne | public seulement ; ne voit jamais les internes | les deux (internes sur fond ambré, badge « Interne ») | les deux |
| Complément d'information (BF9) | réclamation ouverte | — | — |
| Classer (NEW → CLASSIFIED) | — | — | oui |
| Rejeter (NEW → REJECTED) | — | — | oui |
| Corriger catégorie / service | — | CLASSIFIED, ASSIGNED, IN_PROGRESS | idem |
| Affecter (CLASSIFIED, agent facultatif) / réaffecter (ASSIGNED, IN_PROGRESS, agent obligatoire) | — | oui | oui |
| Prendre en charge (ASSIGNED → IN_PROGRESS), Marquer comme résolue (IN_PROGRESS → RESOLVED) | — | oui | oui |
| Clôturer / Rouvrir (RESOLVED → CLOSED / IN_PROGRESS) | oui | — | — |
| Pièces jointes | ajout tant que la réclamation est ouverte et qu'il y en a moins de 5 ; téléchargement toujours | idem | idem |
| Confirmer / Corriger la proposition de l'IA (BF14) | — | classement IA appliqué, non décidé, CLASSIFIED / ASSIGNED / IN_PROGRESS | idem |

**Classification IA (étape 7b, `src/claims/aiRules.js`)** :

| Élément | Client | Agent / admin |
|---------|--------|---------------|
| Catégorie et service | oui | oui |
| Badge | « Classée automatiquement » si `autoClassified` | badge « IA » si `autoClassified` (liste et panneau) |
| Panneau « Classification » : source, proposition, confiance (% tronqué, barre, niveau : faible sous le seuil du modèle, élevée ≥ 85 %, moyenne entre les deux), **seuil du modèle** (`aiPrediction.threshold`, sinon 57 % signalé « valeur par défaut »), version du modèle, décision (« Confirmée par <nom> le … » ; rôle si le nom est inconnu, cas d'un admin) | **jamais** | oui |
| Classement non appliqué (confiance trop faible, catégorie inconnue, service IA indisponible) | rien (la réclamation est « Non classée ») | message clair, sans code technique |
| Boutons **Confirmer** / **Corriger** | jamais | si `canReviewAiClassification` ; « Corriger » ouvre le formulaire de classification existant (bouton Annuler) |
| Auteur `SYSTEM` (classement automatique) dans l'historique et les commentaires | « Système » (les traces internes ne lui sont jamais montrées) | « Système » |

Depuis l'étape 7d, le frontend s'appuie sur les champs de l'étape 7c du claim-service :
`autoClassified` (badges), `toConfirm` (filtre « À confirmer »), `aiPrediction.threshold` (seuil ;
repli `DEFAULT_THRESHOLD` = 0,57 seulement s'il est absent) et `aiPrediction.decidedByName`.
Erreurs : message du serveur précédé de sa nature (« Action non autorisée » 403, « Introuvable »
404, « Action impossible » 409, « Requête invalide » 400) ; les 400 de validation s'affichent sous chaque champ. Après un
409 ou un 404, la réclamation est rechargée (son état a pu changer entre-temps). Une réclamation
non visible affiche « Réclamation introuvable ».

**Pièces jointes** : contrôles côté client avant envoi (PDF, PNG ou JPG, 5 Mo par fichier,
5 par réclamation ; le serveur vérifie en plus la signature du fichier). Le téléchargement se fait
par `fetch` avec l'en-tête `Authorization`, puis enregistrement du fichier reçu (`Blob`) : le jeton
n'apparaît jamais dans une URL (même principe pour l'export CSV de la page « Intelligence
artificielle »). À la création, la réclamation est d'abord enregistrée puis les
fichiers envoyés ; si l'envoi échoue, la page de détail le signale et permet de réessayer.

**Authentification** :
- le jeton est stocké à un seul endroit (`src/auth/tokenStorage.js`) et ajouté automatiquement
  à chaque appel (`src/api/client.js`) ;
- le rôle est lu depuis `GET /api/auth/me` (profil renvoyé par le serveur), jamais décodé du jeton ;
  il ne sert qu'à l'affichage et à la navigation : la vraie protection reste la gateway et l'auth-service ;
- tout 401 reçu avec un jeton (expiré, invalide) déconnecte et renvoie vers la connexion.

**Compromis sur le stockage du jeton** : `sessionStorage`. Le jeton survit au rechargement de la
page et disparaît à la fermeture de l'onglet, mais il reste lisible par du JavaScript : une faille
XSS permettrait de le voler (React échappe l'affichage par défaut, ce qui limite ce risque).
L'alternative plus sûre — un cookie `HttpOnly` posé par le serveur, avec protection CSRF —
demanderait de modifier l'auth-service et la gateway ; elle pourra être adoptée plus tard en ne
changeant que `tokenStorage.js` et `client.js` côté frontend.

**Structure** :
```
frontend/
  index.html, vite.config.js, package.json, .env.example
  src/
    main.jsx, AppRoutes.jsx      point d'entrée et plan des routes
    config.js, navigation.js     URL de l'API, libellés des rôles, menu par rôle, fil d'Ariane, claimRef
    api/                         client HTTP (client.js) et endpoints (authApi.js, claimsApi.js)
    auth/                        jeton, contexte d'authentification, routes protégées
    claims/                      règles d'affichage par rôle et statut, classification IA (aiRules.js),
                                 cycle de vie (lifecycle.js), pièces jointes, messages d'erreur
    dashboard/                   données des tableaux de bord (comptes par statut, etc.)
    components/                  Layout (menu latéral + en-tête), champs, alertes en ligne, thème
    components/layout/           Sidebar, Topbar, Breadcrumbs, UserMenu, AuthLayout, Logo
    components/ui/               Toast, ConfirmDialog, Skeleton, States (vide / erreur), Charts,
                                 Avatar, useFocusTrap, useAsync
    components/claims/           badge de statut, pagination, historique, commentaires, pièces jointes,
                                 actions de statut, classement, affectation, complément,
                                 classification IA (AiClassificationPanel, AiBadge), ClaimLifecycle
    pages/                       tableau de bord, connexion, inscription, profil, réclamations (liste, création,
                                 détail), admin (utilisateurs, référentiels, IA), 403/404
    utils/                       validation et formatage
    test/                        tests Vitest et utilitaires
```

## Routes de l'API Gateway (port 8080)
Le frontend n'appelle que la passerelle. Routes définies dans `config-repo/api-gateway.yml` :

| Chemin           | Service (nom Eureka) | État                |
|------------------|----------------------|---------------------|
| `/api/auth/**`   | auth-service         | disponible          |
| `/api/claims/{id}/stream` (GET) | claim-service (route `claim-stream`) | flux SSE, sans délai de réponse (étape R) |
| `/api/claims/**` | claim-service        | disponible          |
| `/api/notifications/**` | notification-service | disponible (jeton exigé, tous les rôles) |
| `/api/stats/**`  | stats-service        | disponible (ADMIN seulement) |

CORS autorisé pour le frontend React : http://localhost:3000 et http://localhost:5173.
Chaque requête est tracée dans la console de la gateway : `GET /api/auth/me -> 200 (12 ms)`
(méthode, chemin, statut, durée ; jamais le jeton ni les en-têtes).

### Sécurité à la passerelle (JWT)
La gateway vérifie le jeton (signature HS256 avec `JWT_SECRET`, expiration, émetteur) **avant**
de router la requête. Règles dans `config-repo/api-gateway.yml` (`gateway.security`) :

| Accès                    | Routes |
|--------------------------|--------|
| Public (sans jeton)      | `POST /api/auth/register`, `POST /api/auth/login`, `GET /actuator/health`, toutes les pré-requêtes CORS `OPTIONS` |
| Rôle ADMIN               | `/api/auth/admin/**`, `/api/claims/admin/**`, `/api/stats/**` (sinon **403**) |
| Rôle AGENT ou ADMIN      | `/api/claims/categories/**`, `/api/claims/services/**` (sinon **403**) |
| Jeton valide             | tout le reste, ex. `GET/PUT /api/auth/me`, le reste de `/api/claims/**` (sinon **401**) |

Erreurs au même format JSON que auth-service :
`{"timestamp":…,"status":401,"error":"Unauthorized","message":"Authentification requise","path":"/api/auth/me"}`
(messages : `Authentification requise`, `Jeton invalide ou expiré`, `Accès refusé : droits insuffisants`).

**En-têtes transmis aux services** (requêtes authentifiées) : `X-User-Id` (id utilisateur),
`X-User-Email`, `X-User-Role`, plus l'en-tête `Authorization` d'origine. Tout en-tête `X-User-*`
envoyé par le client est **supprimé** : impossible d'usurper une identité ou un rôle.

**Limite connue — pas de révocation des jetons :** la gateway ne consulte pas la base. Un compte
désactivé, ou dont le rôle a changé, garde un jeton valide jusqu'à son expiration
(`JWT_EXPIRATION`, 1h par défaut). auth-service refuse toutefois `/api/auth/me` à un compte désactivé.

## API d'authentification (auth-service, via la gateway)

| Méthode | Chemin                               | Accès     | Description |
|---------|--------------------------------------|-----------|-------------|
| POST    | `/api/auth/register`                 | public    | inscription d'un client (rôle CLIENT imposé) |
| POST    | `/api/auth/login`                    | public    | renvoie `accessToken` (JWT HS256), `expiresIn`, `user` |
| GET     | `/api/auth/me`                       | connecté  | profil de l'utilisateur connecté |
| PUT     | `/api/auth/me`                       | connecté  | `name`, et/ou `newPassword` avec `currentPassword` |
| GET     | `/api/auth/admin/users`              | ADMIN     | liste des utilisateurs |
| POST    | `/api/auth/admin/users`              | ADMIN     | créer un compte `AGENT` ou `ADMIN` |
| PATCH   | `/api/auth/admin/users/{id}/role`    | ADMIN     | `{"role":"AGENT"}` |
| PATCH   | `/api/auth/admin/users/{id}/status`  | ADMIN     | `{"active":false}` |

Erreurs au format JSON : `{timestamp, status, error, message, path, fieldErrors?}` —
400 (validation), 401 (non authentifié, identifiants incorrects), 403 (droits insuffisants,
compte désactivé), 404, 409 (email déjà utilisé).

### Tester avec Invoke-RestMethod (PowerShell)
```powershell
$G = "http://localhost:8080"
$json = "application/json; charset=utf-8"
# Affiche le code et le corps JSON d'une erreur (PowerShell 5.1 : le corps est dans ErrorDetails)
function Show-Error { param($e) "{0} {1}" -f [int]$e.Exception.Response.StatusCode, $e.ErrorDetails.Message }

# Inscription et connexion : publiques
Invoke-RestMethod -Method Post "$G/api/auth/register" -ContentType $json `
  -Body '{"name":"Client Test","email":"client@test.local","password":"motdepasse123"}'
$T = (Invoke-RestMethod -Method Post "$G/api/auth/login" -ContentType $json `
  -Body '{"email":"client@test.local","password":"motdepasse123"}').accessToken

# Sans jeton → 401 (réponse de la gateway)
try { Invoke-RestMethod "$G/api/auth/me" } catch { Show-Error $_ }
# Avec jeton → 200 + profil
Invoke-RestMethod "$G/api/auth/me" -Headers @{ Authorization = "Bearer $T" }
# Jeton falsifié → 401 « Jeton invalide ou expiré »
try { Invoke-RestMethod "$G/api/auth/me" -Headers @{ Authorization = "Bearer $($T.Substring(0, $T.Length - 4))AAAA" } } catch { Show-Error $_ }
# Client sur l'administration → 403, même en ajoutant un faux X-User-Role
try { Invoke-RestMethod "$G/api/auth/admin/users" -Headers @{ Authorization = "Bearer $T"; "X-User-Role" = "ADMIN" } } catch { Show-Error $_ }

# Admin (remplacer par les valeurs de votre .env) → 200 + liste
$A = (Invoke-RestMethod -Method Post "$G/api/auth/login" -ContentType $json `
  -Body '{"email":"VOTRE_ADMIN_EMAIL","password":"VOTRE_ADMIN_PASSWORD"}').accessToken
Invoke-RestMethod "$G/api/auth/admin/users" -Headers @{ Authorization = "Bearer $A" }
```

### Tester avec curl (PowerShell)
```powershell
$G = "http://localhost:8080"

# Inscription d'un client
curl.exe -s -X POST "$G/api/auth/register" -H "Content-Type: application/json" `
  -d '{\"name\":\"Client Test\",\"email\":\"client@test.local\",\"password\":\"motdepasse123\"}'

# Connexion → récupérer le jeton
$login = curl.exe -s -X POST "$G/api/auth/login" -H "Content-Type: application/json" `
  -d '{\"email\":\"client@test.local\",\"password\":\"motdepasse123\"}' | ConvertFrom-Json
$T = $login.accessToken

# Profil avec et sans jeton (200 puis 401)
curl.exe -s "$G/api/auth/me" -H "Authorization: Bearer $T"
curl.exe -s -i "$G/api/auth/me"

# Un client sur l'administration → 403
curl.exe -s -i "$G/api/auth/admin/users" -H "Authorization: Bearer $T"

# Admin initial (identifiants de .env) → liste des utilisateurs
$admin = curl.exe -s -X POST "$G/api/auth/login" -H "Content-Type: application/json" `
  -d "{\`"email\`":\`"$env:ADMIN_EMAIL\`",\`"password\`":\`"$env:ADMIN_PASSWORD\`"}" | ConvertFrom-Json
curl.exe -s "$G/api/auth/admin/users" -H "Authorization: Bearer $($admin.accessToken)"
```
(Pour la dernière commande, remplacer `$env:ADMIN_EMAIL` / `$env:ADMIN_PASSWORD` par les valeurs
de votre `.env`, ou les définir d'abord dans la session PowerShell.)

## API des réclamations (claim-service, via la gateway)
Tous les chemins sont sous `/api/claims`. claim-service identifie l'appelant par les en-têtes
`X-User-Id`, `X-User-Email`, `X-User-Role` posés par la gateway (absents → 401).

| Méthode | Chemin | Accès | Description |
|---------|--------|-------|-------------|
| POST  | `/api/claims` | CLIENT | soumettre `{title, description}` → 201, statut `CLASSIFIED` (classement IA) ou `NEW` (BF6, BF16-BF19) |
| GET   | `/api/claims?status=&toConfirm=&page=0&size=20` | tous | réclamations **visibles**, plus récentes d'abord, `size` ≤ 100 (BF7, BF11) ; `toConfirm=true` (AGENT/ADMIN, 403 pour un client) : classements IA ni confirmés ni corrigés, combinable avec `status` |
| GET   | `/api/claims/{id}` | tous | détail + historique + commentaires + pièces jointes (BF8) |
| POST  | `/api/claims/{id}/complements` | CLIENT propriétaire | `{text}` ajouté à la description, réclamation ouverte (BF9) |
| POST  | `/api/claims/{id}/comments` | tous | `{content, internal?}` ; `internal: true` réservé aux agents/admins (BF13) |
| PATCH | `/api/claims/{id}/status` | selon transition | `{status, note?}` (BF12) |
| PUT   | `/api/claims/{id}/classification` | ADMIN (NEW) ; AGENT/ADMIN (correction) | `{categoryId, serviceId?}` (BF14) ; sur une classification IA, enregistre la correction |
| POST  | `/api/claims/{id}/classification/confirmation` | AGENT/ADMIN | confirme la catégorie et le service proposés par l'IA (BF14) ; 409 si déjà confirmée / corrigée ou classement non IA |
| PUT   | `/api/claims/{id}/assignment` | AGENT/ADMIN | `{serviceId, agentId?}` (BF15, BF23) |
| POST  | `/api/claims/{id}/attachments` | tous (si visible) | multipart, partie `files` (un ou plusieurs fichiers) |
| GET   | `/api/claims/{id}/attachments/{attachmentId}` | tous (si visible) | téléchargement |
| GET   | `/api/claims/{id}/stream` | tous (si visible, sinon 404) | flux SSE des changements (étape R, voir « Mises à jour en direct ») |
| GET   | `/api/claims/categories`, `/api/claims/services`, `/api/claims/services/{id}/agents` | AGENT, ADMIN | listes déroulantes |
| POST/PUT/DELETE | `/api/claims/admin/services[/{id}]` | ADMIN | `{name, description?}` (BF22) |
| POST/PUT/DELETE | `/api/claims/admin/categories[/{id}]` | ADMIN | `{name, description?, serviceId}` (BF22) |
| POST  | `/api/claims/admin/services/{id}/agents` | ADMIN | rattacher un agent `{agentId, agentName}` |
| DELETE | `/api/claims/admin/services/{id}/agents/{agentId}` | ADMIN | détacher un agent |
| GET   | `/api/claims/admin/ai-stats` | ADMIN | chiffres du classement automatique (tableau de bord, BF25) |
| GET   | `/api/claims/admin/stats-snapshot?page=&size=` | ADMIN | état de chaque réclamation + dates d'étape (historique), pour la resynchronisation de stats-service ; trié par id, `size` 1-500 (200 par défaut) ; sans donnée personnelle |
| GET   | `/api/claims/admin/ai-feedback/export` | ADMIN | export CSV des confirmations et corrections (BF20) |

Données initiales : services et catégories **Facturation**, **Support technique**, **Livraison**
(chaque catégorie est traitée par le service du même nom).

### Cycle de vie (diagramme d'états du cahier des charges)
| Transition | Déclencheur | Qui |
|------------|-------------|-----|
| `NEW → CLASSIFIED` | `PUT …/classification` (classement manuel, source `MANUAL`) | ADMIN |
| `NEW → REJECTED` | `PATCH …/status` (demande invalide) | ADMIN |
| `CLASSIFIED → ASSIGNED` | `PUT …/assignment` avec un `agentId` | AGENT, ADMIN |
| `ASSIGNED → IN_PROGRESS` | `PATCH …/status` (prise en charge) | AGENT, ADMIN |
| `IN_PROGRESS → RESOLVED` | `PATCH …/status` | AGENT, ADMIN |
| `RESOLVED → CLOSED` | `PATCH …/status` (validée) | CLIENT propriétaire **uniquement** |
| `RESOLVED → IN_PROGRESS` | `PATCH …/status` (rouverte) | CLIENT propriétaire **uniquement** |

- Toute autre transition → **409**. Transition existante mais rôle non autorisé → **403**.
- Chaque changement de statut est enregistré dans l'historique (ancien, nouveau, auteur, rôle,
  note, date), y compris la création (`null → NEW`).
- **Réaffectation** (`ASSIGNED` ou `IN_PROGRESS`) : le statut est **conservé**, un agent est
  obligatoire, et l'affectation est tracée dans un commentaire interne automatique.
- **Correction de classification** (`CLASSIFIED`, `ASSIGNED`, `IN_PROGRESS`) : le statut est
  conservé, la source passe à `MANUAL`, avec une trace en commentaire interne.
- L'agent désigné doit être rattaché au service choisi (sinon 400).
- Une réclamation `CLOSED` ou `REJECTED` n'accepte plus ni complément, ni commentaire, ni pièce
  jointe (409).

### Règles de visibilité
| Rôle | Voit |
|------|------|
| CLIENT | uniquement ses propres réclamations ; **jamais** les commentaires internes |
| AGENT | les réclamations dont le service fait partie de ses services (rattachement fait par l'admin) **ou** qui lui sont affectées ; donc pas les `NEW` non classées |
| ADMIN | toutes |

Une réclamation hors de portée renvoie **404 partout** (détail, actions, pièces jointes), exactement
comme une réclamation inexistante : son existence n'est jamais révélée. Une action interdite au
rôle sur une réclamation visible renvoie 403.

### Pièces jointes
PDF, PNG, JPG uniquement. Le type est vérifié par la **signature binaire** du fichier, et
l'extension doit correspondre. 5 Mo maximum par fichier (400), 5 fichiers maximum par réclamation
(409). Les fichiers sont stockés dans `CLAIMS_STORAGE_DIR` (hors du dépôt) sous un nom généré
(`<id réclamation>/<uuid>.<ext>`). Le nom d'origine, assaini, ne sert qu'à l'affichage et au
téléchargement (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`).

### Classement automatique (service IA) et repli
À la création, **après** l'enregistrement en base (`NEW`), claim-service appelle
`POST http://localhost:8000/classify` (OpenFeign, en-tête `X-API-Key`, connexion 500 ms + lecture
1 500 ms, aucune nouvelle tentative), hors transaction :

| Réponse du service IA | Résultat pour la réclamation |
|---|---|
| confiance ≥ seuil (0,57) et catégorie connue | `CLASSIFIED`, catégorie + service de la catégorie, source `AI`, `confidenceScore` ; historique `NEW → CLASSIFIED`, auteur `SYSTEM`, note « Classement automatique : Livraison » (sans la confiance, visible du client) |
| confiance sous le seuil / texte inexploitable | reste `NEW` + commentaire **interne** « confiance insuffisante (…) » |
| catégorie absente du référentiel | reste `NEW` + commentaire interne |
| erreur 4xx/5xx, réponse invalide, délai dépassé, service arrêté | reste `NEW` + commentaire interne (motif) |
| disjoncteur ouvert | reste `NEW` **sans appel** (repli immédiat) + commentaire interne |

La création ne peut pas échouer à cause de l'IA ; le client ne voit ni les commentaires internes ni
le détail de la prédiction. `SYSTEM` est un rôle interne (id 0) : refusé dans `X-User-Role`.

**Disjoncteur** (Resilience4j, `config-repo/claim-service.yml`, `resilience4j.circuitbreaker.instances.ai-classifier`) :
sur les 5 derniers appels (au moins 3), ≥ 50 % d'échecs → ouvert 30 s, puis un appel d'essai.
Une confiance basse n'est pas un échec. Désactiver l'IA : `ai-classifier.enabled: false`.

**Prédiction et retour d'information** : table `ai_predictions` (une par réclamation : catégorie
et service proposés, confiance, version du modèle, résultat `APPLIED` / `LOW_CONFIDENCE` /
`UNKNOWN_CATEGORY` / `UNAVAILABLE`, puis décision `CONFIRMED` / `CORRECTED`, catégorie et service
finaux, auteur, date). Visible des agents et admins dans `aiPrediction` du détail. Une correction
(`PUT /classification`) ou une confirmation laisse un commentaire interne.

`aiPrediction` (agents et admins) : `outcome`, `failureReason`, `predictedCategory`,
`predictedService`, `confidence`, `modelVersion`, **`threshold`** (seuil du modèle utilisé pour
cette prédiction, renvoyé par le service IA ; `null` si indisponible ou antérieur à l'étape 7c),
`predictedAt`, `decision`, `finalCategory`, `finalService`, `decidedByRole`, **`decidedByName`**
(nom de l'agent tel que saisi par l'admin lors du rattachement ; `null` pour un admin, dont
claim-service ne connaît pas le nom ; jamais d'e-mail), `decidedAt`.

**Ce que reçoit chaque rôle** (étape 7c) :

| Champ (liste et détail) | Client | Agent / admin |
|---|---|---|
| `category`, `service` | oui | oui |
| `autoClassified` (booléen : la catégorie actuelle vient de l'IA) | oui | oui |
| `classificationSource`, `confidenceScore` | **absents du JSON** | oui |
| `aiPrediction` (détail) | **absent** | oui |
| notes d'historique du classement automatique | sans pourcentage (les anciennes notes « … (99 %) » sont nettoyées à l'affichage) | telles quelles |
| commentaires internes (traces de l'IA) | jamais | oui |

**Export CSV** (`GET /api/claims/admin/ai-feedback/export`, ADMIN) : UTF-8, virgules, champs entre
guillemets, une ligne par confirmation / correction :
`claim_id,title,description,predicted_category,predicted_service,confidence,final_category,final_service,decision,model_version,decided_by_role,decided_at`.
Ni e-mail ni identifiant de client ou d'agent. Un texte commençant par `= + - @` est préfixé d'une
apostrophe (protection contre l'injection de formules dans un tableur). Pour réentraîner :
`title`, `description` et `final_category` correspondent aux colonnes `title`, `description`,
`category` de `services/ai-classifier-service/data/claims.csv`.

**Chiffres** (`GET /api/claims/admin/ai-stats`) : `predictions`, `autoClassified`, `confirmed`,
`corrected`, `awaitingReview`, `sentToManual` (= `lowConfidence` + `unknownCategory` +
`unavailable`), `autoClassificationRate`, `correctionRate` (corrigées / (confirmées + corrigées)).

### Événements (RabbitMQ, vers notification-service et stats-service)
Chaque action est publiée **après validation de la transaction** : `CREATED`, `STATUS_CHANGED`,
`CLASSIFICATION_CHANGED`, `ASSIGNED`, `PUBLIC_COMMENT_ADDED`, `AUTO_CLASSIFIED`,
`CLASSIFICATION_FEEDBACK`. Un commentaire interne ou un classement IA non appliqué ne produit
aucun événement. Voir [Notifications](#notifications-notification-service-via-la-gateway) pour le
format des messages et les destinataires.

### Mises à jour en direct (étape R)
Toutes les personnes qui ont le détail d'une réclamation ouvert voient les nouveaux commentaires,
changements de statut, affectations, compléments, classifications et pièces jointes **sans
recharger la page**.

**Fonctionnement** : flux SSE `GET /api/claims/{id}/stream` (claim-service, relayé par la gateway).
Les événements sont **légers** — `{type, claimId, itemId?}`, jamais le texte d'un commentaire ni
une donnée du modèle d'IA — et partent **après validation de la transaction** (rien si l'action
échoue). À chaque événement, le frontend relit le détail par `GET /api/claims/{id}` : la
visibilité reste exactement celle de l'API.

| Événement SSE | Déclencheur | Reçu par |
|---------------|-------------|----------|
| `ready` | ouverture acceptée | l'appelant |
| `comment-added` | commentaire public (itemId = id) | tous ceux qui voient la réclamation |
| `comment-added` | commentaire **interne**, note interne du classement IA | **agents et admins seulement** |
| `status-changed` | tout changement de statut (manuel, classement, affectation, IA) | tous |
| `assignment-changed` | affectation ou réaffectation | tous |
| `claim-updated` | complément du client, correction de classification | tous |
| `claim-updated` | confirmation d'une classification IA | agents et admins seulement |
| `attachment-added` | pièce jointe ajoutée (itemId si un seul fichier) | tous |
| `access-revoked` | l'appelant ne voit plus la réclamation (réaffectation, agent détaché) | puis flux fermé |
| `token-expired`, `stream-expired`, `replaced`, `shutdown` | expiration du jeton, durée maximale, trop de flux pour l'utilisateur, arrêt du service | puis flux fermé |
| `: ping` (commentaire SSE) | toutes les 25 s | signal de présence |

**Accès** : mêmes règles que le détail — réclamation non visible (autre client, agent sans lien)
→ **404**, en-têtes d'identité absents → 401. L'accès est **revérifié en base** à chaque
événement et à chaque signal de présence. Une erreur reste du JSON même si le client n'accepte
que `text/event-stream`.

**Réglages** (`config-repo/claim-service.yml`, `claims.live.*`) :

| Propriété | Défaut | Rôle |
|-----------|--------|------|
| `heartbeat` | 25s | signal de présence + revérification de l'accès |
| `max-duration` | 15m | durée maximale d'un flux (le frontend se reconnecte) |
| `max-streams-per-user` | 5 | au-delà, le plus ancien flux reçoit `replaced` |
| `max-streams` | 500 | au-delà, 503 (le frontend passe à l'actualisation périodique) |
| `queue-capacity` | 1000 | envois en attente au maximum (au-delà : abandonnés, avec un log) |

**Jeton** : la gateway ne vérifie le jeton qu'à l'ouverture. Elle transmet donc son expiration
(`X-Token-Expires-At`, secondes Unix ; valeur envoyée par le client retirée) et claim-service
ferme le flux à cette heure (`token-expired`). Un flux demandé avec un jeton déjà expiré (la
gateway tolère 60 s de décalage d'horloge) reçoit **401** « Jeton invalide ou expiré » → le
frontend déconnecte (« session expirée »).

**Non bloquant** : les envois passent par un fil dédié avec une file bornée ; une action de
l'utilisateur n'attend jamais un flux et n'échoue jamais à cause de lui. Un client parti est
nettoyé à la première écriture (au plus tard au signal suivant). À l'arrêt de claim-service, tous
les flux sont fermés (`shutdown`) avant l'arrêt progressif du serveur web.

**Gateway** : route dédiée `claim-stream` (`GET /api/claims/{id}/stream`, avant la route
générale) sans délai de réponse (`response-timeout: -1`) ; `text/event-stream` est relayé au fil
de l'eau (pas de mise en mémoire tampon) ; même validation du jeton que partout.

**Frontend** (`/reclamations/:id`) : voir « Détail en direct » dans la section Frontend.

**Script** : `scripts/test-live-updates.ps1` (services lancés) vérifie l'ouverture, la réception
des événements (délai mesuré), les refus d'accès (404 / 401), l'absence de fuite (contenu des
commentaires, commentaire interne vers le client, jetons) et le signal de présence :
```powershell
powershell -ExecutionPolicy Bypass -File scripts\test-live-updates.ps1
powershell -ExecutionPolicy Bypass -File scripts\test-live-updates.ps1 -SkipHeartbeat   # sans l'attente du ping (35 s)
```
Comptes de test `live.*@test.ma` désactivés à la fin ; la réclamation de test reste en base.

**Limites connues** :
- **Une seule instance de claim-service** : les flux sont gardés en mémoire ; avec plusieurs
  instances, un événement n'atteindrait pas les flux ouverts sur une autre (piste : diffusion
  par RabbitMQ, une file par instance).
- Pas de reprise des événements manqués (pas d'identifiant `Last-Event-ID`) : à chaque
  reconnexion, le frontend relit tout le détail.
- La suppression d'une pièce jointe n'existe pas dans l'API : seul l'ajout est diffusé.
- Un agent détaché de son service garde son flux jusqu'au signal de présence suivant (25 s au
  plus) ou au prochain événement de la réclamation.

### Limites connues
- **Confiance dans la gateway** : claim-service ne revalide pas le JWT ; il croit les en-têtes
  `X-User-*`. Le port **8082 ne doit jamais être exposé** : seule la gateway (8080) doit être
  joignable depuis l'extérieur (réseau, pare-feu). Sinon, n'importe qui pourrait se faire passer
  pour un autre utilisateur en posant ces en-têtes lui-même.
- **Agents saisis par l'admin** : claim-service n'appelle pas auth-service. L'admin saisit l'id du
  compte agent (visible dans `/admin/utilisateurs` ou `GET /api/auth/admin/users`) et son nom.
  Rien ne vérifie que ce compte existe, est actif ou a le rôle AGENT, et un changement de nom
  dans auth-service n'est pas répercuté. Détacher un agent d'un service ne lui retire pas les
  réclamations qui lui sont déjà affectées.
- Les réclamations non classées par l'IA attendent le tri manuel de l'admin (`NEW → CLASSIFIED`).
- Seules les décisions sur des classements **appliqués** par l'IA alimentent l'export : un tri
  manuel après une confiance trop basse n'y figure pas (piste d'amélioration pour BF20).

### Script de test complet (`scripts/test-claim-service.ps1`)
Teste le claim-service via la gateway en trois blocs (réclamations et statuts, commentaires et
historique, référentiels et pièces jointes) et affiche le résultat de chaque étape, refus attendus
compris (`-> HTTP 404 : ...`). Identifiants admin lus dans `.env`, jamais affichés, comme les jetons.
Gère les particularités de Windows PowerShell 5.1 (corps UTF-8, multipart sans `-Form`, erreurs
« chunked »). Chaque exécution crée deux clients et un agent `@test.ma` qui restent en base
(à désactiver ensuite avec `PATCH /api/auth/admin/users/{id}/status`).
```powershell
powershell -ExecutionPolicy Bypass -File scripts\test-claim-service.ps1
```

### Tester avec Invoke-RestMethod (PowerShell, depuis la racine du projet)
Scénario complet des critères de réussite, avec de vrais jetons. Les identifiants admin sont lus
dans `.env` sans être affichés. Les comptes de test reçoivent des emails uniques.
```powershell
$G = "http://localhost:8080"; $json = "application/json; charset=utf-8"
# Affiche « code corps » d'une erreur. Sous PowerShell 5.1, le corps JSON (accentué) peut s'afficher
# vide : le code HTTP fait foi ; pour voir le message, refaire l'appel avec curl.exe -s.
function Show-Error { param($e) "{0} {1}" -f [int]$e.Exception.Response.StatusCode, $e.ErrorDetails.Message }
function Api($method, $path, $token, $body) {
  $p = @{ Method = $method; Uri = "$G$path"; Headers = @{ Authorization = "Bearer $token" } }
  if ($body) { $p.ContentType = $json; $p.Body = ($body | ConvertTo-Json) }
  Invoke-RestMethod @p
}
function Login($email, $password) {
  (Invoke-RestMethod -Method Post "$G/api/auth/login" -ContentType $json `
    -Body (@{ email = $email; password = $password } | ConvertTo-Json)).accessToken
}
# Identifiants admin lus dans .env (rien n'est affiché)
$cfg = @{}; Get-Content .env | Where-Object { $_ -match '^\s*([A-Z_]+)=(.*)$' } | ForEach-Object { $cfg[$Matches[1]] = $Matches[2].Trim() }
$A = Login $cfg.ADMIN_EMAIL $cfg.ADMIN_PASSWORD

# Comptes de test : deux clients et un agent
$n = Get-Random; $pw = "motdepasse123"
foreach ($c in "clientA", "clientB") {
  Invoke-RestMethod -Method Post "$G/api/auth/register" -ContentType $json `
    -Body (@{ name = $c; email = "$c-$n@test.local"; password = $pw } | ConvertTo-Json) | Out-Null
}
$agent = Api Post "/api/auth/admin/users" $A @{ name = "Agent Facturation"; email = "agent-$n@test.local"; password = $pw; role = "AGENT" }
$CA = Login "clientA-$n@test.local" $pw; $CB = Login "clientB-$n@test.local" $pw; $AG = Login "agent-$n@test.local" $pw

# L'admin rattache l'agent au service Facturation
$svc = (Api Get "/api/claims/services" $A) | Where-Object name -eq "Facturation"
$cat = (Api Get "/api/claims/categories" $A) | Where-Object name -eq "Facturation"
Api Post "/api/claims/admin/services/$($svc.id)/agents" $A @{ agentId = $agent.id; agentName = $agent.name }

# 1. Le client A crée une réclamation et la voit
$claim = Api Post "/api/claims" $CA @{ title = "Facture en double"; description = "Preleve deux fois en octobre" }
$id = $claim.id; $claim.status                                 # NEW
(Api Get "/api/claims" $CA).content | Select-Object id, title, status
# 2. Le client B ne la voit pas → 404 (même avec un faux X-User-Id, supprimé par la gateway)
try { Api Get "/api/claims/$id" $CB } catch { Show-Error $_ }
try { Invoke-RestMethod "$G/api/claims/$id" -Headers @{ Authorization = "Bearer $CB"; "X-User-Id" = "1"; "X-User-Role" = "ADMIN" } } catch { Show-Error $_ }
# 3. Transition interdite → 409
try { Api Patch "/api/claims/$id/status" $CA @{ status = "CLOSED" } } catch { Show-Error $_ }
# 4. L'admin classe puis affecte au service et à l'agent
(Api Put "/api/claims/$id/classification" $A @{ categoryId = $cat.id }).status          # CLASSIFIED
(Api Put "/api/claims/$id/assignment" $A @{ serviceId = $svc.id; agentId = $agent.id }).status   # ASSIGNED
# 5. L'agent la voit, commente (interne + public), la passe IN_PROGRESS puis RESOLVED
(Api Get "/api/claims" $AG).content | Select-Object id, status
Api Post "/api/claims/$id/comments" $AG @{ content = "Note interne : doublon confirme"; internal = $true }
Api Post "/api/claims/$id/comments" $AG @{ content = "Remboursement lance" }
(Api Patch "/api/claims/$id/status" $AG @{ status = "IN_PROGRESS" }).status
(Api Patch "/api/claims/$id/status" $AG @{ status = "RESOLVED"; note = "Avoir emis" }).status
try { Api Patch "/api/claims/$id/status" $AG @{ status = "CLOSED" } } catch { Show-Error $_ }   # 403 : seul le client clôture
# 6. Le client ne voit pas le commentaire interne, puis clôture
(Api Get "/api/claims/$id" $CA).comments | Select-Object content, internal              # uniquement le public
$closed = Api Patch "/api/claims/$id/status" $CA @{ status = "CLOSED" }
$closed.history | Select-Object oldStatus, newStatus, authorRole, note, changedAt        # NEW → … → CLOSED
# 7. Contrôles de rôle à la gateway : 403
try { Api Get "/api/claims/categories" $CA } catch { Show-Error $_ }
try { Api Post "/api/claims/admin/services" $AG @{ name = "X" } } catch { Show-Error $_ }
```
Pièces jointes (avant la clôture, ou sur une nouvelle réclamation ; PowerShell 5.1 n'a pas
`-Form`, on utilise donc `curl.exe`) :
```powershell
$id2 = (Api Post "/api/claims" $CA @{ title = "Colis abime"; description = "Carton ecrase" }).id
Set-Content -Path "$env:TEMP\test.pdf" -Value "%PDF-1.4`n%%EOF" -NoNewline
curl.exe -s -H "Authorization: Bearer $CA" -F "files=@$env:TEMP\test.pdf;filename=facture.pdf" "$G/api/claims/$id2/attachments"
$att = (Api Get "/api/claims/$id2" $CA).attachments[0].id
curl.exe -s -o "$env:TEMP\copie.pdf" -w "%{http_code}`n" -H "Authorization: Bearer $CA" "$G/api/claims/$id2/attachments/$att"   # 200
curl.exe -s -o NUL -w "%{http_code}`n" -H "Authorization: Bearer $CB" "$G/api/claims/$id2/attachments/$att"                   # 404
Set-Content -Path "$env:TEMP\faux.pdf" -Value "pas un pdf"
curl.exe -s -H "Authorization: Bearer $CA" -F "files=@$env:TEMP\faux.pdf" "$G/api/claims/$id2/attachments"                     # 400
```

## Notifications (notification-service, via la gateway)
BF10 : notifications **dans l'application** (le cahier des charges cite aussi l'e-mail, non
réalisé). Flux : claim-service publie un événement après chaque commit → RabbitMQ →
notification-service calcule les destinataires et enregistre les notifications → le frontend les
lit sous `/api/notifications` (cloche, panneau et page `/notifications` du frontend, étape 8b :
voir la section Frontend).

### Messages RabbitMQ (contrat claim-service → consommateurs)
- Exchange **topic** durable `reclamations.claims`, une clé de routage par type :
  `claim.created`, `claim.status-changed`, `claim.assigned`, `claim.public-comment-added`,
  `claim.classification-changed`, `claim.auto-classified`, `claim.classification-feedback`.
- Corps JSON (`ClaimEventMessage`), messages persistants, `messageId` = `eventId` :
  ```json
  {"eventId":"0786bebe-e119-4e56-87e9-eb52eca48e9b","type":"ASSIGNED","claimId":42,
   "claimTitle":"Double facturation","previousStatus":"CLASSIFIED","status":"ASSIGNED",
   "clientId":7,"agentId":12,"actorRole":"ADMIN","occurredAt":"2026-11-28T12:41:34.174Z",
   "categoryId":1,"categoryName":"Facturation","serviceId":1,"serviceName":"Facturation",
   "agentName":"Agent Dupont","claimCreatedAt":"2026-11-28T10:02:11.508Z"}
  ```
  Les six derniers champs ont été ajoutés à l'étape 9a (statistiques) ; notification-service les
  ignore. **Rien d'autre** : ni description, ni commentaire, ni pièce jointe, ni donnée du modèle
  d'IA (confiance, version), ni e-mail, ni identifiant de l'auteur (vérifié par un test).
- Envoi **non bloquant** : claim-service dépose le message dans une file en mémoire (1 000 au plus)
  vidée par un fil dédié ; la requête HTTP n'attend jamais le broker. RabbitMQ arrêté → log
  `WARN RabbitMQ indisponible : événement … non publié`, la réclamation est enregistrée
  normalement et l'événement est **perdu**. La connexion est rétablie au premier envoi qui suit
  le retour du broker.

### Destinataires
| Événement | Notifié | Type |
|-----------|---------|------|
| Réclamation créée | le client (accusé de réception) | `CLAIM_CREATED` |
| Classée (manuellement ou par l'IA) | le client | `CLAIM_CLASSIFIED` |
| Affectée / réaffectée | l'agent affecté et le client (le client seul si la réclamation est confiée à un service sans agent) | `CLAIM_ASSIGNED` |
| Prise en charge (`IN_PROGRESS`) | le client | `CLAIM_IN_PROGRESS` |
| Résolue | le client | `CLAIM_RESOLVED` |
| Rejetée | le client | `CLAIM_REJECTED` |
| Clôturée par le client | l'agent affecté | `CLAIM_CLOSED` |
| Rouverte par le client | l'agent affecté | `CLAIM_REOPENED` |
| Commentaire public | l'autre partie : l'agent affecté si le client écrit, le client sinon | `NEW_COMMENT` |
| Commentaire interne, classement IA non appliqué, correction de classification, retour sur l'IA | personne | — |

L'auteur d'une action n'est jamais notifié de sa propre action (sauf l'accusé de réception).
Textes courts en français, où seul le titre (tronqué à 80 caractères) figure, par exemple
« La réclamation « Double facturation » vous a été affectée. ».

### API (`/api/notifications`, jeton exigé, tous les rôles)
L'identité vient uniquement des en-têtes `X-User-*` posés par la gateway : chacun ne voit et ne
modifie que **ses** notifications ; celle d'un autre répond **404** (comme une notification
inexistante).

| Méthode + chemin | Réponse |
|------------------|---------|
| `GET /api/notifications?read=&page=&size=` | `{content, page, size, totalElements, totalPages}`, plus récentes d'abord ; `read` absent = toutes, `false` = non lues, `true` = lues ; `size` de 1 à 50 (10 par défaut), sinon 400 |
| `GET /api/notifications/unread-count` | `{count}` |
| `PATCH /api/notifications/{id}/read` | la notification (`read: true`, `readAt`) ; idempotent ; 404 si absente ou d'un autre |
| `PATCH /api/notifications/read-all` | `{updated}` = nombre de notifications passées de non lue à lue |

Notification : `{id, type, message, claimId, claimStatus, read, createdAt, readAt}` (`createdAt` =
date de l'événement).

### Robustesse
- **Idempotence** : contrôle préalable de l'`eventId` et contrainte unique
  `(event_id, recipient_id)` : un message livré deux fois ne crée rien de plus.
- **Dead letter** : la file `notification-service.claim-events`, liée aux 4 clés utiles, porte
  `x-dead-letter-exchange = reclamations.dead-letter`. Un message en échec est retenté 3 fois
  (1 s puis 2 s d'attente), puis rangé dans `notification-service.claim-events.dlq` (visible
  dans l'interface de gestion) ; un événement inexploitable y va directement.
- **Broker arrêté** : notification-service démarre quand même, son API répond, et il retente la
  connexion toutes les 5 s ; les messages en attente dans la file durable sont consommés à la
  reprise. claim-service n'est jamais bloqué (voir plus haut).

### Script de test (`scripts/test-notifications.ps1`)
Rejoue le scénario complet via la gateway et affiche `OK` / `ECHEC` à chaque vérification :
création (client notifié), classement, affectation (agent et client notifiés), commentaire interne
(rien), commentaire public, prise en charge, résolution, clôture par le client (agent notifié),
isolation d'un autre client (404), marquage comme lu et « tout marquer comme lu ». Avec
`-BrokerDown`, il arrête puis relance le conteneur RabbitMQ (création rapide pendant la panne,
reprise des notifications ensuite).
```powershell
powershell -ExecutionPolicy Bypass -File scripts\test-notifications.ps1
powershell -ExecutionPolicy Bypass -File scripts\test-notifications.ps1 -BrokerDown
```
Identifiants admin lus dans `.env`, jamais affichés. Nettoyage : l'agent de test est détaché du
service et les trois comptes de test sont **désactivés** (pas d'endpoint de suppression) ; les
réclamations et notifications de test restent en base.

### Limites connues
- Événements perdus pendant une panne du broker : pas de boîte d'envoi transactionnelle
  (« outbox ») dans claim-service, piste d'amélioration.
- Pas d'e-mail ; pas de purge des anciennes notifications.
- Comme claim-service, le service fait confiance aux en-têtes de la gateway : le port **8083 ne doit
  jamais être exposé**.

## Statistiques (stats-service, via la gateway)
BF24-BF26 : tableau de bord des réclamations pour l'**administrateur** (répartitions, délais, taux,
charge des agents, export CSV). Les indicateurs du **classement IA** restent sur
`GET /api/claims/admin/ai-stats` (page « Intelligence artificielle ») : ils ne sont pas repris ici.

**Principe** : stats-service (port **8084**, base `stats_db`) consomme les événements RabbitMQ de
claim-service et tient un **modèle de lecture** (une ligne par réclamation). Il ne lit jamais la
base de claim-service ; une **resynchronisation** (admin) le remplit ou le corrige depuis
claim-service.

### Modèle de lecture (`claim_stats`, Flyway V1)
| Colonne | Contenu |
|---------|---------|
| `claim_id` | id de la réclamation (clé) |
| `status` | statut courant |
| `category_id`, `category_name`, `service_id`, `service_name` | classification courante (noms copiés) |
| `agent_id`, `agent_name` | agent qui détient la réclamation **maintenant** |
| `created_at` | création |
| `in_progress_at` | **prise en charge** = PREMIER passage à « En cours » |
| `resolved_at` | DERNIER passage à « Résolue » (réouverture puis nouvelle résolution) |
| `closed_at`, `rejected_at` | clôture, rejet |
| `state_at` | date de l'état enregistré (ordre des événements) |
| `source` | `EVENT` ou `RESYNC` (dernière écriture de l'état) |

Aucune donnée personnelle : ni client, ni e-mail, ni titre, ni description, ni commentaire.
Table `processed_events` (`event_id`) : **idempotence** (un événement livré deux fois ne compte
qu'une fois).

### Événements consommés et désordre
- File `stats-service.claim-events` liée à `claim.created`, `claim.status-changed`,
  `claim.assigned`, `claim.classification-changed` ; dead letter
  `stats-service.claim-events.dlq` (3 essais, puis rebut ; événement invalide → rebut direct).
- Chaque événement porte l'**état complet** de la réclamation à sa date (enrichi à l'étape 9a :
  catégorie, service, nom de l'agent, date de création). Un événement plus **ancien** que l'état
  enregistré ne l'écrase pas ; les dates d'étape se cumulent quel que soit l'ordre d'arrivée
  (première prise en charge, dernière résolution). Un `STATUS_CHANGED` reçu avant le `CREATED`
  crée la ligne (date de création portée par l'événement).
- Broker arrêté : le service démarre et répond ; il retente la connexion toutes les 5 s.

### Resynchronisation (admin)
`POST /api/stats/admin/resync` → `{claims, created, updated, unchanged, pages, durationMs}`.
stats-service lit `GET /api/claims/admin/stats-snapshot?page=&size=` (claim-service, ADMIN, pages de
200, dates d'étape tirées de l'**historique des statuts**) directement par Eureka, en relayant
l'identité de l'admin (claim-service revérifie le rôle). Mêmes règles de fusion que les
événements ; **idempotente** (la relancer ne change rien) ; une seule à la fois (409) ;
claim-service indisponible → 502 (la relancer reprend tout). À lancer **une fois après
l'installation** (réclamations antérieures au service) et après une panne de RabbitMQ.
```powershell
# $token = jeton d'un ADMIN (POST /api/auth/login)
Invoke-RestMethod -Method Post http://localhost:8080/api/stats/admin/resync -Headers @{ Authorization = "Bearer $token" }
```

### API (`/api/stats`, ADMIN seulement : 403 pour un agent ou un client)
Filtre facultatif `from` / `to` (`AAAA-MM-JJ`, bornes **incluses**, sur la date de **création**,
fuseau `Africa/Casablanca`) ; date mal formée, hors 2000-2100 ou `from` après `to` → **400**.

| Méthode + chemin | Réponse |
|------------------|---------|
| `GET /api/stats/overview` | `{from, to, total, open, resolved, closed, rejected, averageTakeChargeHours, takeChargeSample, averageResolutionHours, resolutionSample, resolutionRate}` |
| `GET /api/stats/breakdown` | `{byStatus:[{status, count}] (7 statuts), byCategory:[{id, name, count}], byService:[…]}` (« Non classée » / « Non attribué » = `id` null, en dernier) |
| `GET /api/stats/timeline?granularity=day\|week` | `{from, to, granularity, points:[{start, created, resolved}]}` ; 30 derniers jours par défaut ; 366 points au plus (sinon 400) |
| `GET /api/stats/agents` | `{agents:[{agentId, agentName, assigned, byStatus, openNow, averageResolutionHours, resolutionSample}]}` |
| `GET /api/stats/export.csv` | CSV (BF26) |
| `POST /api/stats/admin/resync` | resynchronisation (voir plus haut) |

Définitions : **ouvertes** = NEW, CLASSIFIED, ASSIGNED, IN_PROGRESS ; **délai de prise en charge** =
création → premier « En cours » ; **délai de résolution** = création → dernière résolution, pour les
réclamations RESOLVED ou CLOSED ; **taux de résolution** = (résolues + clôturées) / total ; délais en
heures (une décimale), `null` sans donnée (aucune division par zéro). **Par agent** : agent qui
détient la réclamation maintenant (une réclamation réaffectée compte pour le nouvel agent) ;
`openNow` = sa charge actuelle (ASSIGNED + IN_PROGRESS), **toutes périodes confondues**.

**Export CSV** : RFC 4180, UTF-8, colonnes `section,element,indicateur,valeur` (période, vue
d'ensemble, statuts, catégories, services, agents) ; valeur commençant par `= + - @` préfixée d'une
apostrophe (pas de formule exécutée par le tableur) ; **aucune donnée personnelle** : agents
désignés par leur numéro (« Agent n° 12 »), jamais par leur nom.

### Script de test (`scripts/test-stats.ps1`)
Services lancés (stats-service compris) : resynchronisation, comparaison de `/api/stats` avec les
listes de claim-service (total et chaque statut), trois réclamations de test (clôture, réaffectation,
rejet), mise à jour par les événements, droits (403 / 401), validation de la période, export CSV,
resynchronisation idempotente. Identifiants lus dans `.env` sans être affichés ; comptes de test
`stats.*@test.ma` désactivés à la fin ; les réclamations de test restent (et comptent dans les
statistiques).
```powershell
powershell -ExecutionPolicy Bypass -File scripts\test-stats.ps1
```

### Limites connues
- **Écart possible** entre le modèle de lecture et claim-service si un événement est perdu
  (RabbitMQ arrêté pendant une action : claim-service n'a pas de boîte d'envoi) → lancer la
  **resynchronisation**, qui corrige.
- Une modification faite **pendant** une resynchronisation peut être prise dans le mauvais ordre :
  la relancer suffit.
- La première resynchronisation après des événements aligne les dates d'étape sur l'historique
  de claim-service (différence de quelques millisecondes avec la date de l'événement).
- Agrégats calculés en mémoire à partir des lignes de la période : adapté à quelques dizaines de
  milliers de réclamations (au-delà, passer à des agrégats SQL).
- `processed_events` n'est jamais purgée (une ligne par événement).
- Comme les autres services, stats-service fait confiance aux en-têtes de la gateway : le port
  **8084 ne doit jamais être exposé**.

## Module IA de classification (`services/ai-classifier-service/`)
Classe une réclamation (titre + description, en français) dans une catégorie (Facturation, Support
technique, Livraison) ; le service se déduit de la catégorie (BF16, BF17). Fournit un score de
confiance et un seuil en dessous duquel la réclamation part en classement manuel (BF18, BF19).
API FastAPI (étape 7a) : `POST /classify` (en-tête `X-API-Key`) et `GET /health`, port **8000**,
`127.0.0.1` uniquement, non routée par la gateway ; appelée par claim-service (voir « Classement
automatique » plus haut). Lancement : `.\venv\Scripts\python.exe -m api`.

Résultats (jeu de test, utilisé une seule fois) et analyse détaillée :
[`services/ai-classifier-service/reports/evaluation.md`](services/ai-classifier-service/reports/evaluation.md).

### Installation (une fois)
```powershell
cd services\ai-classifier-service
py -3.12 -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
```
Les commandes ci-dessous appellent directement `.\venv\Scripts\python.exe`, ce qui évite d'activer le
venv (sous PowerShell 5.1, `Activate.ps1` peut être bloqué par la stratégie d'exécution).

### Commandes (depuis `services/ai-classifier-service/`)
```powershell
.\venv\Scripts\python.exe -m classifier.dataset    # data/raw/*.csv -> data/claims.csv + data/splits/ (dédoublonnage, 70/15/15)
.\venv\Scripts\python.exe -m classifier.train      # réglage (CV sur l'entraînement), comparaison (validation), seuil -> model/
.\venv\Scripts\python.exe -m classifier.evaluate   # évaluation finale sur le test -> reports/evaluation.md
.\venv\Scripts\python.exe predict.py "Mon colis n'est jamais arrivé"
.\venv\Scripts\python.exe predict.py --title "Double prélèvement" --description "Débité deux fois" --json
.\venv\Scripts\python.exe -m pytest                # tests (jeu de données, découpage, prédiction, API)
.\venv\Scripts\python.exe -m api                   # API sur http://127.0.0.1:8000 (AI_SERVICE_API_KEY requise)
```
Le modèle (`model/classifier.joblib`, ~1,1 Mo), ses métadonnées (`model/metadata.json`) et le
rapport sont versionnés : `predict.py` et les tests fonctionnent sans réentraîner. Tout est
déterministe (graine 42) : relancer les trois premières commandes redonne les mêmes chiffres
(seuls les temps d'inférence varient).

### Structure
```
ai-classifier-service/
  requirements.txt       versions exactes (Python 3.12)
  data/raw/              réclamations rédigées : une source par catégorie, compléments, cas ambigus annotés
  data/claims.csv        jeu final (id, title, description, category, note) — généré
  data/splits/           train.csv, val.csv, test.csv — générés
  classifier/            config, text (normalisation), dataset, models, confidence, metrics,
                         train, evaluate, predictor (chargement + classification, réutilisable par FastAPI)
  model/                 classifier.joblib (modèle + métadonnées), metadata.json
  reports/               evaluation.md, validation_results.json, figures/ (matrices de confusion, courbe)
  api/                   API FastAPI : settings (.env), main (POST /classify, GET /health), __main__ (uvicorn)
  predict.py             classification en ligne de commande
  tests/                 pytest
```

### Décisions
- Jeu de données rédigé pour le projet (525 réclamations, 175 par catégorie, 9 % de cas ambigus
  justifiés dans `note`) ; règle d'étiquetage des cas ambigus : **le service qui doit agir sur la
  cause principale**. Limites (jeu plus propre que la réalité, scores optimistes) : rapport §8.
- TF-IDF mots + n-grammes de caractères ; comparaison régression logistique / LinearSVC /
  Naive Bayes / base naïve. Retenu : **LinearSVC calibré** (probabilités sigmoïdes).
- Confiance = probabilité calibrée de la catégorie prédite ; **seuil 0,57**, choisi sur la courbe
  précision-couverture de la validation (précision ≥ 95 % avec couverture maximale).
- Texte vide ou de moins de 3 caractères alphanumériques : pas de prédiction, classement manuel.
- Pas de modèle d'embeddings (PyTorch + modèle ≈ 1 Go, gain incertain sur ce volume).

## PostgreSQL (Docker Compose)
Docker Compose sert uniquement aux bases de données et au broker de messages (RabbitMQ).
```powershell
docker compose up -d postgres   # démarrer
docker compose ps               # état : "healthy"
docker compose down             # arrêter (données conservées)
docker compose down -v          # arrêter ET supprimer les données (le script d'init sera rejoué)
```
Une base par service, créée au premier démarrage par `docker/postgres/init/01-create-databases.sql`
(`auth_db`, `claim_db`, `notification_db`, `stats_db`).

**Créer seulement `notification_db` sur un conteneur existant** (idempotent, sans toucher aux
autres bases ni aux données). La requête passe par l'**entrée standard** de psql, sans guillemets
doubles ; `tr` retire l'éventuel BOM que PowerShell ajoute en tête du texte transmis (psql
répondrait sinon « syntax error ») :
```powershell
"SELECT 'CREATE DATABASE notification_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'notification_db')\gexec" | docker exec -i reclamations-postgres sh -c 'tr -d ''\357\273\277'' | psql -v ON_ERROR_STOP=1 -U $POSTGRES_USER -d postgres'
```
Résultat attendu : `CREATE DATABASE` (rien si la base existe déjà).

**Créer seulement `stats_db`** (étape 9a), même forme :
```powershell
"SELECT 'CREATE DATABASE stats_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'stats_db')\gexec" | docker exec -i reclamations-postgres sh -c 'tr -d ''\357\273\277'' | psql -v ON_ERROR_STOP=1 -U $POSTGRES_USER -d postgres'
```

**Volume déjà existant** (le script d'init n'est joué qu'avec un volume vide) : rejouer le script
dans le conteneur. Il est **idempotent** : il ne crée que les bases manquantes et ne touche ni à
`auth_db` ni à ses données.
```powershell
docker exec reclamations-postgres sh -c 'psql -v ON_ERROR_STOP=1 -U $POSTGRES_USER -d postgres -f /docker-entrypoint-initdb.d/01-create-databases.sql'
```
(`$POSTGRES_USER` est lu **dans le conteneur**, grâce aux guillemets simples. Rien à remplacer.)
Vérifier : `docker exec reclamations-postgres sh -c 'psql -U $POSTGRES_USER -d postgres -l'`

Si un PostgreSQL est déjà installé sur la machine, changer `POSTGRES_PORT` dans `.env` (ex. 5433).

## RabbitMQ (Docker Compose)
Image officielle `rabbitmq:4.1-management-alpine`, conteneur `reclamations-rabbitmq`, volume
persistant `rabbitmq-data` (files et messages conservés entre deux redémarrages).
```powershell
docker compose up -d rabbitmq        # démarrer (RABBITMQ_USER / RABBITMQ_PASSWORD lus dans .env)
docker compose ps                    # état : "healthy"
docker stop reclamations-rabbitmq    # simuler une panne du broker
docker start reclamations-rabbitmq   # relancer
```
- AMQP : `localhost:5672` ; interface de gestion : http://localhost:15672 (onglets *Exchanges*
  → `reclamations.claims`, *Queues* → `notification-service.claim-events` et sa `.dlq`).
- Le compte est créé au **premier** démarrage (volume vide) : changer `RABBITMQ_PASSWORD` ensuite
  n'a pas d'effet. Le modifier dans l'interface de gestion, ou repartir de zéro avec
  `docker compose down -v` (ce qui efface aussi les données PostgreSQL).
- Ajouter les variables à `.env` (modèle : `.env.example`), par exemple
  `RABBITMQ_USER=reclamations` et un mot de passe de votre choix.

## Structure
```
config-repo/          configurations centralisées (servies par config-server)
services/             tous les services backend (un sous-dossier chacun)
  config-server/        Spring Cloud Config Server — port 8888
  discovery-service/    Eureka Server — port 8761
  api-gateway/          Spring Cloud Gateway — port 8080
  auth-service/         comptes, JWT, rôles — port 8081 (base auth_db)
  claim-service/        réclamations, statuts, commentaires, affectations, pièces jointes — port 8082 (base claim_db)
  notification-service/ notifications dans l'application (RabbitMQ) — port 8083 (base notification_db)
  stats-service/        statistiques (RabbitMQ, modèle de lecture) — port 8084 (base stats_db)
  ai-classifier-service/ module IA (Python) : jeu de données, modèle, évaluation, API FastAPI — port 8000
frontend/             React + Vite + Tailwind — port 5173
docker/postgres/init/ création des bases PostgreSQL (une par service)
docs/                 cahier des charges
scripts/              scripts de test PowerShell (test-claim-service.ps1, test-notifications.ps1)
docker-compose.yml    PostgreSQL et RabbitMQ
```
