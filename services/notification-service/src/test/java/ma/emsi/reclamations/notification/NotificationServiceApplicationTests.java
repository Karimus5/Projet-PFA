package ma.emsi.reclamations.notification;

import static org.assertj.core.api.Assertions.assertThat;

import ma.emsi.reclamations.notification.domain.NotificationRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/** Le contexte démarre et la migration Flyway passe. */
@SpringBootTest
class NotificationServiceApplicationTests {

    @Autowired
    private NotificationRepository notifications;

    @Test
    void contextLoads() {
        assertThat(notifications.count()).isNotNegative();
    }
}
