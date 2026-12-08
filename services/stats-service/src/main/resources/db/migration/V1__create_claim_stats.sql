-- Schéma de stats-service (BF24-BF26). Compatible PostgreSQL et H2 (mode PostgreSQL, tests).
-- Modèle de LECTURE : une ligne par réclamation, alimentée par les événements de claim-service
-- (et corrigée par la resynchronisation). Aucune donnée personnelle : ni client, ni e-mail, ni
-- titre, ni description, ni commentaire. Noms des référentiels et de l'agent COPIÉS (sans clé
-- étrangère : ils vivent dans claim-service).

CREATE TABLE claim_stats (
    claim_id       BIGINT                   PRIMARY KEY,
    status         VARCHAR(20)              NOT NULL,
    category_id    BIGINT,
    category_name  VARCHAR(100),
    service_id     BIGINT,
    service_name   VARCHAR(100),
    -- Agent qui détient la réclamation MAINTENANT (une réaffectation la déplace).
    agent_id       BIGINT,
    agent_name     VARCHAR(100),
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL,
    -- Prise en charge = PREMIER passage à IN_PROGRESS.
    in_progress_at TIMESTAMP WITH TIME ZONE,
    -- Résolution = DERNIER passage à RESOLVED (une réouverture puis une nouvelle résolution le déplace).
    resolved_at    TIMESTAMP WITH TIME ZONE,
    closed_at      TIMESTAMP WITH TIME ZONE,
    rejected_at    TIMESTAMP WITH TIME ZONE,
    -- Date de l'état enregistré (statut, catégorie, service, agent) : un événement plus ancien
    -- (livré en retard, dans le désordre) ne l'écrase pas.
    state_at       TIMESTAMP WITH TIME ZONE NOT NULL,
    -- EVENT ou RESYNC : origine de la dernière écriture de l'état.
    source         VARCHAR(10)              NOT NULL,
    updated_at     TIMESTAMP WITH TIME ZONE NOT NULL,
    version        BIGINT                   NOT NULL DEFAULT 0
);

CREATE INDEX ix_claim_stats_created ON claim_stats (created_at);
CREATE INDEX ix_claim_stats_resolved ON claim_stats (resolved_at);
CREATE INDEX ix_claim_stats_agent ON claim_stats (agent_id);

-- Idempotence : un événement (UUID publié par claim-service) n'est appliqué qu'une fois, même
-- s'il est livré plusieurs fois par le broker.
CREATE TABLE processed_events (
    event_id     VARCHAR(64)              PRIMARY KEY,
    claim_id     BIGINT                   NOT NULL,
    processed_at TIMESTAMP WITH TIME ZONE NOT NULL
);
