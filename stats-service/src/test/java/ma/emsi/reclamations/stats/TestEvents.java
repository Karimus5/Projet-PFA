package ma.emsi.reclamations.stats;

import java.time.Instant;
import java.util.UUID;
import ma.emsi.reclamations.stats.messaging.ClaimEventMessage;

/**
 * Fabrique d'événements au format de claim-service (étape 9a) pour les tests. L'état porté est
 * l'état COMPLET de la réclamation à la date de l'événement, comme en production.
 */
public final class TestEvents {

    private TestEvents() {
    }

    /** Builder minimal : réclamation, création, puis état (statut, classification, agent). */
    public static final class Event {
        private String eventId = UUID.randomUUID().toString();
        private String type;
        private final long claimId;
        private String previousStatus;
        private String status;
        private Long categoryId;
        private String categoryName;
        private Long serviceId;
        private String serviceName;
        private Long agentId;
        private String agentName;
        private Instant occurredAt;
        private Instant claimCreatedAt;

        private Event(String type, long claimId, Instant occurredAt) {
            this.type = type;
            this.claimId = claimId;
            this.occurredAt = occurredAt;
        }

        public Event id(String value) {
            eventId = value;
            return this;
        }

        public Event status(String from, String to) {
            previousStatus = from;
            status = to;
            return this;
        }

        public Event classified(long catId, String catName, long svcId, String svcName) {
            categoryId = catId;
            categoryName = catName;
            serviceId = svcId;
            serviceName = svcName;
            return this;
        }

        public Event agent(long id, String name) {
            agentId = id;
            agentName = name;
            return this;
        }

        public Event createdAt(Instant value) {
            claimCreatedAt = value;
            return this;
        }

        public ClaimEventMessage build() {
            return new ClaimEventMessage(eventId, type, claimId, previousStatus, status, categoryId, categoryName,
                    serviceId, serviceName, agentId, agentName, occurredAt, claimCreatedAt);
        }
    }

    public static Event created(long claimId, Instant at) {
        return new Event("CREATED", claimId, at).status(null, "NEW").createdAt(at);
    }

    public static Event statusChanged(long claimId, Instant at, Instant createdAt, String from, String to) {
        return new Event("STATUS_CHANGED", claimId, at).status(from, to).createdAt(createdAt);
    }

    public static Event assigned(long claimId, Instant at, Instant createdAt, String status) {
        return new Event("ASSIGNED", claimId, at).status(null, status).createdAt(createdAt);
    }

    public static Event of(String type, long claimId, Instant at, Instant createdAt, String status) {
        return new Event(type, claimId, at).status(null, status).createdAt(createdAt);
    }
}
