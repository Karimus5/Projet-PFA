package ma.emsi.reclamations.claim.event;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.io.IOException;
import java.net.ServerSocket;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Publication RabbitMQ ACTIVÉE, broker ARRÊTÉ (port où rien n'écoute) : les opérations métier
 * réussissent aussi vite que d'habitude, l'échec est seulement journalisé. Aucun vrai broker.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ExtendWith(OutputCaptureExtension.class)
class RabbitBrokerDownTest {

    private static final String CLIENT_ID = "70001";
    private static final String ADMIN_ID = "70002";

    @DynamicPropertySource
    static void brokerProperties(DynamicPropertyRegistry registry) throws IOException {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort(); // libéré à la fermeture : plus rien n'y écoute
        }
        registry.add("claims.events.rabbitmq.enabled", () -> "true");
        registry.add("spring.rabbitmq.host", () -> "127.0.0.1");
        registry.add("spring.rabbitmq.port", () -> String.valueOf(closedPort));
        registry.add("spring.rabbitmq.connection-timeout", () -> "1s");
    }

    @Autowired
    private MockMvc mvc;
    @Autowired
    private ClaimEventPublisher publisher;
    @MockitoSpyBean
    private RabbitClaimEventPublisher rabbitPublisher;

    @Test
    void creationSucceedsQuicklyAndFailureIsOnlyLogged(CapturedOutput output) throws Exception {
        assertThat(publisher).isInstanceOf(RabbitClaimEventPublisher.class);

        for (int i = 0; i < 3; i++) { // plusieurs créations : aucune n'attend le broker
            long start = System.nanoTime();
            mvc.perform(post("/api/claims").contentType(MediaType.APPLICATION_JSON)
                            .content("{\"title\":\"Facture\",\"description\":\"Montant facturé deux fois\"}")
                            .header("X-User-Id", CLIENT_ID).header("X-User-Role", "CLIENT"))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.status").value("NEW"));
            assertThat((System.nanoTime() - start) / 1_000_000).as("durée de création").isLessThan(1_000);
        }

        long deadline = System.currentTimeMillis() + 15_000;
        while (!output.getOut().contains("RabbitMQ indisponible") && System.currentTimeMillis() < deadline) {
            Thread.sleep(100);
        }
        assertThat(output.getOut()).contains("RabbitMQ indisponible");
    }

    @Test
    void internalCommentPublishesNothing() throws Exception {
        String body = mvc.perform(post("/api/claims").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Wifi\",\"description\":\"Connexion coupée chaque soir\"}")
                        .header("X-User-Id", CLIENT_ID).header("X-User-Role", "CLIENT"))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        long id = ((Number) JsonPath.read(body, "$.id")).longValue();

        mvc.perform(post("/api/claims/" + id + "/comments").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Note interne pour l'équipe\",\"internal\":true}")
                        .header("X-User-Id", ADMIN_ID).header("X-User-Role", "ADMIN"))
                .andExpect(status().isCreated());
        mvc.perform(post("/api/claims/" + id + "/comments").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Nous regardons votre demande\",\"internal\":false}")
                        .header("X-User-Id", ADMIN_ID).header("X-User-Role", "ADMIN"))
                .andExpect(status().isCreated());

        ArgumentCaptor<ClaimEvent> events = ArgumentCaptor.forClass(ClaimEvent.class);
        verify(rabbitPublisher, atLeastOnce()).publish(events.capture());
        List<ClaimEventType> forThisClaim = events.getAllValues().stream()
                .filter(e -> e.claimId() == id).map(ClaimEvent::type).toList();
        // Création + commentaire PUBLIC seulement : le commentaire interne n'émet rien.
        assertThat(forThisClaim).containsExactly(ClaimEventType.CREATED, ClaimEventType.PUBLIC_COMMENT_ADDED);
    }
}
