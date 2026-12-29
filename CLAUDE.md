# CLAUDE.md — Plateforme intelligente de gestion des réclamations clients

PFA 2026-2027 (EMSI Casablanca, sujet 20). Référence fonctionnelle : `docs/cahier-des-charges.pdf`
(version 2 ; BF1–BF26, besoins non fonctionnels, architecture, UML). **Le relire avant toute nouvelle étape.**
Ne pas faire de choix d'architecture hors cahier des charges sans demander à l'utilisateur.

## Résumé
Plateforme web où les clients soumettent des réclamations, classées automatiquement par un modèle ML
(catégorie + service + score de confiance), puis validées/corrigées par des agents. Repli en classement
manuel si l'IA est indisponible ou peu confiante. Rôles : client, agent, administrateur.

## Architecture (microservices, une base par service)
| Service                | Techno                     | Port  | Base           | Statut   |
|------------------------|----------------------------|-------|----------------|----------|
| config-server          | Spring Cloud Config (native) | 8888 | —            | fait     |
| discovery-service      | Eureka Server              | 8761  | —              | fait     |
| api-gateway            | Spring Cloud Gateway (WebFlux) | 8080 | —          | fait (JWT vérifié) |
| auth-service           | Spring Boot + Security/JWT | 8081  | auth_db        | fait     |
| claim-service          | Spring Boot + OpenFeign + Resilience4j | 8082 | claim_db | fait (avec IA) |
| notification-service   | Spring Boot + AMQP (RabbitMQ) | 8083 | notification_db| fait (8a API, 8b frontend) |
| stats-service          | Spring Boot + AMQP (RabbitMQ) | 8084 | stats_db    | fait (9a API, 9b frontend) |
| ai-classifier-service  | Python / FastAPI / scikit-learn | 8000 | —        | fait (API, 127.0.0.1) |
| frontend               | React + Vite + Tailwind    | 5173  | —              | fait (auth, admin, réclamations, IA, tableaux de bord, refonte F, notifications 8b, statistiques 9b) |

