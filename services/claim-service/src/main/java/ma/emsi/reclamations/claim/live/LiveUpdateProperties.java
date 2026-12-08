package ma.emsi.reclamations.claim.live;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Flux de mise à jour en direct du détail d'une réclamation ({@code claims.live.*}, étape R).
 *
 * @param heartbeat         intervalle du signal de présence (commentaire SSE « ping ») ; l'accès
 *                          de chaque flux est aussi revérifié à ce rythme
 * @param maxDuration       durée de vie maximale d'un flux (le client se reconnecte ensuite) ;
 *                          plafonnée en plus par l'expiration du jeton (X-Token-Expires-At)
 * @param maxStreamsPerUser flux ouverts au maximum par utilisateur ; au-delà le plus ancien est fermé
 * @param maxStreams        flux ouverts au maximum pour tout le service ; au-delà → 503
 * @param queueCapacity     envois en attente au maximum ; au-delà ils sont abandonnés (log)
 */
@ConfigurationProperties(prefix = "claims.live")
public record LiveUpdateProperties(Duration heartbeat, Duration maxDuration, Integer maxStreamsPerUser,
                                   Integer maxStreams, Integer queueCapacity) {

    public LiveUpdateProperties {
        heartbeat = heartbeat == null || heartbeat.isNegative() || heartbeat.isZero() ? Duration.ofSeconds(25) : heartbeat;
        maxDuration = maxDuration == null || maxDuration.isNegative() || maxDuration.isZero()
                ? Duration.ofMinutes(15) : maxDuration;
        maxStreamsPerUser = maxStreamsPerUser == null || maxStreamsPerUser < 1 ? 5 : maxStreamsPerUser;
        maxStreams = maxStreams == null || maxStreams < 1 ? 500 : maxStreams;
        queueCapacity = queueCapacity == null || queueCapacity < 1 ? 1000 : queueCapacity;
    }
}
