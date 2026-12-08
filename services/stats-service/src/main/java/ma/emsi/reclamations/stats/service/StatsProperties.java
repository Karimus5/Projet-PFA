package ma.emsi.reclamations.stats.service;

import java.time.ZoneId;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Réglages de stats-service ({@code stats.*}, hors messagerie).
 *
 * @param zone   fuseau des jours / semaines (filtres et évolution), défaut Africa/Casablanca
 * @param resync appel de claim-service pour la resynchronisation
 */
@ConfigurationProperties(prefix = "stats")
public record StatsProperties(String zone, Resync resync) {

    /**
     * @param claimServiceUrl URL de claim-service ; http://claim-service = nom Eureka (load-balancer)
     * @param pageSize        réclamations lues par page (1 à 500, limite de claim-service)
     */
    public record Resync(String claimServiceUrl, Integer pageSize) {

        public Resync {
            claimServiceUrl = claimServiceUrl == null || claimServiceUrl.isBlank()
                    ? "http://claim-service" : claimServiceUrl.replaceAll("/+$", "");
            pageSize = pageSize == null || pageSize < 1 || pageSize > 500 ? 200 : pageSize;
        }
    }

    public StatsProperties {
        zone = zone == null || zone.isBlank() ? "Africa/Casablanca" : zone.trim();
        resync = resync == null ? new Resync(null, null) : resync;
    }

    public ZoneId zoneId() {
        return ZoneId.of(zone);
    }
}
