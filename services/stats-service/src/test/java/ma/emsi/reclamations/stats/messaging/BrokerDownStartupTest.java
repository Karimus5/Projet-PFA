package ma.emsi.reclamations.stats.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.IOException;
import java.net.ServerSocket;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.rabbit.listener.RabbitListenerEndpointRegistry;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Broker ARRÊTÉ au démarrage (port où rien n'écoute), écoute RabbitMQ ACTIVÉE : le service
 * démarre, son conteneur d'écoute tourne (il retente la connexion en arrière-plan) et l'API répond.
 */
@SpringBootTest(properties = "spring.rabbitmq.listener.simple.auto-startup=true")
@AutoConfigureMockMvc
class BrokerDownStartupTest {

    @DynamicPropertySource
    static void closedBroker(DynamicPropertyRegistry registry) throws IOException {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        registry.add("spring.rabbitmq.port", () -> String.valueOf(closedPort));
        registry.add("spring.rabbitmq.listener.simple.recovery-interval", () -> "1s");
    }

    @Autowired
    private RabbitListenerEndpointRegistry listeners;
    @Autowired
    private MockMvc mvc;

    @Test
    void serviceStartsAndApiAnswersWithoutBroker() throws Exception {
        assertThat(listeners.getListenerContainer("stats-claim-events").isRunning()).isTrue();

        mvc.perform(get("/api/stats/overview").param("from", "2045-01-01").param("to", "2045-01-31")
                        .header("X-User-Id", "1").header("X-User-Role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));
    }
}
