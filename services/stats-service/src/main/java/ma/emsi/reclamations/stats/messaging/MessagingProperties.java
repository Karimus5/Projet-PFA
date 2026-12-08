package ma.emsi.reclamations.stats.messaging;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/**
 * Topologie RabbitMQ de stats-service ({@code stats.messaging.*}), même principe que
 * notification-service : file dédiée, file de rebut (dead letter).
 *
 * @param exchange           exchange topic publié par claim-service (même nom des deux côtés)
 * @param queue              file durable de ce service
 * @param routingKeys        clés liées à la file (événements qui changent l'état mesuré)
 * @param deadLetterExchange exchange direct qui reçoit les messages rejetés (partagé)
 * @param deadLetterQueue    file des messages en échec de ce service
 */
@Validated
@ConfigurationProperties(prefix = "stats.messaging")
public record MessagingProperties(
        @NotBlank String exchange,
        @NotBlank String queue,
        @NotEmpty List<String> routingKeys,
        @NotBlank String deadLetterExchange,
        @NotBlank String deadLetterQueue) {
}