Communication : REST synchrone (OpenFeign, URL fixe, pas d'Eureka) claim-service → ai-classifier-service avec timeout + disjoncteur + repli ;
événements asynchrones RabbitMQ (exchange topic `reclamations.claims`) pour notifications et statistiques (faits).

## API Gateway (point d'entrée unique, seul service appelé par le frontend)
- Starter réactif `spring-cloud-starter-gateway-server-webflux` (nom Spring Cloud 2025.0) ;
  **ne jamais ajouter `spring-boot-starter-web`** au module (incompatible). Préfixe des propriétés :
  `spring.cloud.gateway.server.webflux.*` (l'ancien `spring.cloud.gateway.*` est déprécié).
- Routes et CORS dans `config-repo/api-gateway.yml`, avec `lb://<nom Eureka>` :

  | Chemin            | Service cible      |
  |-------------------|--------------------|
  | `/api/auth/**`    | `lb://auth-service`  |
  | `/api/claims/{id}/stream` (GET) | `lb://claim-service` (route `claim-stream`, sans délai, étape R) |
  | `/api/claims/**`  | `lb://claim-service` |
  | `/api/notifications/**` | `lb://notification-service` |
  | `/api/stats/**`   | `lb://stats-service` |

  Le chemin est transmis **tel quel** (pas de StripPrefix) ; le JWT est vérifié avant le routage
  (voir « Sécurité à la passerelle »). Les contrôleurs des services exposent
  donc `/api/auth/...`, `/api/claims/...`, `/api/stats/...`. Le `spring.application.name` de chaque
  service doit correspondre au nom après `lb://`. Service absent d'Eureka → 503 propre.
- CORS **uniquement à la passerelle** (origines http://localhost:3000 et http://localhost:5173) ;
  ne pas configurer de CORS dans les services en aval (DedupeResponseHeader en filet de sécurité).
- `RequestLoggingFilter` (WebFilter, avant la sécurité) : log `MÉTHODE chemin -> statut (durée)` ;
  n'écrit JAMAIS d'en-tête, de query string ni de jeton (vérifié par un test).
- Import Config Server **non optionnel** (sans config, pas de routes) → lancer config-server avant ;
  `.env` importé comme dans auth-service (pour `JWT_SECRET`).
- Tests : `src/test/resources/application.yml` remplace la config principale (pas de Config Server,
  d'Eureka ni de .env ; secret JWT de test), charge `../../config-repo/api-gateway.yml`, simule les
  instances avec `spring.cloud.discovery.client.simple.instances.*` + WireMock ; jetons de test
  fabriqués par `TestTokens` (valide, expiré, falsifié, mauvais émetteur).

### Sécurité à la passerelle (package `gateway.security`)
- `SecurityConfig` : Spring Security réactif (starter oauth2-resource-server, Nimbus), sans état.
  `NimbusReactiveJwtDecoder` HS256 + validateurs expiration (tolérance 60 s) et émetteur.
- Règles dans `config-repo/api-gateway.yml` (`gateway.security`, record `GatewaySecurityProperties`) :
  - toujours public : `OPTIONS` (pré-requêtes CORS) ;
  - `public-routes` (sans jeton) : `POST /api/auth/register`, `POST /api/auth/login`,
    `GET /actuator/health/**` (règles par méthode : `GET /api/auth/login` exige un jeton) ;
  - `role-rules` (jeton + rôle, sinon 403), évaluées dans l'ordre : `/api/auth/admin/**` → ADMIN ;
    `/api/claims/admin/**` → ADMIN ; `/api/claims/categories/**` et `/api/claims/services/**` →
    AGENT, ADMIN ; `/api/stats/**` → ADMIN (étape 9a ; le commentaire prévoyait AGENT, ADMIN) ;
    `/api/notifications/**` : AUCUNE règle de rôle (les 3 rôles, jeton valide suffit) ;
  - tout le reste (dont `/actuator/info`) : jeton valide, sinon 401.
  Pour une nouvelle règle : ajouter une entrée dans le YAML (rien à coder).
- `JsonSecurityErrorHandler` : 401/403 au format `ApiError` d'auth-service, mêmes messages
  (`Authentification requise`, `Jeton invalide ou expiré`, `Accès refusé : droits insuffisants`),
  en-tête `WWW-Authenticate: Bearer`.
- CORS : Spring Security réutilise `GlobalCorsProperties` (même config que la gateway) pour que
  les 401/403 portent les en-têtes CORS (sinon illisibles par le frontend).
- `UserHeadersFilter` (GlobalFilter, toutes les routes) : supprime TOUT en-tête `X-User-*` envoyé
  par le client, puis ajoute `X-User-Id` (sub), `X-User-Email`, `X-User-Role` depuis le jeton
  validé (et `X-Token-Expires-At` = expiration du jeton, étape R). `Authorization` est conservé. Les futurs services peuvent lire ces en-têtes, mais
  doivent garder leurs propres contrôles (défense en profondeur ; ils ne sont pas exposés
  directement, seule la gateway l'est).

## auth-service (port 8081, base auth_db)
- Packages : `user` (entité `User`, enum `Role`, dépôt), `service` (`AuthService`, `UserService`),
  `security` (`SecurityConfig`, `JwtProperties`, `TokenService`), `web` (contrôleurs, `dto/Dtos`),
  `error` (`ApiError`, `ApiException`, `GlobalExceptionHandler`, `JsonSecurityErrorHandler`),
  `bootstrap` (`AdminAccountInitializer`).
- Endpoints (tous sous `/api/auth`, publics = register et login) :
  | Méthode + chemin                          | Accès   | Rôle |
  |-------------------------------------------|---------|------|
  | `POST /api/auth/register`                 | public  | inscription CLIENT (rôle imposé), 201 |
  | `POST /api/auth/login`                    | public  | `{accessToken, tokenType, expiresIn, user}` |
  | `GET /api/auth/me`                        | connecté | profil |
  | `PUT /api/auth/me`                        | connecté | `{name?, currentPassword?, newPassword?}` |
  | `GET /api/auth/admin/users`               | ADMIN   | liste |
  | `POST /api/auth/admin/users`              | ADMIN   | crée AGENT ou ADMIN (CLIENT refusé, 400) |
  | `PATCH /api/auth/admin/users/{id}/role`   | ADMIN   | `{role}` (pas sur soi-même → 409) |
  | `PATCH /api/auth/admin/users/{id}/status` | ADMIN   | `{active}` (pas sur soi-même → 409) |
- Erreurs : JSON unique `ApiError {timestamp, status, error, message, path, fieldErrors?}` pour
  400/401/403/404/409/500, y compris les 401/403 de Spring Security (`JsonSecurityErrorHandler`).
  Login : même message pour email inconnu et mauvais mot de passe (+ BCrypt factice contre le timing) ;
  compte désactivé → 403, signalé seulement si le mot de passe est correct.
- Schéma : Flyway (`src/main/resources/db/migration/V<n>__*.sql`, compatible PostgreSQL ET H2) ;
  Hibernate en `ddl-auto: validate`. Ne jamais modifier une migration déjà appliquée : en créer une nouvelle.
- Admin initial : créé au démarrage depuis `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` seulement
  s'il n'existe AUCUN admin en base.
- Tests : `src/test/resources/application.yml` (H2 mode PostgreSQL, pas de Config Server/Eureka/.env),
  tests unitaires Mockito (`service/`) et intégration MockMvc (`web/AuthApiIntegrationTest`).

## claim-service (port 8082, base claim_db) — étape 5b, puis classement IA (7a)
- Packages : `domain` (entités + dépôts : `Claim`, `ClaimStatus`, `ClaimWorkflow`, `Category`,
  `ProcessingService` = « Service » du diagramme (nom évitant le conflit avec `@Service`),
  `ServiceAgent`, `Comment`, `StatusHistory`, `Attachment`), `access` (`ClaimAccessPolicy` logique
  pure, `ClaimAccess` chargement 404 + Specification de liste), `service` (`ClaimService`,
  `ReferenceDataService`, `AttachmentService`, `DtoMapper`), `storage` (`AttachmentStorage`,
  `AllowedFileType`, `FileNameSanitizer`, `AttachmentProperties`), `event` (`ClaimEventPublisher`,
  `LoggingClaimEventPublisher`, `ClaimEventDispatcher` après commit), `security` (`CurrentUser`,
  `CurrentUserArgumentResolver`, `UserRole`), `web` (`ClaimController`, `ReferenceDataController`,
  `dto/Dtos`), `error` (`ApiError` identique à auth-service).
- **Pas de Spring Security** : appelant = en-têtes `X-User-Id/Email/Role` de la gateway (absents ou
  invalides → 401). Limite documentée : le port 8082 ne doit jamais être exposé.
- Statuts (diagramme d'états, `ClaimStatus.canTransitionTo` + `ClaimWorkflow`) :
  NEW→CLASSIFIED (ADMIN, via `PUT /{id}/classification`), NEW→REJECTED (ADMIN), CLASSIFIED→ASSIGNED
  (AGENT/ADMIN, via `PUT /{id}/assignment` avec agentId), ASSIGNED→IN_PROGRESS et IN_PROGRESS→RESOLVED
  (AGENT/ADMIN), RESOLVED→CLOSED et RESOLVED→IN_PROGRESS (CLIENT propriétaire SEULEMENT).
  Transition absente → 409 ; existante mais rôle interdit → 403. Tout changement → `StatusHistory`
  (création = null→NEW). `PATCH /status` refuse CLASSIFIED/ASSIGNED (400 : endpoints dédiés).
- Décisions validées par l'utilisateur : tri des NEW par l'ADMIN seul ; réaffectation (ASSIGNED,
  IN_PROGRESS) = statut CONSERVÉ, agent obligatoire, trace en commentaire interne ; correction de
  classification = statut conservé, source MANUAL, trace interne.
- Visibilité : CLIENT = ses réclamations ; AGENT = service ∈ ses services (table `service_agents`)
  OU assignedAgentId = lui ; ADMIN = tout. Non visible → **404 partout** (jamais 403). Commentaires
  internes filtrés EN BASE pour le client. Action interdite au rôle sur réclamation visible → 403.
- Agents : l'admin saisit `agentId` (id auth-service) + `agentName` ; pas d'appel à auth-service (limite
  documentée). L'agent affecté doit être rattaché au service cible (400 sinon).
- Pièces jointes : PDF/PNG/JPG par signature binaire + extension cohérente, 5 Mo (400), 5 par
  réclamation (409), réclamation ouverte (409 si CLOSED/REJECTED). Stockage `CLAIMS_STORAGE_DIR`
  (défaut `~/reclamations-data/attachments`, hors dépôt) sous `<claimId>/<uuid>.<ext>` ; fichier
  supprimé si la transaction échoue. Téléchargement : mêmes règles d'accès (404).
- Événements : `ClaimEventPublisher` appelé après commit (CREATED, STATUS_CHANGED,
  CLASSIFICATION_CHANGED, ASSIGNED, PUBLIC_COMMENT_ADDED) via `ClaimEventDispatcher`. Publication
  RabbitMQ : voir « Événements RabbitMQ (8a) » ci-dessous.
- Données initiales (Flyway V2) : services et catégories Facturation, Support technique, Livraison.
  `Claim` a un `@Version` (conflit concurrent → 409).
- Endpoints : voir README « API des réclamations ». Tests : `ClaimWorkflowTest`,
  `ClaimAccessPolicyTest`, `FileValidationTest`, `ClaimApiIntegrationTest` (MockMvc, en-têtes simulés).
- **Classement automatique (étape 7a, BF16-BF20)**, package `ai` : `AiClassifierClient` (OpenFeign,
  `url = ${ai-classifier.url}`), `AiClassifierFeignConfig` (SANS @Configuration : délais
  `connect-timeout` 500 ms + `read-timeout` 1 500 ms, `Retryer.NEVER_RETRY`, en-tête `X-API-Key`),
  `AiClassificationGateway` (seul point d'appel ; disjoncteur Resilience4j `ai-classifier` ; ne lève
  jamais : `AiCallResult` Disabled / Answered / Failed(`AiFailureReason`)), `AiClassifierProperties`.
  Clé absente ou `ai-classifier.enabled: false` → aucun appel.
- `ClaimIntakeService.submit` (SANS transaction) : `ClaimService.create` (NEW, commit) → appel IA →
  `ClaimService.applyAiResult` (2e transaction). Exception aux étapes 2-3 → reste NEW (log) : la
  création n'échoue jamais à cause de l'IA. APPLIED : NEW→CLASSIFIED par `CurrentUser.SYSTEM`
  (rôle interne `UserRole.SYSTEM`, id 0, autorisé pour NEW→CLASSIFIED dans `ClaimWorkflow`, refusé
  dans X-User-Role, ne voit rien) ; sinon commentaire INTERNE de SYSTEM (motif). Confiance affichée
  TRONQUÉE (`percent`) pour éviter « 57 % < 57 % ».
- Table `ai_predictions` (Flyway V3, entité `AiPrediction`, une par réclamation, noms copiés sans FK) :
  outcome APPLIED / LOW_CONFIDENCE / UNKNOWN_CATEGORY / UNAVAILABLE (+ failure_reason), puis
  decision CONFIRMED / CORRECTED + final_* + decided_by_*. V4 (étape 7c) : `threshold` (seuil
  renvoyé par le service IA, validé dans [0,1]) et `decided_by_name` (nom de l'AGENT copié de
  `service_agents` via `findFirstByAgentIdOrderByIdAsc` ; null pour un admin, nom inconnu ; jamais
  d'e-mail).
- **Données du modèle selon le rôle (7c)** : `DtoMapper.summary/detail(..., staff)`. Client :
  `classificationSource`, `confidenceScore` et `aiPrediction` à null → ABSENTS du JSON
  (`@JsonInclude(NON_NULL)` dans `Dtos`) ; `autoClassified` (booléen) pour tous. Note d'historique
  APPLIED écrite SANS pourcentage depuis 7c ; pour un client, `DtoMapper.history` retire « (NN %) »
  des anciennes notes SYSTEM. Ne jamais réintroduire de donnée du modèle côté client.
- Filtre `GET /api/claims?toConfirm=true` (7c) : `ClaimAccess.awaitingAiReview()` (source AI +
  prédiction APPLIED sans décision (sous-requête) + `REVIEWABLE_STATUSES`) ET `visibleTo` ;
  403 pour un client.
- BF14 : `POST /{id}/classification/confirmation` (staff, prédiction APPLIED non encore décidée, source
  AI, statut CLASSIFIED/ASSIGNED/IN_PROGRESS, sinon 409) ; `PUT /{id}/classification` sur une
  prédiction APPLIED enregistre CORRECTED (ou CONFIRMED si identique), décision la plus récente.
- BF20/BF25 : `AiAdminController` + `AiFeedbackService` : `GET /api/claims/admin/ai-stats`,
  `GET /api/claims/admin/ai-feedback/export` (CSV, colonnes dans `AiFeedbackService.CSV_COLUMNS`, sans
  e-mail ni id client/agent, anti-injection de formules). Admin vérifié aussi dans le service.
- Événements ajoutés : `AUTO_CLASSIFIED`, `CLASSIFICATION_FEEDBACK` ; `ClaimEvent.detail` (court, non
  sensible).
- Tests : `AiClassificationIntegrationTest` (WireMock : haute/basse confiance, catégorie inconnue,
  500, 401, réponse invalide, délai, disjoncteur, confirmation, correction, export, stats, SYSTEM),
  `AiClassifierStoppedTest` (port fermé, disjoncteur de production), `CsvFieldTest`, `DtoMapperTest`
  (7c : masquage client, nettoyage des notes). Le .yml de test
  met `ai-classifier.enabled: false` ; H2 partagé entre contextes → ids de test distincts (50 000+, 90 000+).
- Limites : tri manuel après LOW_CONFIDENCE non exporté ; migrations V3 / V4 testées sur H2, V3
  appliquée aussi sur PostgreSQL (V4 au prochain redémarrage).

### Événements RabbitMQ (étape 8a, package `event`)
- `ClaimEvent` porte `eventId` (UUID, idempotence) et `claimTitle`. `ClaimEventMessage` = contrat
  JSON envoyé (SEULS champs : eventId, type, claimId, claimTitle, previousStatus, status, clientId,
  agentId, actorRole, occurredAt + depuis 9a categoryId, categoryName, serviceId, serviceName,
  agentName, claimCreatedAt ; jamais detail/confiance IA, actorId, e-mail, description,
  commentaire). notification-service ignore les champs ajoutés (ObjectMapper de Boot).
- Instantané pour stats-service (9a) : `StatsSnapshotService` / `StatsSnapshotController`
  `GET /api/claims/admin/stats-snapshot?page=&size=` (ADMIN, ≤ 500, tri id) : état + dates d'étape
  de l'historique (1er IN_PROGRESS, dernier RESOLVED / CLOSED / REJECTED) ; sans client ni titre.
  `StatusHistoryRepository.findByClaimIdInOrderByChangedAtAscIdAsc` ; `StatusHistory.idOfClaim()`
  (PAS `getClaimId()` : un getter « claimId » casse les requêtes dérivées `findByClaimId…`).
  Test : `web/StatsSnapshotIntegrationTest` (ids 76 000+). Clé = `claim.` + type en minuscules avec tirets (`claim.status-changed`).
- `RabbitEventConfig` (`claims.events.rabbitmq.enabled`, défaut true ; **false dans le .yml de
  test**) : exchange topic durable `reclamations.claims`, `Jackson2JsonMessageConverter`,
  `RabbitClaimEventPublisher` **@Primary** (remplace `LoggingClaimEventPublisher`, toujours là).
- Non bloquant : `publish` dépose dans un `ThreadPoolExecutor` 1 fil / file bornée
  (`queue-capacity` 1000), PAS un bean (un bean Executor désactiverait celui de Boot), fermé par
  `close()`. `AmqpException` / file pleine → `WARN`, événement PERDU (pas d'outbox, limite
  documentée). `spring.rabbitmq.connection-timeout: 2s` ; `management.health.rabbit.enabled:
  false` (broker facultatif pour claim-service).
- Tests : `RabbitClaimEventPublisherTest` (champs JSON exacts, routing keys, panne avalée, file
  pleine), `RabbitBrokerDownTest` (port fermé : création < 1 s, WARN journalisé, commentaire
  interne = aucun événement ; ids 70 000+).

### Mises à jour en direct (étape R, package `live`)
- `GET /api/claims/{id}/stream` (`ClaimStreamController`, SSE) : `ClaimAccess.loadVisible` → 404
  comme le détail ; `X-Token-Expires-At` (posé par la gateway) déjà dépassé → 401 « Jeton invalide
  ou expiré » (la gateway tolère 60 s d'horloge : sinon boucle ouverture / fermeture).
- `LiveUpdate {type, claimId, itemId, audience}` : SEULEMENT des ids (jamais de texte ni de donnée
  IA) ; `Audience.STAFF_ONLY` jamais envoyé à un client (commentaire interne, note interne du
  classement IA, confirmation IA). Types SSE : `comment-added`, `status-changed`,
  `assignment-changed`, `claim-updated`, `attachment-added` ; contrôle : `ready`,
  `access-revoked`, `token-expired`, `stream-expired`, `replaced`, `shutdown`.
- `LiveUpdatePublisher.publishAfterCommit` (comme `ClaimEventDispatcher`, erreurs avalées),
  appelé dans `ClaimService` (commentaire, complément, correction / confirmation de
  classification, affectation, `transition()` pour TOUT changement de statut, `internalNote`) et
  `AttachmentService.upload`. INDÉPENDANT de RabbitMQ (contrat vers notification-service inchangé).
- `ClaimStreamRegistry` (SmartLifecycle, phase max : ferme les flux AVANT l'arrêt progressif de
  Tomcat) : un fil d'envoi + file bornée (`queue-capacity`), un fil de signal (`heartbeat` 25 s :
  `: ping`, expiration, revérification de l'accès EN BASE dans une transaction lecture seule →
  `access-revoked`), `max-duration` 15 min (ou expiration du jeton), `max-streams-per-user` 5 (le
  plus ancien reçoit `replaced`), `max-streams` 500 (503). Écriture en échec → flux retiré.
  Registre en MÉMOIRE : une seule instance (limite documentée).
- `GlobalExceptionHandler` : erreurs en `application/json` FIXÉ (sinon 406 avec
  `Accept: text/event-stream`) ; client déconnecté (`AsyncRequestNotUsableException`,
  `DisconnectedClientHelper`) → rien.
- Tests : `live/ClaimStreamIntegrationTest` et `live/ClaimLiveEventsIntegrationTest` (vrai port
  HTTP + `SseTestClient`, heartbeat 300 ms, 2 flux/utilisateur ; ids 80 000+ / 85 000+).
- Gateway : route `claim-stream` (`Path=/api/claims/{id}/stream`, `Method=GET`, AVANT
  `claim-service`, `metadata.response-timeout: -1`) ; `UserHeadersFilter` retire puis pose
  `X-Token-Expires-At` ; test `ClaimStreamRouteTests` (WireMock `withChunkedDribbleDelay` :
  premier morceau reçu avant la fin = pas de tampon ; 401 ; en-tête ; métadonnées).

## notification-service (port 8083, base notification_db) — étape 8a
- Packages : `domain` (`Notification`, `NotificationType`, dépôt), `messaging`
  (`ClaimEventMessage` côté consommateur avec type/statuts/rôle en **String** → type inconnu
  ignoré ; `MessagingProperties` `notifications.messaging.*` ; `RabbitTopologyConfig` ;
  `ClaimEventListener` `@RabbitListener(id = "claim-events")`), `service` (`RecipientResolver`
  logique pure, `NotificationService`, `InvalidEventException`), `security` (`CurrentUser`,
  résolveur X-User-Id / X-User-Role comme claim-service ; SYSTEM refusé), `web`
  (`NotificationController`, `dto/Dtos`), `error` (`ApiError` identique).
- Topologie (déclarée par CE service) : file durable `notification-service.claim-events` liée à
  `claim.created|status-changed|assigned|public-comment-added`, `x-dead-letter-exchange =
  reclamations.dead-letter` (direct) → `notification-service.claim-events.dlq`. Retry 3 essais
  (1 s, ×2), `default-requeue-rejected: false` ; `InvalidEventException` →
  `AmqpRejectAndDontRequeueException`. `recovery-interval: 5s` : démarre et répond sans broker.
  Changer les arguments d'une file existante = PRECONDITION_FAILED (la supprimer d'abord).
- Destinataires (`RecipientResolver`, décisions de l'étape 8a) : CREATED → client (accusé de
  réception) ; STATUS_CHANGED→CLASSIFIED → client (manuel ou IA ; AUTO_CLASSIFIED ignoré) ;
  ASSIGNED → agent affecté + client (client seul sans agent ; « autre agent » si réaffectation) ;
  STATUS_CHANGED→ASSIGNED ignoré (couvert par ASSIGNED) ; statut changé par staff → client ;
  par le CLIENT (CLOSED, réouverture RESOLVED→IN_PROGRESS) → agent affecté seulement ;
  PUBLIC_COMMENT_ADDED → autre partie ; CLASSIFICATION_CHANGED / CLASSIFICATION_FEEDBACK /
  inconnus → personne. L'auteur n'est jamais notifié de sa propre action (sauf accusé de
  réception). Textes français courts, titre seul (≤ 80 car., « … »).
- Idempotence : `existsByEventId` + unique `(event_id, recipient_id)` (Flyway V1). Dates
  tronquées à la microseconde (réponse = relecture).
- API (identité = en-têtes uniquement ; notification d'un autre → **404**) :
  `GET /api/notifications?read=&page=&size=` (plus récentes d'abord, size 1-50, défaut 10, sinon
  400 ; `PageResponse` comme claim-service), `GET /unread-count` → `{count}`,
  `PATCH /{id}/read` (idempotent), `PATCH /read-all` → `{updated}`. Notification :
  `{id, type, message, claimId, claimStatus, read, createdAt, readAt}`.
- `management.health.rabbit` ACTIF ici (DOWN si broker arrêté, le service reste utilisable).
- Tests : `RecipientResolverTest`, `NotificationApiIntegrationTest` (idempotence, isolation,
  marquage, pagination, 401), `ClaimEventListenerTest` (JSON réel de claim-service avec
  `__TypeId__` étranger → type déduit du paramètre, DLQ, topologie), `BrokerDownStartupTest`
  (auto-startup true, port fermé). Le .yml de test : `listener.simple.auto-startup: false`, port 1.
- Gateway : route + `NotificationRouteTests` (401 sans jeton, 3 rôles relayés, X-User-* écrasés).
- Script : `scripts/test-notifications.ps1` (HttpClient, OK/ECHEC, `-BrokerDown` arrête/relance
  le conteneur ; nettoyage = détacher l'agent + DÉSACTIVER les comptes, pas de suppression
  possible ; réclamations et notifications de test restent).
- Limites : pas d'e-mail, pas de purge, événements perdus si broker arrêté, port 8083 à ne jamais
  exposer.
- Disponibilité de RabbitMQ : `rabbitmq-diagnostics ping` répond AVANT l'ouverture du port AMQP
  (vu en réel : événements perdus ~100 ms trop tôt) → healthcheck Compose et script utilisent
  `check_port_connectivity`. Vérifié en réel le 2026-11-28 (32/32 OK avec `-BrokerDown`).

## stats-service (port 8084, base stats_db) — étape 9a
- Packages : `domain` (`ClaimStats` modèle de lecture, `ClaimStatus` avec `isOpen` / `isResolved` /
  `isAgentWorkload`, `ProcessedEvent`, dépôts), `messaging` (`ClaimEventMessage` côté
  consommateur, `MessagingProperties` `stats.messaging.*`, `RabbitTopologyConfig` copié de
  notification-service, `ClaimEventListener` `@RabbitListener(id = "stats-claim-events")`),
  `service` (`StatsIngestionService`, `StatsQueryService`, `StatsCsvExporter`, `ResyncService` +
  `ClaimServiceClientConfig`, `Period`, `StatsProperties` `stats.zone` / `stats.resync.*`),
  `security` et `error` (copiés de notification-service ; `CurrentUser(id, email, role)`), `web`
  (`StatsController`, `dto/Dtos`).
- Table `claim_stats` (une ligne par réclamation, SANS donnée personnelle) + `processed_events`
  (idempotence, jamais purgée). Règles dans `ClaimStats` : `applyState` seulement si la date
  ≥ `state_at` (chaque événement porte l'état COMPLET) ; `recordMilestone` : `in_progress_at` =
  min (prise en charge = 1er IN_PROGRESS, décision utilisateur), `resolved_at` / `closed_at` /
  `rejected_at` = max ; dates d'étape SEULEMENT depuis STATUS_CHANGED (un ASSIGNED d'une
  réclamation déjà en cours ne déplace rien). Dates tronquées à la microseconde.
- Clés écoutées : created, status-changed, assigned, classification-changed (les autres types
  sont ignorés sans erreur) ; statut inconnu / champ manquant → `InvalidEventException` → DLQ.
- Resynchronisation (décision utilisateur : lecture paginée, pas de republication RabbitMQ qui
  notifierait) : `POST /api/stats/admin/resync` → `ResyncService` lit
  `GET /api/claims/admin/stats-snapshot` par `RestClient` `@LoadBalanced` (`http://claim-service`)
  en relayant X-User-Id / Email / Role de l'admin ; fusion par ligne (transaction, 3 essais sur
  conflit `@Version`) avec les mêmes règles (état daté de max(statusChangedAt, updatedAt)) ;
  une seule à la fois (409) ; claim-service en erreur → 502.
- API ADMIN (gateway `/api/stats/** → ADMIN` + `StatsQueryService.requireAdmin` → 403) :
  `overview`, `breakdown`, `timeline` (day|week, 30 j par défaut, ≤ 366 points), `agents`
  (agent ACTUEL ; `openNow` toutes périodes), `export.csv` (agents « Agent n° id », JAMAIS de nom ;
  anti-formules comme `AiFeedbackService.field`). `from` / `to` = jours inclus sur `created_at`,
  fuseau `stats.zone` (Africa/Casablanca). Agrégats en mémoire (Specification + Java).
- Pas de doublon des indicateurs IA (restent dans claim-service `ai-stats`).
- Tests : `StatsIngestionTest` (types, idempotence, désordre, réouverture, DLQ, JSON réel,
  topologie), `StatsApiIntegrationTest` (calculs à la main sur mai 2032, période, 400, 403/401,
  CSV), `ResyncIntegrationTest` (WireMock comme instance `claim-service` via
  `spring.cloud.discovery.client.simple.instances`, `page-size: 2` en test), `BrokerDownStartupTest`.
  H2 partagée : chaque classe a ses ids / dates (1 000+ 2031, 3 000+ 2032, 5 000+ 2033).
- Script : `scripts/test-stats.ps1`.

## ai-classifier-service (étape 6 : données + modèle ; étape 7a : API)
- Python **3.12** (seul installé : 3.12.10, lanceur `py -3.12`), venv `services/ai-classifier-service/venv`
  (ignoré par git ; attention, dans OneDrive il est synchronisé). `requirements.txt` = versions
  exactes (scikit-learn 1.9.1, numpy 2.5.5, pandas 3.1.1, joblib 1.6.0, matplotlib 3.11.2, pytest 9.2.0).
  Appeler `.\venv\Scripts\python.exe` directement (pas d'Activate.ps1 sous PowerShell 5.1).
- Commandes (depuis le dossier) : `-m classifier.dataset` → `-m classifier.train` →
  `-m classifier.evaluate` ; `predict.py "texte"` (`--title`, `--description`, `--json`) ; `-m pytest`.
- Package `classifier/` : `config` (chemins, graine 42, catégories, seuils), `text` (normalisation,
  DANS le pipeline sauvegardé : ne pas renommer/déplacer `normalize_batch` sans réentraîner),
  `dataset` (fusion de `data/raw/*.csv`, dédoublonnage exact + quasi-doublons cosinus char ≥ 0,80
  AVANT découpage, split stratifié 70/15/15), `models` (candidats + grilles), `confidence`
  (courbe précision-couverture, choix du seuil), `metrics`, `train`, `evaluate`, `predictor`
  (`ClaimClassifier.classify(title, description)` → `Prediction` ; à réutiliser par FastAPI).
- Jeu de données : 525 réclamations rédigées par Claude (175/catégorie, 48 ambiguës = 9 %, colonne
  `note`). Règle d'étiquetage des ambiguës : le service qui doit agir sur la cause principale.
  Ajouter des données = éditer `data/raw/`, relancer les 3 commandes (le test change alors).
- Modèle v1.0.0 : TF-IDF mots (1-2) + char_wb (2-5), **LinearSVC C=3 calibré** (sigmoïde, cv 5).
  Comparé à LogReg (égalité val, départage CV) et ComplementNB ; base naïve. Confiance = proba
  calibrée max ; **seuil 0,57** (plus petit seuil avec précision ≥ 95 % sur la validation).
  Texte < 3 caractères alphanumériques → `category=None`, classement manuel.
- Test (79, utilisé UNE fois) : accuracy 94,9 %, F1 macro 94,9 % (naïf 16,5 %) ; seuil → 94,9 %
  de couverture, 97,3 % de précision ; ~16-25 ms par réclamation. Rapport `reports/evaluation.md`
  (régénéré par evaluate ; limites du jeu rédigé en §8).
- **Règle : ne jamais régler quoi que ce soit (grille, normalisation, seuil) d'après le test.**
  Effet de bord connu et conservé : la réduction des répétitions transforme « 100 » en « 00 »
  (sans effet utile ; corriger = réentraîner = réutiliser le test).
- Modèle versionné (`model/classifier.joblib` ~1,1 Mo + `metadata.json`) : tests et predict.py
  fonctionnent sans réentraîner. Pas d'embeddings (torch ≈ 1 Go, refusé comme non raisonnable).
- Limite : pas de notebook d'évaluation (livrable du §11).

### API du service IA (étape 7a) — package `api/`
- `python -m api` (depuis le dossier, venv) : uvicorn, `AI_SERVICE_HOST` (défaut **127.0.0.1**),
  `AI_SERVICE_PORT` (défaut **8000** ; 8083 reste réservé à notification-service, décision utilisateur).
- `api/settings.py` : lit l'environnement puis `../../.env` (racine) et `./.env` (python-dotenv, sans écraser) ;
  **refuse de démarrer** si `AI_SERVICE_API_KEY` < 16 caractères.
- `api/main.py` : `create_app(settings, classifier)` (fabrique, injectable en test) ; modèle chargé
  UNE fois (lifespan) via `ClaimClassifier` (pas de duplication). `POST /classify`
  `{title?, description}` (≤ 150 / ≤ 10 000, sinon 422) exige `X-API-Key` (compare_digest, 401
  sinon) → `{category, service, confidence, threshold, thresholdReached, reason, modelVersion,
  processingTimeMs, probabilities}` (camelCase ; texte vide → category null). `GET /health` public
  `{status, modelVersion, modelName, threshold}`. `/docs` = OpenAPI. Texte jamais journalisé.
- **Pas d'Eureka** (décision utilisateur) : claim-service utilise une URL fixe (`ai-classifier.url`).
  Aucune route gateway vers ce service (ne pas en ajouter).
- Tests : `tests/test_api.py` (TestClient, httpx2 — `httpx` est déprécié par Starlette 1.10).

## Frontend (`frontend/`, port 5173)
- Vite 8, React 19, react-router 7.18 (pas 8 : exige Node ≥ 22.22, la machine a 22.20), Tailwind CSS 4
  (plugin `@tailwindcss/vite`, classes réutilisables `btn-*`, `input`, `card` en `@utility` dans
  `src/index.css`). JavaScript (pas TypeScript). `fetch` natif, pas d'axios. Versions EXACTES dans
  package.json. Tests : Vitest 5 + Testing Library + jsdom 29 (jsdom 31 exige Node ≥ 22.22).
- Lancement : `cd frontend; npm install; npm run dev` ; `npm test` ; `npm run build`.
- `VITE_API_URL` (défaut http://localhost:8080, modèle `frontend/.env.example`) : le frontend
  n'appelle QUE la gateway.
- Structure `src/` : `api/client.js` (fetch + `ApiError` + 401 centralisé ; `body` FormData =
  multipart sans Content-Type forcé ; `responseType: 'blob'` = téléchargement), `api/authApi.js` et
  `api/claimsApi.js` (endpoints, alignés sur les Dtos.java), `auth/tokenStorage.js` (SEUL accès au
  jeton), `auth/AuthContext.jsx` (user lu via GET /me), `auth/RouteGuards.jsx` (`ProtectedRoute
  roles`, `GuestOnlyRoute`, `HomeRedirect`), `navigation.js` (menu par rôle ; `exclude` = sous-chemin
  qui ne surligne pas l'entrée), `claims/` (`claimRules.js`, `attachmentRules.js`, `errors.js`),
  `components/` (+ `components/claims/`, `components/layout/`, `components/notifications/`, `components/ui/`), `dashboard/`, `notifications/`, `pages/`, `utils/` (validation identique au backend,
  formats date/heure/taille), `test/` (setup, `renderApp`, `mockApi`, données `claimDetail`,
  `assignedClaim`, `REFERENCE_HANDLERS`).
- Routes : `/` (tableau de bord par rôle, arrivée après connexion), `/connexion`, `/inscription`, `/profil`, `/notifications`, `/reclamations` et `/reclamations/:id` (tous
  les rôles, contenu selon le rôle), `/reclamations/nouvelle` (CLIENT), `/admin/utilisateurs`,
  `/admin/referentiels`, `/admin/ia` et `/admin/statistiques` (ADMIN), `/403`, `*` (404).
- **Détail en direct (étape R)** : `api/claimStream.js` (`openClaimStream` : fetch + reader,
  `Accept: text/event-stream, application/json`, jeton en en-tête ; 401 → `reportUnauthorized()`
  de `api/client.js` ; `SseParser`), `claims/useClaimLiveUpdates.js` (`LIVE_SETTINGS` modifiable
  par les tests : backoff 1 s→30 s, 3 échecs → polling 15 s onglet visible + nouvel essai 2 min,
  onglet caché 2 min → `paused`, debounce 150 ms ; `ready` → `onResync`, `replaced` → polling,
  404 / `access-revoked` → `onRevoked`), `components/claims/LiveIndicator.jsx`. Dans
  `ClaimDetailPage` : `reload` silencieux (compteur `loadRun`, réponse identique → même objet,
  erreur ignorée si déjà affichée sauf 404) ; `perform` incrémente `loadRun`. `ComplementForm`
  clé = id seul (brouillon conservé) ; `CommentsSection` : ids connus, nouveau message d'un autre
  → `scrollIntoView` doux si la fin (`listEndRef`) est visible, sinon bouton « Nouveau message ».
  Test : `test/live.test.jsx` (12, faux flux contrôlé) ; dans `mockApi`, un flux non simulé
  répond **503** (le détail se comporte comme sans direct, aucune relecture parasite).
- Classification IA (étape 7b, backend NON modifié) :
  - `claims/aiRules.js` = copie des règles serveur : `canReviewAiClassification` (staff,
    `autoClassified`, aiPrediction.outcome APPLIED, decision null, CLASSIFIED/ASSIGNED/IN_PROGRESS),
    `isAiClassified` = `claim.autoClassified === true` (seul champ IA reçu par le client), confiance
    TRONQUÉE comme `ClaimService.percent`, `thresholdOf(prediction)` = `aiPrediction.threshold`
    sinon `DEFAULT_THRESHOLD` 0,57 (`fromApi: false` → « valeur par défaut » affiché),
    `confidenceLevel(value, threshold)` : faible SOUS LE SEUIL d'abord, puis élevée ≥ max(0,85,
    seuil), sinon moyenne ; `decidedByLabel` = `decidedByName`, sinon rôle (« un administrateur »).
    Textes des causes de repli (jamais le code technique).
  - `components/claims/AiClassificationPanel.jsx` (staff seulement) : source, proposition, confiance
    (barre `role="meter"` + badge), seuil du modèle, version, décision (« Confirmée par <nom> le … ») ;
    Confirmer → `POST /{id}/classification/confirmation` ;
    Corriger ouvre `ClassificationPanel` (prop `onCancel`). Si revue possible, le panneau de
    correction autonome est masqué. Passe par `perform` (409/404 → rechargement).
  - `AiBadge` : « IA » (listes, staff) / « Classée automatiquement » (client, détail). Le client ne
    voit ni confiance ni version ni panneau.
  - `config.js` : `AUTHOR_LABELS` = `ROLE_LABELS` + SYSTEM « Système » (utilisé par `authorLabel`) ;
    ne PAS ajouter SYSTEM à `ROLE_LABELS`/`ROLES` (proposé sinon dans l'admin des utilisateurs).
  - `pages/AdminAiPage.jsx` (`/admin/ia`, menu « Intelligence artificielle ») : cartes `ai-stats`,
    export CSV par `exportAiFeedback` (blob + `saveBlob`, jeton jamais dans l'URL).
  - Liste (7d) : case « À confirmer » (agents et admins) → URL `?aconfirmer=1` (avec `statut`,
    `page`) → `claimsApi.list({ toConfirm })` → `toConfirm=true`. Jamais envoyé pour un client
    (même si l'URL le contient). « Nouvelles à classer » (admin) retire ce filtre.
  - Tests : `test/ai.test.jsx` (29 tests ; fixture `clientView` = JSON réel d'un client depuis 7c).
- Réclamations (étape 5c) :
  - une seule liste et un seul détail pour les 3 rôles ; filtre statut + page dans l'URL
    (`?statut=&page=`, 10 par page), plus « À confirmer » pour le staff (`?aconfirmer=1`, 7d).
  - `claims/claimRules.js` = copie de `ClaimStatus`/`ClaimWorkflow`/`ClaimService` (transitions par
    rôle, qui peut classer / corriger / affecter, commentaires internes, complément). Les actions
    interdites sont MASQUÉES (pas tentées) ; à mettre à jour si le workflow serveur change.
    CLASSIFIED/ASSIGNED passent par les formulaires dédiés, jamais par PATCH /status.
  - client : jamais de référentiel (la gateway répondrait 403), jamais de commentaire interne
    (filtré par le serveur ET par `visibleComments`) ; boutons Clôturer/Rouvrir seulement en RESOLVED.
  - détail : `perform(action, texte)` centralise succès/erreur ; 409 ou 404 → rechargement ;
    messages « Action non autorisée » (403), « Introuvable » (404), « Action impossible » (409) ;
    400 par champ via `err.fieldErrors`. Panneaux réinitialisés par `key` (updatedAt + statut).
  - pièces jointes : contrôle client (extension + type MIME, 5 Mo, 5 max) ; téléchargement par
    fetch authentifié → Blob → lien `blob:` temporaire (jamais de jeton dans une URL).
  - auteurs des commentaires et de l'historique : rôle seulement (« Vous » pour soi), le backend
    ne renvoie pas de nom (limite signalée).
  - admin référentiels : agents à rattacher = comptes AGENT actifs de `GET /api/auth/admin/users`.
- Règles : rôle uniquement depuis GET /api/auth/me (jamais décodé du JWT) ; tout 401 reçu AVEC un
  jeton → déconnexion + /connexion (« session expirée ») ; un 401 sans jeton (mauvais mot de passe)
  est juste affiché. Erreurs : `err.message` + `err.fieldErrors` (champ → message) ; 409 → champ email.
- Jeton en `sessionStorage` (compromis documenté dans tokenStorage.js et le README : survit au
  rechargement, effacé à la fermeture de l'onglet, mais lisible en cas de XSS ; alternative =
  cookie HttpOnly, nécessite de modifier le backend).
- Thème sombre (ajout hors cahier des charges, demandé par l'utilisateur) : classe `dark` sur
  `<html>` (`@custom-variant dark` dans `index.css`), `theme/theme.js` (choix en localStorage,
  sinon thème du système), `components/ThemeToggle.jsx` dans l'en-tête, script anti-flash dans
  `index.html`.
- Nouvelle page : route (lazy) dans `AppRoutes.jsx`, entrée `available: true` avec un `to` dans
  `navigation.js`, libellé dans `breadcrumbsFor` (fait ainsi pour Notifications 8b, Statistiques
  9b). Plus aucune entrée « Bientôt » (`available: false` reste possible pour une page future).
- **Statistiques (étape 9b, backend NON modifié)** — `pages/AdminStatsPage.jsx` (`/admin/statistiques`, ADMIN) :
  - `api/statsApi.js` : SEULS les 6 endpoints de stats-service (`overview`, `breakdown`,
    `timeline`, `agents`, `exportCsv` en blob, `resync` POST). Ne pas en inventer.
  - `stats/period.js` : `readPeriod(searchParams, today)` → `{preset, from, to, granularity,
    label, errors}` ; `?periode=7j|30j|90j` (défaut 30j, jusqu'à aujourd'hui, jours du
    NAVIGATEUR) ou `perso&du=&au=` ; `validateCustom` = mêmes règles que `Period.parse` (2000-2100,
    début ≤ fin) + `pointsFor` ≤ 366 ; `granularityFor` : day ≤ 92 jours, sinon week (semaines du
    lundi). Période invalide → aucun appel, export désactivé. Pas d'option « toutes périodes ».
  - Les 4 blocs relus ensemble (`Promise.all`, compteur `run` contre les réponses périmées).
    `formatHours` : une décimale, `null` → « — » (jamais 0). Taux par `formatRate`.
  - Graphiques : `BarList` (statut / catégorie / service / ouvertes par agent) et `ColumnChart`
    (nouveau dans `components/ui/Charts.jsx` : 2 séries, la 2e HACHURÉE (`HATCH`), dessin
    `aria-hidden`, infobulle par point, tableau `sr-only` affichable par `showTable`). Pas de
    bibliothèque de graphiques (choix maintenu).
  - Agents : tableau ARIA + cartes `max-md:` (comme les listes), statuts ASSIGNED / IN_PROGRESS /
    RESOLVED / CLOSED, phrase « répartir la charge, pas classer » + « ignore le filtre de période ».
    `agentLabel` = « Nom (n° id) » (homonymes), « Agent n° id » sans nom. Case « Afficher aussi
    les agents inactifs » (état local, décochée) : tableau filtré par `isActiveAgent` (assigned > 0
    OU openNow > 0) + compteur `agents-hidden` ; graphique limité à openNow > 0. L'API
    (`StatsQueryService.agents`) ne renvoie JAMAIS d'agent avec assigned = 0 ET openNow = 0 :
    le compteur du tableau vaut 0 en réel (vérifié le 2026-11-28).
  - `stats/excelCsv.js` (décision utilisateur) : `parseCsv` (RFC 4180) → `toExcelCsv` = BOM +
    `;` + décimales `0,6667` ; contenu et apostrophes anti-formules inchangés. `Blob.text()` retire
    le BOM : les tests lisent les octets (`arrayBuffer`).
  - Resynchronisation : `useConfirm` (`tone: 'default'`), `ResyncStatus` (en cours `role=status`,
    résultat, erreur `role=alert`) + toast, puis `load()`.
  - Tests : `test/stats.test.jsx` (18, dont homonymes et agents inactifs ; règles de période, « — », CSV Excel, indicateurs, filtre
    et adresse, période invalide, vide, erreur + Réessayer, export authentifié, resync
    annulation / résultat / en cours / erreur, 403 agent et client, menu). `test/setup.js` :
    `asyncUtilTimeout` 5 s (premier chargement `React.lazy` parfois > 1 s en parallèle).
- **Notifications (étape 8b, backend NON modifié)** :
  - `api/notificationsApi.js` : SEULS les 4 endpoints de notification-service (`list({read, page,
    size})`, `unreadCount`, `markRead(id)`, `markAllRead`). Ne pas en inventer.
  - `notifications/NotificationsContext.jsx` : `NotificationsProvider` monté dans `Layout.jsx`
    (branche connectée seulement → arrêt à la déconnexion) ; `useNotifications()` → `{count, error,
    loaded, version, refresh, markRead, markAllRead, markSeen}`. Rafraîchissement par `setTimeout`
    en chaîne : `NOTIFICATION_POLLING.interval` 30 s, rien si `document.visibilityState ===
    'hidden'`, relance immédiate sur `visibilitychange`, délai doublé à chaque échec jusqu'à
    `maxBackoff` 5 min ; une seule requête à la fois (`inFlight`) ; `refreshAfterChange` après un
    marquage. `NOTIFICATION_POLLING` est un objet modifiable : les tests raccourcissent les délais
    (pas de fausses horloges).
  - Nouvelles arrivées : `maxSeenId` = plus grand id connu (établi au 1er chargement sans toast ;
    mis à jour par `markSeen` depuis le panneau et la page) ; hausse du compteur → relecture de 4
    non lues → `toast.notify(message)` pour celles d'id supérieur, ≤ 3, sinon un résumé ;
    `version` + 1 (la page 0 se recharge, le panneau ouvert aussi).
  - `Toast.jsx` : type `notification` (`useToast().notify`, icône cloche, `role="status"`) plafonné
    à `MAX_NOTIFICATION_TOASTS` = 3 (les plus anciens cèdent la place).
  - `components/notifications/NotificationBell.jsx` (pastille `badgeLabel` « 9+ », panneau
    `role="dialog"` non modal, focus à l'ouverture, flèches, Échap → focus sur la cloche, fermeture
    au clic extérieur / Tab hors du panneau, 8 dernières, état dégradé `BellOff`) ;
    `NotificationItem.jsx` (icône du type via `notifications/notificationTypes.js`, « Non lue : »
    en `sr-only`, date `formatRelative(..., { style: 'short' })`) ;
    `notifications/useOpenNotification.js` (marque comme lue SANS attendre, puis navigue vers
    `/reclamations/:claimId`).
  - `pages/NotificationsPage.jsx` (`/notifications`, tous les rôles) : `?filtre=non-lues&page=`,
    `Pagination` (prop `noun`), page vide après marquage → page précédente.
  - Tests : `test/notifications.test.jsx` (15 : pastille, panneau clavier, clic → PATCH + détail,
    tout marquer, état dégradé + Réessayer, toast d'arrivée, résumé > 3, onglet caché, espacement
    des tentatives, page : filtre, pagination, marquage, erreur). Toute requête non simulée répond
    404 dans `mockApi` : dans les autres tests, la cloche est simplement en état dégradé.

### Identité visuelle et composants (étape F, direction « Console de service » choisie par l'utilisateur)
- **Jetons dans `src/index.css`** : variables CSS (`--canvas`, `--surface`, `--surface-2/3`, `--line`,
  `--fg`, `--fg-muted`, `--fg-subtle`, `--accent`, `--danger`… `--sidebar-*`, `--chart-1/2`)
  redéfinies sous `:root.dark`, exposées par `@theme inline` en classes (`bg-surface`,
  `text-fg-muted`, `border-line`, `bg-accent`, `text-accent-soft-fg`, `bg-chart-1`…).
  **Règle : utiliser les classes sémantiques (elles basculent seules en sombre) ; une couleur de
  palette Tailwind brute (statuts, rôles, confiance IA) doit avoir sa paire `dark:`.**
  Contrastes vérifiés : texte ≥ 4,5:1 dans les deux thèmes ; ne pas éclaircir `--fg-subtle`.
- Graphite (zinc) + accent sarcelle unique ; menu latéral sombre dans les deux thèmes. Polices
  IBM Plex Sans / Mono (`@fontsource`, latin, aucun CDN) ; `font-mono` pour références, dates,
  chiffres. Icônes `lucide-react` 1.70.0 (toujours `aria-hidden="true"` si un texte accompagne).
  Utilitaires : `btn-primary|secondary|ghost|danger|success`, `btn-sm`, `btn-icon`, `input`,
  `label`, `card`, `card-title`, `eyebrow`, `link`, `mono`.
- `components/layout/` : `Sidebar` (sections de `navSectionsFor`, repliable, choix en localStorage
  `sidebar`), `Topbar`, `Breadcrumbs` (`breadcrumbsFor` dans navigation.js), `UserMenu` (profil,
  **Déconnexion** — les tests ouvrent d'abord ce menu), `AuthLayout` (connexion/inscription), `Logo`
  (+ `public/favicon.svg`). `Layout.jsx` = coque connectée, menu mobile = dialogue avec piège de focus.
- `components/ui/` : `Toast` (`useToast().success/error`, erreurs persistantes `role="alert"`),
  `ConfirmDialog` (`await useConfirm()({title, message, confirmLabel})`, `role="alertdialog"`,
  focus initial sur Annuler), `Skeleton`, `States` (`EmptyState` avec action, `ErrorState` avec
  Réessayer), `Charts` (`BarList`, `SplitBar`, `StatTile`, maison : pas de bibliothèque),
  `Avatar` (initiales, teinte du rôle), `useFocusTrap`, `useAsync`. Providers dans `AppRoutes.jsx`.
  **Jamais de `window.confirm` / `alert`** ; retours d'action en toasts, erreurs de saisie sous les champs.
- Tableau de bord `/` (`pages/DashboardPage.jsx`, données `dashboard/dashboardData.js`) : comptes =
  `totalElements` des listes filtrées (`size=1`), aucun endpoint dédié. Limites : pas de filtre
  « affecté à moi » côté API (≤ 100 + 100 lus, « ≥ N » au-delà) ; liste triée par création.
- Détail : `claims/lifecycle.js` (`lifecycleOf`, `ageOf`) + `components/claims/ClaimLifecycle.jsx`
  (rejet à part). `claimRef(id)` → `R-0042` (affichage seulement). Listes : UN seul `<table>` avec
  rôles ARIA explicites, cartes sous `md` via `max-md:` (jamais de double rendu : les tests
  cherchent des liens uniques) ; lien du titre étendu à la ligne (`after:absolute`).
- Pages chargées à la demande (`React.lazy` dans AppRoutes, `Suspense` dans les layouts) sauf
  connexion / inscription. Tests : 127 (dont `layout`, `dashboard`, `detail`, `notifications`, `live`, `stats`).
- Audit Lighthouse (mobile, build, API simulée hors dépôt) : accessibilité 100, bonnes pratiques
  100, SEO 100, performance 98-100, clair et sombre (avant : accessibilité 90 sur le détail, SEO 91).

## Démonstration et tests globaux (étape 10)
- Scripts (PowerShell 5.1, UTF-8 **avec BOM**, fonctions communes dans `scripts/lib/Common.ps1` :
  `Read-DotEnv`, `Invoke-Api` / `Invoke-ApiUpload` (HttpClient, `[byte[]]`), `Invoke-Psql` et
  `Invoke-ContainerShell` (SQL / sh par l'ENTRÉE STANDARD, sans BOM), `Assert-DemoMode`,
  `Assert-DemoDatabase`, `Get-PortOwner`). Piège vérifié : .NET Framework écrit un BOM au début de
  l'entrée standard d'un processus si `Console.InputEncoding` est UTF-8 (« ﻿rabbitmqctl: not
  found ») → `Invoke-DockerWithInput` remplace l'encodage le temps de `Process.Start`. Scripts :
  - `start-all.ps1 [-Demo] [-NoAi] [-NoFrontend]` : vérifications (Docker, .env, JAVA_HOME défaut
    `~/.jdks/openjdk-25`, venv, node_modules, ports LISTÉS sans rien tuer), compose, bases créées si
    absentes, une fenêtre par service (`-EncodedCommand` : Start-Process 5.1 ne protège pas les
    espaces), attente de santé, sortie copiée dans `.run/logs/`, état (mode, PID, date de
    démarrage) dans `.run/platform.json` ; vérifie le routage gateway (503 tant qu'Eureka n'a pas
    propagé).
  - `stop-all.ps1 [-Infra]` : SEULEMENT les PID enregistrés ET de même date de démarrage
    (taskkill /T, puis /F après 20 s) ; processus restant sur un port arrêté seulement si sa ligne
    de commande contient le chemin du dépôt.
  - `reset-demo.ps1` (confirmation `DEMO`), `seed-demo.ps1`, `shift-demo-dates.ps1` (confirmation
    `OUI`), `run-all-tests.ps1 [-Yes] [-Skip…] [-StopAfter]`.
- **Profil `demo` (décision utilisateur)** : `config-repo/application-demo.yml` (vhost RabbitMQ
  `demo`) + `<auth|claim|notification|stats>-service-demo.yml` (bases `*_db_demo`, pièces jointes
  `attachments-demo`). `SPRING_PROFILES_ACTIVE=demo` posé UNIQUEMENT pour ces 4 services : il
  remplacerait le profil `native` de config-server (« You need to configure a uri for the git
  repository »). Opérations destructrices limitées aux 4 bases `_demo` (liste fixe + suffixe).
- **Garde-fou (décision utilisateur)** : seed et Playwright REFUSENT si `.run/platform.json`
  n'indique pas `mode: demo` (`-AllowWorkDb` / `E2E_ALLOW_WORK_DB=1` pour passer outre).
- Seed : `scripts/demo/demo-data.json` (30 réclamations, 6 agents, 5 clients fictifs, domaine
  `demo-reclamations.ma`) ; textes VÉRIFIÉS avec le modèle v1.0.0 (ai = confirm / correct / none :
  confiance ≥ seuil ; manual : < 0,57) — revérifier si le modèle change. Mots de passe générés dans
  `demo-accounts.local.json` (ignoré, jamais affiché, jamais écrasé). Idempotent par (client, titre).
- Décalage des dates (décision utilisateur : script séparé) : claim_db_demo (claims, historique,
  commentaires, pièces jointes, prédictions) + notification_db_demo, puis `DELETE claim_stats` de
  ces réclamations + resync (resolved/closed = MAX : la resync seule garderait les dates récentes).
  Table témoin `demo_date_shift` dans claim_db_demo (ignorée par Flyway / Hibernate validate).
- Playwright 1.65.2 (`frontend/e2e/`, `playwright.config.js`, Chromium seul, `npm run test:e2e`) :
  7 fichiers, comptes créés par exécution (`@e2e-reclamations.ma`), contre la plateforme démo
  lancée (aucun webServer). `vite.config.js` : `test.include` limité à `src/` (sinon Vitest lirait
  `e2e/*.spec.js`).
- `run-all-tests.ps1` → `reports/tests-summary.md` (versionné) ; journaux `reports/logs/` (ignoré).
  `test-claim-service.ps1` exclu (pas de verdict automatique). Intégration et e2e en mode démo.
- `docs/architecture.md` : schémas Mermaid (services/ports, RabbitMQ, SSE, bases, parcours).

## JWT (contrat partagé entre auth-service et la gateway)
- HS256 ; clé = octets UTF-8 de `JWT_SECRET` (≥ 32 caractères, aucune valeur par défaut).
- `security.jwt.secret` et `security.jwt.issuer` sont dans `config-repo/application.yml` (PARTAGÉ) ;
  `security.jwt.expiration` (`JWT_EXPIRATION`, défaut 1h) dans `config-repo/auth-service.yml`.
- Claims : `iss` = `reclamations-auth-service`, `sub` = id utilisateur, `email`, `role`
  (CLIENT | AGENT | ADMIN → autorité `ROLE_<role>`), `iat`, `exp`.
- Vérifié à la gateway (`NimbusReactiveJwtDecoder`) ET dans auth-service (`NimbusJwtDecoder`).
- **Limite connue — pas de révocation** : la gateway ne consulte pas la base. Un compte désactivé
  (ou dont le rôle a changé) garde un jeton valide jusqu'à `exp` (`JWT_EXPIRATION`, 1h par défaut) ;
  seul auth-service le bloque sur `/me`. Pistes si besoin : durée courte, liste de révocation.
- Ne jamais afficher `JWT_SECRET` (logs, tests, doc) ni lire `.env` à voix haute.

## Variables d'environnement (.env à la racine, modèle .env.example)
- Lecture : Docker Compose lit `.env` ; les services Spring l'importent avec
  `spring.config.import: optional:file:../../.env[.properties]` (et `./.env` depuis l'IDE).
  Les variables d'environnement du système restent prioritaires.
- `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` (base par défaut de l'image), `POSTGRES_PORT`,
  `POSTGRES_HOST` (facultatif, défaut localhost), `JWT_SECRET`, `JWT_EXPIRATION`, `ADMIN_EMAIL`,
  `ADMIN_PASSWORD`, `ADMIN_NAME`, `CLAIMS_STORAGE_DIR` (facultatif, pièces jointes, hors dépôt),
  `AI_SERVICE_API_KEY` (clé partagée service IA ↔ claim-service, ≥ 16 car.), `AI_SERVICE_URL`,
  `AI_SERVICE_HOST`, `AI_SERVICE_PORT` (facultatifs), `RABBITMQ_USER`, `RABBITMQ_PASSWORD`
  (obligatoires pour Compose, `:?`), `RABBITMQ_PORT`, `RABBITMQ_MANAGEMENT_PORT`, `RABBITMQ_HOST`.
  `spring.rabbitmq.*` est dans `config-repo/application.yml` (partagé ; défauts guest si absent).
- Ne jamais demander ces valeurs dans le chat ni les écrire dans `.env` : l'utilisateur remplit `.env`.

## Stack et versions
- Spring Boot **3.5.16**, Spring Cloud **2025.0.3** (gérés dans le `pom.xml` parent).
- Java : cible **17** (`maven.compiler.release=17`) ; JDK 25 utilisé pour compiler/lancer (compatible).
- Maven via le wrapper `mvnw.cmd` (Maven 3.9.16). PostgreSQL 16, RabbitMQ.

## Exécution locale (exigé par le cahier des charges v2 : §6 Portabilité, §9 Outils, §11 Livrables)
- **Docker Compose sert uniquement aux bases de données et au broker de messages** (PostgreSQL,
  RabbitMQ `rabbitmq:4.1-management-alpine`, conteneur `reclamations-rabbitmq`, hostname fixe,
  volume `rabbitmq-data`, ports 5672 / 15672), jamais aux services. Variables dans `.env` (modèle : `.env.example`, non versionné).
- **Les services ne sont PAS conteneurisés** (aucun Dockerfile de service) : ils s'exécutent
  directement avec Maven (`mvnw spring-boot:run` ou l'IDE), Python (uvicorn) et Node (npm).
- Livrable : « application exécutable en local, avec un guide de lancement (README) » → tenir
  `README.md` à jour à chaque nouveau service (commande de lancement, port, URL de vérification).
- Ordre de démarrage : `docker compose up -d postgres rabbitmq` → config-server → discovery-service →
  api-gateway → auth-service → claim-service → notification-service → stats-service (1re fois :
  `POST /api/stats/admin/resync`) → service IA (`cd services\ai-classifier-service;
  .\venv\Scripts\python.exe -m api`, ordre indifférent : absent = classement manuel) → autres
  services → frontend (`npm run dev`).
- Une base PostgreSQL par service, créée par `docker/postgres/init/01-create-databases.sql` (une
  ligne par service ; script exécuté seulement si le volume est vide). Volume existant : rejouer le
  script, idempotent : `docker exec reclamations-postgres sh -c 'psql -v ON_ERROR_STOP=1 -U $POSTGRES_USER
  -d postgres -f /docker-entrypoint-initdb.d/01-create-databases.sql'` (auth_db et claim_db existent).
  Forme par l'entrée standard (demandée par l'utilisateur ; PS 5.1 ajoute un BOM → `tr` le retire) :
  `"SELECT 'CREATE DATABASE notification_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE
  datname = 'notification_db')\gexec" | docker exec -i reclamations-postgres sh -c 'tr -d
  ''\357\273\277'' | psql -v ON_ERROR_STOP=1 -U $POSTGRES_USER -d postgres'` (README).
  Un seul utilisateur PostgreSQL (`POSTGRES_USER`) pour toutes les bases en développement.

## Mode Docker (supplémentaire, volet DevOps — branche docker/conteneurisation, 2026-12-10)
- Décision utilisateur : mode AJOUTÉ, le lancement local ci-dessus reste la référence et ne doit
  pas changer de comportement. Guide : `docs/DOCKER.md` ; `docker compose up --build`.
- Même `docker-compose.yml` : postgres / rabbitmq INCHANGÉS (noms de conteneurs, volumes, ports
  publiés, utilisés par les scripts), + 9 services sur le réseau `reclamations-backend`. Publiés :
  5173 (nginx du frontend, relaie `/api` vers `api-gateway:8080`, réglé pour le SSE) et 8080 ; le
  reste est interne. Service IA ni publié ni dans Eureka (`AI_SERVICE_HOST=0.0.0.0` dans le conteneur).
- **Bases de travail PARTAGÉES** avec le mode local (décision utilisateur) ; pièces jointes = même
  dossier de l'hôte monté sur `/data/attachments`. Jamais `docker compose down -v` (supprime
  `postgres-data`) : toujours l'avertir dans la doc. Sauvegardes `pg_dump` dans `backups/` (ignoré).
- Aucune modification de code : les URL étaient déjà paramétrées (`CONFIG_SERVER_URL`,
  `EUREKA_URL`, `EUREKA_HOSTNAME`, `CONFIG_REPO_LOCATION`, `POSTGRES_HOST`, `RABBITMQ_HOST`,
  `AI_SERVICE_URL`) ; le compose fixe les ports INTERNES (5432, 5672), pas ceux de `.env`.
  Frontend construit avec `VITE_API_URL=/` (URLs relatives).
- Dockerfiles Java : contexte = racine, filtre `services/<nom>/Dockerfile.dockerignore` (liste
  blanche : tous les `pom.xml` — le parent déclare les 7 modules — + `src/main` du module),
  `maven:3.9-eclipse-temurin-17` → `eclipse-temurin:17-jre-alpine`, utilisateur `app`,
  `JAVA_OPTS=-XX:MaxRAMPercentage=75`, `mem_limit: 512m`, `-Dmaven.test.skip=true` (tests hors image).
  config-server : `config-repo/` COPIÉ dans l'image (reconstruire après modification).
- `JWT_SECRET` / `AI_SERVICE_API_KEY` en `${…:-}` (pas `:?`) dans le compose : le fichier est
  interprété en entier même pour `up -d postgres rabbitmq`, `start-all.ps1 -NoAi` doit marcher sans clé.
- Ne pas lancer `docker compose config` ni `docker inspect` (affichent les secrets développés).

## CI/CD (GitHub Actions, 2026-12-29) — `.github/workflows/ci.yml`, guide `docs/CICD.md`
- `pull_request` et push sur `main` : jobs `backend`, `ia`, `frontend` en parallèle, puis `images` (pull
  request, 9 images construites sans publication) ou `publication` (`main` seulement, GHCR
  `ghcr.io/karimus5/projet-pfa/<service>`, tags `latest` + SHA). Pas de déploiement automatique.
- Aucun conteneur PostgreSQL / RabbitMQ : les tests n'en ont pas besoin. Aucun secret à configurer
  (`GITHUB_TOKEN`) ; `packages: write` réservé à `publication`. Actions figées par SHA.
- Liste des images : ancre YAML `&images` du job `images` ; nouveau service = une ligne à y ajouter.
- `.github/scripts/test_summary.py` : compte les tests JUnit, échoue si aucun test n'est trouvé.
- Jamais de `continue-on-error`. Dépôt PUBLIC : logs et artefacts visibles par tous.

## Conventions
- Monorepo : un dossier par service backend sous `services/` (Spring + IA ; `frontend/` reste à la racine),
  modules Maven `services/<nom>` déclarés dans le `pom.xml` parent ; chaque pom enfant a
  `<relativePath>../../pom.xml</relativePath>`. Lancer un module : `mvnw -pl services/<nom> spring-boot:run`.
  Chemins relatifs depuis un module (répertoire de travail Maven) : `../../.env`, `../../config-repo/`.
- groupId `ma.emsi.reclamations` ; package racine `ma.emsi.reclamations.<service>` (sans tiret,
  ex. `configserver`, `discovery`, `auth`, `claim`, `notification`, `stats`, `gateway`).
- Artefact = nom du dossier (`<finalName>` = artifactId).
- Configuration : `application.yml` minimal dans chaque service (port, nom, import du Config Server) ;
  le reste dans `config-repo/<nom-du-service>.yml` ; `config-repo/application.yml` = commun à tous.
  Import : `spring.config.import: optional:configserver:${CONFIG_SERVER_URL:http://localhost:8888}`
  (sans `optional:` pour les services qui ne peuvent pas fonctionner sans leur config, ex. api-gateway).
- Versions de dépendances non gérées par Spring Boot / Spring Cloud : propriété dans le pom du module
  (ex. `wiremock.version` 3.13.2 dans api-gateway, tests uniquement).
- Valeurs sensibles via variables d'environnement, jamais en dur dans le dépôt.
- Chaque module a au moins un test `@SpringBootTest` (contexte qui démarre) ; `mvnw clean verify` doit passer.
- Tests sans infrastructure : un `src/test/resources/application.yml` remplace la config principale
  (Config Server, Eureka désactivés ; H2 mode PostgreSQL pour les services avec base).
- Ne jamais committer : l'utilisateur fait ses commits lui-même.
- Code et commentaires en français pour la doc, identifiants en anglais.

## Structure du dépôt
```
pom.xml              POM parent (Spring Boot parent + BOM Spring Cloud, liste des modules)
mvnw, mvnw.cmd, .mvn Maven Wrapper
config-repo/         configurations centralisées servies par config-server
services/            services backend (dossier introduit le 2026-12-08)
  config-server/       Spring Cloud Config Server (profil native)
  discovery-service/   serveur Eureka
  api-gateway/         Spring Cloud Gateway (réactif) — routes, CORS, journalisation
  auth-service/        comptes, login JWT, rôles, administration des utilisateurs
  claim-service/       réclamations, statuts, commentaires, affectations, pièces jointes
  notification-service/ notifications dans l'application (consomme RabbitMQ), API /api/notifications
  stats-service/       statistiques (consomme RabbitMQ, modèle de lecture claim_stats), API /api/stats (ADMIN)
  ai-classifier-service/ Python (venv) : data/, classifier/, model/, reports/, predict.py, tests/
frontend/            React (Vite, Tailwind) — npm, hors Maven
docs/                cahier des charges et conception
scripts/             start-all / stop-all, reset-demo / seed-demo / shift-demo-dates, run-all-tests, lib/Common.ps1, demo/demo-data.json, scripts de test (test-*.ps1) ; PowerShell 5.1, via la gateway
reports/             tests-summary.md (preuve, versionné) ; logs/ ignoré
docker/postgres/init scripts SQL de création des bases (une par service)
docker-compose.yml   PostgreSQL et RabbitMQ uniquement
.env.example         modèle des variables Docker Compose
```

## Ordre de développement prévu (cahier des charges §12)
1. ✅ Socle : config-server, discovery-service, docker-compose (PostgreSQL).
2. ✅ api-gateway (routes, CORS, logs) ; ✅ auth-service (BF1–BF5, BF21) ; ✅ vérification JWT à la gateway.
3. ✅ claim-service sans IA (BF6–BF15, BF22, BF23) ; ✅ 8a notification-service (BF10, backend) +
   RabbitMQ ; ✅ 8b frontend des notifications ; ✅ 9a stats-service (BF24–BF26, backend) ; ✅ 9b page
   Statistiques du frontend.
4. ai-classifier-service : ✅ 6 (jeu de données, modèle, évaluation — 94,9 % accuracy / F1 macro
   sur le test) ; ✅ 7a (API FastAPI + intégration claim-service, BF14, BF16–BF20, backend) ;
   ✅ 7b (frontend : panneau Classification, Confirmer/Corriger, badge IA, page /admin/ia) ;
   à venir : notebook d'évaluation.
5. Frontend React : ✅ 5a (connexion, inscription, profil, admin utilisateurs) ; ✅ 5c (pages
   réclamations client/agent/admin, référentiels) ; ✅ F (refonte visuelle, tableaux de bord par
   rôle, cycle de vie, toasts, modales) ; ✅ 8b notifications (cloche, panneau, page) ; ✅ 9b page
   Statistiques.
6. ✅ 10 : scripts de démarrage / arrêt, base de démonstration (profil `demo`), seed, décalage des
   dates, Playwright, `run-all-tests.ps1`, `docs/architecture.md` ; à venir : tests de charge, notebook.
7. Documentation (OpenAPI/Swagger), rapport, soutenance.

## Environnement de la machine (Windows)
- Les variables JAVA_HOME / MAVEN_HOME de l'utilisateur pointaient vers des dossiers supprimés de
  Downloads, et `java` du PATH est un Java 8. JDK 25 disponible : `C:\Users\stert\.jdks\openjdk-25`.
- Toujours utiliser `mvnw.cmd` (pas besoin de Maven dans le PATH) avec un JAVA_HOME valide.
