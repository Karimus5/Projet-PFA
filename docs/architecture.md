# Architecture de la plateforme de réclamations

Document de synthèse (étape 10), à jour de l'implémentation. Référence fonctionnelle :
`docs/cahier-des-charges.pdf`. Les schémas sont en Mermaid (affichés par GitHub, GitLab, VS Code
avec l'extension Markdown Preview Mermaid, ou https://mermaid.live).

## 1. Services, ports et dépendances

Le navigateur n'appelle **que** la passerelle (8080). La passerelle vérifie le jeton JWT, pose les
en-têtes `X-User-Id / X-User-Email / X-User-Role` (après avoir supprimé ceux du client) et route
vers les services trouvés dans Eureka. Le service IA n'est **pas** exposé par la passerelle :
seul claim-service l'appelle (URL fixe, clé `X-API-Key`).

```mermaid
flowchart LR
  user([Navigateur]) -->|HTTP 5173| fe[frontend<br/>React + Vite<br/>:5173]
  fe -->|REST + SSE<br/>Bearer JWT| gw[api-gateway<br/>Spring Cloud Gateway<br/>:8080]

  subgraph socle [Socle]
    cfg[config-server<br/>:8888<br/>config-repo/]
    eur[discovery-service<br/>Eureka :8761]
  end

  gw -->|/api/auth/**| auth[auth-service<br/>:8081]
  gw -->|/api/claims/**<br/>/api/claims/id/stream| claim[claim-service<br/>:8082]
  gw -->|/api/notifications/**| notif[notification-service<br/>:8083]
  gw -->|/api/stats/** ADMIN| stats[stats-service<br/>:8084]

  claim -->|OpenFeign POST /classify<br/>délai 1,5 s + disjoncteur| ai[ai-classifier-service<br/>FastAPI :8000<br/>127.0.0.1]
  stats -->|resynchronisation<br/>GET stats-snapshot| claim

  claim -->|publie| mq[(RabbitMQ<br/>:5672)]
  mq -->|consomme| notif
  mq -->|consomme| stats

  auth --- db1[(auth_db)]
  claim --- db2[(claim_db)]
  notif --- db3[(notification_db)]
  stats --- db4[(stats_db)]

  gw -. routes lb:// .-> eur
  auth & claim & notif & stats & gw -. enregistrement .-> eur
  auth & claim & notif & stats & gw -. configuration .-> cfg
```

| Service | Technologie | Port | Base | Rôle |
|---|---|---|---|---|
| config-server | Spring Cloud Config (native) | 8888 | — | sert `config-repo/` |
| discovery-service | Eureka | 8761 | — | annuaire des services |
| api-gateway | Spring Cloud Gateway (WebFlux) | 8080 | — | point d'entrée, JWT, CORS, routes |
| auth-service | Spring Boot, Security, JWT | 8081 | auth_db | comptes, connexion, rôles |
| claim-service | Spring Boot, OpenFeign, Resilience4j, AMQP | 8082 | claim_db | réclamations, workflow, pièces jointes, IA, SSE |
| notification-service | Spring Boot, AMQP | 8083 | notification_db | notifications dans l'application |
| stats-service | Spring Boot, AMQP | 8084 | stats_db | statistiques (modèle de lecture) |
| ai-classifier-service | Python, FastAPI, scikit-learn | 8000 | — | classement (catégorie, service, confiance) |
| frontend | React 19, Vite, Tailwind | 5173 | — | interface des 3 rôles |

Infrastructure (Docker Compose, **seuls** conteneurs) : PostgreSQL 16 (`reclamations-postgres`,
5432) et RabbitMQ 4.1 (`reclamations-rabbitmq`, 5672 / 15672). Les services tournent hors
conteneur (Maven, Python, Node).

## 2. Bases de données (une par service)

Aucune base n'est partagée ; les identifiants d'un autre service sont copiés sans clé étrangère
(ex. `client_id`, `agent_id` dans claim_db). Schémas gérés par Flyway (`ddl-auto: validate`).

```mermaid
erDiagram
  USERS {
    bigint id PK
    string email UK
    string role "CLIENT | AGENT | ADMIN"
    bool active
  }
  CLAIMS {
    bigint id PK
    string status
    bigint client_id "copie (auth)"
    bigint assigned_agent_id "copie (auth)"
    bigint category_id FK
    bigint service_id FK
    string classification_source "MANUAL | AI"
  }
  SERVICES ||--o{ CATEGORIES : traite
  SERVICES ||--o{ SERVICE_AGENTS : rattache
  CLAIMS ||--o{ STATUS_HISTORY : trace
  CLAIMS ||--o{ CLAIM_COMMENTS : contient
  CLAIMS ||--o{ CLAIM_ATTACHMENTS : joint
  CLAIMS ||--o| AI_PREDICTIONS : "prédiction (1 max)"
  NOTIFICATIONS {
    bigint id PK
    uuid event_id "idempotence"
    bigint recipient_id
    bigint claim_id
  }
  CLAIM_STATS {
    bigint claim_id PK
    string status
    timestamptz in_progress_at
    timestamptz resolved_at
  }
  PROCESSED_EVENTS {
    uuid event_id PK
  }
```

| Base | Tables | Service |
|---|---|---|
| auth_db | `users` | auth-service |
| claim_db | `claims`, `services`, `categories`, `service_agents`, `status_history`, `claim_comments`, `claim_attachments`, `ai_predictions` | claim-service |
| notification_db | `notifications` | notification-service |
| stats_db | `claim_stats`, `processed_events` | stats-service |

**Démonstration (étape 10)** : profil Spring `demo` → mêmes schémas dans `auth_db_demo`,
`claim_db_demo`, `notification_db_demo`, `stats_db_demo`, hôte virtuel RabbitMQ `demo`, pièces
jointes dans `attachments-demo`. Voir README « Démonstration ».

## 3. Flux d'événements RabbitMQ

claim-service publie **après commit**, hors du fil de la requête (broker arrêté = événement perdu,
la réclamation est quand même enregistrée). Chaque consommateur déclare sa file, sa file de lettres
mortes et ses liaisons ; l'idempotence repose sur `eventId`.

```mermaid
flowchart LR
  claim[claim-service<br/>ClaimEventDispatcher<br/>après commit] -->|JSON ClaimEventMessage| ex{{exchange topic<br/>reclamations.claims}}

  ex -->|claim.created<br/>claim.status-changed<br/>claim.assigned<br/>claim.public-comment-added| q1[[notification-service.claim-events]]
  ex -->|claim.created<br/>claim.status-changed<br/>claim.assigned<br/>claim.classification-changed| q2[[stats-service.claim-events]]

  q1 --> n[notification-service<br/>RecipientResolver<br/>→ notifications]
  q2 --> s[stats-service<br/>StatsIngestionService<br/>→ claim_stats]

  q1 -. rejet après 3 essais .-> dlx{{reclamations.dead-letter}}
  q2 -. rejet après 3 essais .-> dlx
  dlx --> dlq1[[...claim-events.dlq]]
```

Contenu d'un message : `eventId, type, claimId, claimTitle, previousStatus, status, clientId,
agentId, actorRole, occurredAt` + (9a) `categoryId/Name, serviceId/Name, agentName, claimCreatedAt`.
Jamais : description, commentaire, e-mail, confiance IA.

## 4. Mises à jour en direct (SSE)

Indépendant de RabbitMQ : claim-service garde en mémoire les flux ouverts (une seule instance).
Les événements ne portent que des identifiants ; le frontend relit le détail.

```mermaid
sequenceDiagram
  autonumber
  participant C as Navigateur (client)
  participant G as api-gateway
  participant S as claim-service
  participant A as Navigateur (agent)

  C->>G: GET /api/claims/42/stream (Bearer, Accept text/event-stream)
  G->>G: vérifie le JWT, pose X-User-* et X-Token-Expires-At
  G->>S: route claim-stream (sans délai de réponse)
  S->>S: ClaimAccess.loadVisible (404 si non visible)
  S-->>C: event: ready
  A->>G: POST /api/claims/42/comments (public)
  G->>S: relais
  S->>S: commit puis LiveUpdatePublisher.publishAfterCommit
  S-->>C: event: comment-added {claimId, itemId}
  C->>G: GET /api/claims/42 (relecture silencieuse)
  loop toutes les 25 s
    S-->>C: : ping (+ revérification de l'accès en base)
  end
  Note over S,C: STAFF_ONLY (commentaire interne) jamais envoyé à un client<br/>expiration du jeton → token-expired ; 15 min → stream-expired
```

## 5. Parcours d'une réclamation

```mermaid
stateDiagram-v2
  [*] --> NEW: client dépose
  NEW --> CLASSIFIED: IA (confiance ≥ seuil 0,57)<br/>ou ADMIN (classement manuel)
  NEW --> REJECTED: ADMIN (note)
  CLASSIFIED --> ASSIGNED: AGENT / ADMIN affecte
  ASSIGNED --> IN_PROGRESS: agent prend en charge
  IN_PROGRESS --> RESOLVED: agent résout
  RESOLVED --> CLOSED: client clôture
  RESOLVED --> IN_PROGRESS: client rouvre
  CLOSED --> [*]
  REJECTED --> [*]
```

```mermaid
sequenceDiagram
  autonumber
  actor Cl as Client
  participant GW as api-gateway
  participant CS as claim-service
  participant AI as service IA
  participant MQ as RabbitMQ
  participant NS as notification-service
  participant SS as stats-service
  actor Ag as Agent

  Cl->>GW: POST /api/claims {title, description}
  GW->>CS: X-User-Role CLIENT
  CS->>CS: transaction 1 : création NEW (+ historique)
  CS->>AI: POST /classify (X-API-Key, 1,5 s max)
  alt confiance ≥ seuil
    AI-->>CS: catégorie + confiance
    CS->>CS: transaction 2 : NEW → CLASSIFIED par SYSTEM, prédiction APPLIED
  else confiance faible / IA indisponible
    CS->>CS: reste NEW, note interne (classement manuel par l'admin)
  end
  CS-->>Cl: 201 (sans donnée du modèle pour le client)
  CS--)MQ: claim.created / claim.status-changed
  MQ--)NS: notification « réclamation reçue / classée »
  MQ--)SS: ligne claim_stats
  Note over CS: l'admin (ou un agent) affecte → ASSIGNED, l'agent confirme ou corrige l'IA
  Ag->>GW: PATCH /status IN_PROGRESS, commentaires, RESOLVED
  CS--)MQ: événements → notification au client
  Cl->>GW: PATCH /status CLOSED (ou IN_PROGRESS pour rouvrir)
```

## 6. Sécurité (résumé)

- JWT HS256 signé par auth-service, vérifié à la passerelle (et par auth-service) ; rôles
  CLIENT / AGENT / ADMIN ; règles par chemin dans `config-repo/api-gateway.yml`.
- Les services en aval ne sont jamais exposés : ils font confiance aux en-têtes posés par la
  passerelle et appliquent leurs propres règles (non visible → 404, rôle interdit → 403).
- Le client ne reçoit aucune donnée du modèle IA (confiance, version) ; les commentaires internes
  sont filtrés en base.
- Limites connues : pas de révocation de jeton avant expiration ; événements perdus si RabbitMQ
  est arrêté (pas d'outbox) ; registre SSE en mémoire (une instance).
