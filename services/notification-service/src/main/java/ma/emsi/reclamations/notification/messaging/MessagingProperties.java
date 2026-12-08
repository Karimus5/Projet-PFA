package ma.emsi.reclamations.notification.messaging;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/**
 * Topologie RabbitMQ de notification-service ({@code notifications.messaging.*}).
 *
 * @param exchange           exchange topic publié par claim-service (même nom des deux côtés)
 * @param queue              file durable de ce service
 * @param routingKeys        clés liées à la file (types d'événements qui peuvent notifier quelqu'un)
 * @param deadLetterExchange exchange direct qui reçoit les messages rejetés
 * @param deadLetterQueue    file des messages en échec (à inspecter dans l'interface de gestion)
 */
@Validated
@ConfigurationProperties(prefix = "notifications.messaging")
public record MessagingProperties(
        @NotBlank String exchange,
        @NotBlank String queue,
        @NotEmpty List<String> routingKeys,
        @NotBlank String deadLetterExchange,
        @NotBlank String deadLetterQueue) {
}
