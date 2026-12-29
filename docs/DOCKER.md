# Mode Docker : toute la plateforme en conteneurs

Le mode Docker est un mode **supplémentaire**, ajouté pour le volet DevOps du projet. Le
**lancement local reste la référence** (cahier des charges §6, §9, §11 ; `README.md`,
`scripts/start-all.ps1`). Les deux modes utilisent le même `docker-compose.yml`, les mêmes
conteneurs PostgreSQL et RabbitMQ et les **mêmes bases de travail**.

> ## ⚠️ AVERTISSEMENT : ne jamais lancer `docker compose down -v`
>
> L'option `-v` **supprime les volumes**, dont `postgres-data`, qui contient les **bases de travail**
> (`auth_db`, `claim_db`, `notification_db`, `stats_db`) partagées avec le mode local, et
> `rabbitmq-data`. **Toutes les données seraient perdues.**
>
> Pour arrêter : `docker compose down` (sans `-v`). Pour tout nettoyer, voir
> [Supprimer le mode Docker](#supprimer-le-mode-docker-sans-toucher-aux-données) plus bas.

## 1. Prérequis

- Docker Desktop (WSL 2) démarré, avec au moins **5 Go de mémoire** pour la VM : 7 JVM limitées à
  512 Mo, le service IA et nginx.
- Un fichier `.env` à la racine (copie de `.env.example`, jamais versionné), rempli comme pour le
  mode local. Variables obligatoires : `POSTGRES_USER`, `POSTGRES_PASSWORD`, `RABBITMQ_USER`,
  `RABBITMQ_PASSWORD` (sinon Compose s'arrête avec un message explicite), `JWT_SECRET`
  (≥ 32 caractères) et `AI_SERVICE_API_KEY` (≥ 16 caractères). Si l'une des deux dernières manque,
  ce sont auth-service, la gateway ou le service IA qui refusent de démarrer (voir
  `docker compose logs`), comme en local. Compose ne les exige pas, pour que
  `start-all.ps1 -NoAi` continue de fonctionner sans clé d'IA.
- Les deux modes ne tournent **jamais en même temps**, car ils utilisent tous les deux le port 8080.
  Arrêter d'abord le mode local avec `scripts\stop-all.ps1`.
- Avant un premier lancement sur des données importantes, faire une sauvegarde (§7).

## 2. Commandes

À lancer depuis la racine du dépôt.

| Action | Commande |
|---|---|
| Construire et démarrer (premier plan) | `docker compose up --build` |
| Construire et démarrer (arrière-plan, attend que tout soit sain) | `docker compose up --build -d --wait` |
| État et santé des conteneurs | `docker compose ps` |
| Journaux de tous les services (suivi) | `docker compose logs -f` |
| Journaux d'un service | `docker compose logs -f claim-service` |
| Reconstruire une image puis redémarrer le service | `docker compose up -d --build claim-service` |
| Reconstruire sans cache | `docker compose build --no-cache` |
| Arrêter sans supprimer (redémarrage rapide) | `docker compose stop` |
| Arrêter et supprimer les conteneurs (**données conservées**) | `docker compose down` |
| Repasser au mode local | `docker compose down`, puis `scripts\start-all.ps1` |

Ouvrir ensuite **http://localhost:5173** (frontend). Le premier build prend environ 10 minutes
(téléchargement des dépendances Maven et pip). Les suivants utilisent le cache. Le démarrage
complet prend environ 75 s.

### Supprimer le mode Docker sans toucher aux données

```powershell
# Conteneurs ET images construites par ce projet ; les volumes (données) sont conservés.
docker compose down --rmi local

# Variante plus ciblée : uniquement les conteneurs applicatifs (PostgreSQL et RabbitMQ restent).
docker compose rm -sf frontend api-gateway stats-service notification-service claim-service auth-service ai-classifier-service discovery-service config-server
docker image rm reclamations-frontend reclamations-api-gateway reclamations-stats-service reclamations-notification-service reclamations-claim-service reclamations-auth-service reclamations-ai-classifier-service reclamations-discovery-service reclamations-config-server

# Cache de construction (dépendances Maven, couches intermédiaires) :
docker builder prune
```

> ⚠️ **N'ajoutez jamais `-v`** à `docker compose down`, et ne lancez jamais `docker volume rm` /
> `docker volume prune` sur `reclamations_postgres-data` : ce sont les bases de travail.

## 3. Images

| Composant | Dockerfile | Construction | Exécution | Taille* |
|---|---|---|---|---|
| config-server | `services/config-server/Dockerfile` | `maven:3.9-eclipse-temurin-17` | `eclipse-temurin:17-jre-alpine`, + `config-repo/` | 350 Mo |
| discovery-service | `services/discovery-service/Dockerfile` | idem | idem | 375 Mo |
| api-gateway | `services/api-gateway/Dockerfile` | idem | idem | 366 Mo |
| auth-service | `services/auth-service/Dockerfile` | idem | idem | 422 Mo |
| claim-service | `services/claim-service/Dockerfile` | idem | idem, + `/data/attachments` | 422 Mo |
| notification-service | `services/notification-service/Dockerfile` | idem | idem | 417 Mo |
| stats-service | `services/stats-service/Dockerfile` | idem | idem | 417 Mo |
| ai-classifier-service | `services/ai-classifier-service/Dockerfile` | — | `python:3.12-slim` + `requirements.txt` + modèle | 823 Mo |
| frontend | `frontend/Dockerfile` | `node:22-alpine` (`vite build`) | `nginxinc/nginx-unprivileged:stable-alpine` | 91 Mo |

\* Taille affichée par `docker image ls` (stockage containerd de Docker Desktop).

Règles communes :
- **Build multi-étapes.** Le JDK, Maven et Node ne sont pas dans les images finales.
- **Utilisateur non root** : `app` (uid 100) pour Java et Python, `nginx` pour le frontend.
- **JVM bornée.** `JAVA_OPTS=-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError` avec
  `mem_limit: 512m`, soit environ 384 Mo de tas. Les deux valeurs sont modifiables dans le compose.
- **Cible Java 17**, compilée par le JDK 17 de l'image Maven. Les tests ne sont pas compilés dans
  l'image (`-Dmaven.test.skip=true`) : ils se lancent hors conteneur (§8).
- **Contexte des services Java = racine du dépôt**, car le pom parent est nécessaire. Le filtrage
  se fait par `services/<nom>/Dockerfile.dockerignore`, que BuildKit lit à côté du Dockerfile. C'est
  une liste **blanche** : uniquement les `pom.xml` et `src/main` du module (plus `config-repo/`
  pour config-server). Le contexte envoyé fait entre 26 et 250 Ko. `.git`, `.env`, `target/`,
  les tests, les sauvegardes et les comptes de démonstration ne sont jamais envoyés.
- **Dépôt Maven en cache BuildKit** (`--mount=type=cache`), partagé entre les 7 images.
- **Service IA.** Le modèle versionné (`model/`) est inclus dans l'image. `data/`, `reports/`,
  `tests/` et `venv/` sont exclus par `.dockerignore`.
- **Frontend.** Il est construit avec `VITE_API_URL=/` : les appels deviennent relatifs (`/api/...`)
  et nginx les relaie vers la gateway.
- **Aucun secret dans les images** : tout arrive par l'environnement au démarrage.

## 4. Contenu de `docker-compose.yml`

- **Réseau** `reclamations-backend` (bridge). Les services se joignent par leur nom (`postgres`,
  `rabbitmq`, `config-server`, `discovery-service`, `ai-classifier-service`, `api-gateway`).
- **Volumes** : `postgres-data` et `rabbitmq-data` (les mêmes qu'en mode local). Les pièces jointes
  sont montées depuis le **même dossier de l'hôte** qu'en local : `CLAIMS_STORAGE_DIR`, sinon
  `~/reclamations-data/attachments`.
- **Healthchecks.** Services Java : `/actuator/health` (via `wget`), `start_period` de 120 s.
  Service IA : `/health`. nginx : `/healthz`. PostgreSQL : `pg_isready`. RabbitMQ :
  `check_port_connectivity`.
- **Ordre de démarrage**, imposé par `depends_on: condition: service_healthy` :

  ```
  postgres, rabbitmq ─┐
                      ├─► config-server ─► discovery-service ─┬─► auth-service ───────────┐
                      │                                       ├─► claim-service ◄── IA ───┤
  ai-classifier-service (indépendant)                         ├─► notification-service ───┼─► api-gateway ─► frontend
                                                              └─► stats-service ──────────┘
  ```

  claim-service attend que le service IA soit sain, pour que les premières réclamations soient
  classées. Si le service IA s'arrête ensuite, le repli manuel s'applique (§6).
- **Journaux** : pilote `json-file`, 3 × 10 Mo par conteneur. Politique `restart: unless-stopped`.

## 5. Ports et variables

| Port hôte | Conteneur | Rôle |
|---|---|---|
| **5173** (`FRONTEND_PORT`) | frontend:8080 | interface web (nginx) et relais `/api` |
| **8080** (`GATEWAY_PORT`) | api-gateway:8080 | API Gateway (clients HTTP, scripts de test) |
| 5432 (`POSTGRES_PORT`) | postgres | inchangé, nécessaire au mode local et aux scripts |
| 5672 / 15672 | rabbitmq | inchangés (AMQP, interface de gestion) |
| — | 8888, 8761, 8081–8084, 8000 | **internes uniquement**, non publiés |

Le service IA n'est **ni publié ni enregistré dans Eureka** : seul claim-service l'appelle, sur le
réseau interne, avec la clé `X-API-Key`.

Variables posées par le compose (aucune valeur secrète en clair : uniquement des `${...}` de `.env`) :

| Variable | Valeur en Docker | Valeur en local (défaut) |
|---|---|---|
| `CONFIG_SERVER_URL` | `http://config-server:8888` | `http://localhost:8888` |
| `EUREKA_URL` | `http://discovery-service:8761/eureka/` | `http://localhost:8761/eureka/` |
| `EUREKA_HOSTNAME` | `discovery-service` | `localhost` |
| `CONFIG_REPO_LOCATION` | `file:/config-repo/` (copié dans l'image) | `../../config-repo/` |
| `POSTGRES_HOST` / `POSTGRES_PORT` | `postgres` / `5432` | `localhost` / `.env` |
| `RABBITMQ_HOST` / `RABBITMQ_PORT` | `rabbitmq` / `5672` | `localhost` / `.env` |
| `AI_SERVICE_URL` | `http://ai-classifier-service:8000` | `http://localhost:8000` |
| `AI_SERVICE_HOST` | `0.0.0.0` (réseau interne) | `127.0.0.1` |
| `CLAIMS_STORAGE_DIR` | `/data/attachments` (dossier de l'hôte monté) | `~/reclamations-data/attachments` |
| `JAVA_OPTS` | `-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError` | — |

Secrets lus dans `.env` : `POSTGRES_USER` / `POSTGRES_PASSWORD`, `RABBITMQ_USER` /
`RABBITMQ_PASSWORD`, `JWT_SECRET`, `AI_SERVICE_API_KEY`, `ADMIN_*`. Chaque conteneur ne reçoit que
les variables dont il a besoin : par exemple, `JWT_SECRET` va seulement à auth-service et à la
gateway, `AI_SERVICE_API_KEY` seulement à claim-service et au service IA.

Le code des services n'a pas changé : toutes ces URL étaient déjà paramétrées avec une valeur par
défaut `localhost`, et le mode local garde donc exactement le même comportement.

## 6. Résilience (vérifiée le 2026-12-10)

| Scénario | Mode Docker | Mode local |
|---|---|---|
| Nominal (IA + RabbitMQ) | 201 CLASSIFIED, médiane **46 ms** | 201 CLASSIFIED, médiane 114 ms |
| `docker compose stop ai-classifier-service` | 201 **NEW**, 3 × ~540 ms puis ~27 ms (disjoncteur ouvert) | 201 NEW, médiane 63 ms |
| `docker compose stop rabbitmq` | 201 CLASSIFIED, médiane **44 ms** ; événements perdus (WARN) | 201 CLASSIFIED, médiane 84 ms |

Mesures prises sur 6 créations par scénario, par un client de test, à travers nginx (Docker) ou la
gateway (local).

- **IA arrêtée.** En local, le port fermé refuse la connexion immédiatement. En Docker, le nom
  d'un conteneur arrêté ne se résout plus, et la résolution atteint le délai de connexion de
  500 ms. Après 3 échecs, le disjoncteur s'ouvre et les créations suivantes ne tentent plus l'appel.
  On reste dans tous les cas sous l'exigence des 2 s.
- **RabbitMQ arrêté.** La publication se fait hors du fil de la requête, donc la création n'est pas
  ralentie. L'événement est perdu (limite documentée : pas d'outbox).
  `POST /api/stats/admin/resync` recalcule les statistiques. Pendant l'arrêt, notification-service
  et stats-service répondent 503 sur `/actuator/health`, et Docker les marque `unhealthy` au bout
  de 12 échecs. Leur API reste utilisable, et les notifications reprennent dès le redémarrage du
  broker.

## 7. Sauvegarde et restauration des bases de travail

Les fichiers de sauvegarde vont dans `backups/`, ignoré par Git (données réelles). Pour les créer :

```bash
mkdir -p backups/manuel
for db in auth_db claim_db notification_db stats_db; do
  docker exec reclamations-postgres sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc -f /tmp/$db.dump $db"
  MSYS_NO_PATHCONV=1 docker cp reclamations-postgres:/tmp/$db.dump backups/manuel/$db.dump
  MSYS_NO_PATHCONV=1 docker exec reclamations-postgres rm /tmp/$db.dump
done
```

Avant de restaurer, vérifier le fichier sans rien modifier :
`docker exec -i reclamations-postgres pg_restore -l < backups/manuel/auth_db.dump`. Pour restaurer,
utiliser une **nouvelle base**, par exemple `auth_db_restore` (`createdb`, puis `pg_restore -d`).
N'écraser une base de travail qu'en connaissance de cause.

## 8. Tests

- Tests unitaires et d'intégration, hors conteneurs, inchangés : `mvnw clean verify`,
  `cd frontend; npm test`, `pytest` dans le venv du service IA.
- Parcours de bout en bout contre la pile Docker, par la gateway publiée sur 8080 :
  `scripts\test-notifications.ps1 -BrokerDown` et `scripts\test-stats.ps1`. Ils fonctionnent tels
  quels, puisque les noms de conteneurs `reclamations-postgres` et `reclamations-rabbitmq` sont
  conservés.
- Playwright et le profil `demo` restent liés au mode local (`start-all.ps1 -Demo`). Le mode
  Docker n'active pas le profil `demo`.

## 9. Problèmes fréquents

| Symptôme | Cause et solution |
|---|---|
| `required variable POSTGRES_USER is missing a value` (ou `RABBITMQ_*`) | Variable absente ou vide dans `.env`. |
| auth-service, api-gateway ou ai-classifier-service redémarre en boucle | `JWT_SECRET` (≥ 32 caractères) ou `AI_SERVICE_API_KEY` (≥ 16) absent ou trop court dans `.env` : `docker compose logs <service>`. |
| `Bind for 0.0.0.0:8080 failed: port is already allocated` | Le mode local (ou un autre programme) occupe le port. Lancer `scripts\stop-all.ps1`, ou changer `GATEWAY_PORT` / `FRONTEND_PORT`. |
| Un service Java reste `starting` puis devient `unhealthy` | Mémoire de Docker Desktop insuffisante (Settings → Resources), ou config-server injoignable : `docker compose logs config-server`. |
| La gateway répond 503 juste après le démarrage | Eureka propage encore les instances (jusqu'à 30 s). Attendre et réessayer. |
| Une modification de `config-repo/` n'est pas prise en compte | Le dossier est copié dans l'image : `docker compose up -d --build config-server`, puis redémarrer les services concernés. |
| `PRECONDITION_FAILED` sur une file RabbitMQ | Arguments de file modifiés : supprimer la file dans l'interface de gestion (http://localhost:15672). Même règle qu'en local. |
| Le frontend affiche « session expirée » en boucle | Le jeton date de l'autre mode avec un autre `JWT_SECRET`. Se reconnecter. |
| Pièce jointe introuvable (404) | `CLAIMS_STORAGE_DIR` du `.env` diffère du dossier utilisé en local. Les deux modes doivent pointer vers le même dossier. |
| Le premier build échoue au téléchargement (Maven, pip, npm) | Proxy ou réseau. Relancer `docker compose build` : le cache garde ce qui est déjà téléchargé. |
