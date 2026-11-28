package ma.emsi.reclamations.claim.live;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import ma.emsi.reclamations.claim.security.UserRole;

/**
 * Client HTTP réel pour les tests du flux (port aléatoire) : appels JSON avec les en-têtes de la
 * gateway simulés, et lecture d'un flux SSE ligne à ligne dans un fil séparé.
 */
final class SseTestClient {

    static final ObjectMapper JSON = new ObjectMapper();

    record Caller(long id, UserRole role) {
        HttpRequest.Builder on(String baseUrl, String path) {
            return HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .timeout(Duration.ofSeconds(10))
                    .header("X-User-Id", String.valueOf(id))
                    .header("X-User-Email", "user" + id + "@test.local")
                    .header("X-User-Role", role.name());
        }
    }

    /** Événement SSE reçu : nom (null pour un commentaire « ping »), données JSON brutes. */
    record Event(String name, String data, boolean comment) {
        JsonNode json() {
            try {
                return JSON.readTree(data);
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        }
    }

    private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
    private final String baseUrl;

    SseTestClient(String baseUrl) {
        this.baseUrl = baseUrl;
    }

    JsonNode send(HttpRequest.Builder request, int expectedStatus) throws Exception {
        HttpResponse<String> response = http.send(request.build(), HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != expectedStatus) {
            throw new AssertionError("Statut " + response.statusCode() + " au lieu de " + expectedStatus + " : " + response.body());
        }
        return response.body().isBlank() ? null : JSON.readTree(response.body());
    }

    JsonNode post(Caller caller, String path, Object body, int expectedStatus) throws Exception {
        return send(caller.on(baseUrl, path).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body))), expectedStatus);
    }

    JsonNode put(Caller caller, String path, Object body, int expectedStatus) throws Exception {
        return send(caller.on(baseUrl, path).header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body))), expectedStatus);
    }

    JsonNode patch(Caller caller, String path, Object body, int expectedStatus) throws Exception {
        return send(caller.on(baseUrl, path).header("Content-Type", "application/json")
                .method("PATCH", HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body))), expectedStatus);
    }

    JsonNode get(Caller caller, String path, int expectedStatus) throws Exception {
        return send(caller.on(baseUrl, path).GET(), expectedStatus);
    }

    HttpResponse<String> getRaw(HttpRequest.Builder request) throws Exception {
        return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    /** Ouvre le flux ; échoue si le statut n'est pas 200. */
    Stream open(Caller caller, long claimId, String... extraHeaders) throws Exception {
        HttpRequest.Builder request = caller.on(baseUrl, "/api/claims/" + claimId + "/stream")
                .timeout(Duration.ofMinutes(2))
                .header("Accept", "text/event-stream, application/json");
        for (int i = 0; i + 1 < extraHeaders.length; i += 2) {
            request.header(extraHeaders[i], extraHeaders[i + 1]);
        }
        HttpResponse<InputStream> response = http.send(request.GET().build(), HttpResponse.BodyHandlers.ofInputStream());
        if (response.statusCode() != 200) {
            String body = new String(response.body().readAllBytes(), StandardCharsets.UTF_8);
            throw new AssertionError("Flux refusé : " + response.statusCode() + " " + body);
        }
        return new Stream(response);
    }

    /** Flux ouvert : les événements arrivent dans une file, lue avec un délai. */
    static final class Stream implements AutoCloseable {
        final HttpResponse<InputStream> response;
        private final BlockingQueue<Event> events = new LinkedBlockingQueue<>();
        private volatile boolean ended;
        private final Thread reader;

        Stream(HttpResponse<InputStream> response) {
            this.response = response;
            this.reader = new Thread(this::read, "sse-test-reader");
            reader.setDaemon(true);
            reader.start();
        }

        private void read() {
            try (BufferedReader lines = new BufferedReader(new InputStreamReader(response.body(), StandardCharsets.UTF_8))) {
                String name = null;
                StringBuilder data = new StringBuilder();
                String line;
                while ((line = lines.readLine()) != null) {
                    if (line.startsWith(":")) {
                        events.add(new Event(null, line.substring(1).trim(), true));
                    } else if (line.startsWith("event:")) {
                        name = line.substring(6).trim();
                    } else if (line.startsWith("data:")) {
                        data.append(line.substring(5));
                    } else if (line.isEmpty() && (name != null || data.length() > 0)) {
                        events.add(new Event(name, data.toString(), false));
                        name = null;
                        data.setLength(0);
                    }
                }
            } catch (IOException e) {
                // flux fermé par le test
            } finally {
                ended = true;
            }
        }

        /** Prochain événement nommé (les « ping » sont ignorés), ou erreur après le délai. */
        Event next(Duration timeout) throws InterruptedException {
            long deadline = System.nanoTime() + timeout.toNanos();
            while (true) {
                long left = deadline - System.nanoTime();
                Event event = events.poll(Math.max(0, left), TimeUnit.NANOSECONDS);
                if (event == null) {
                    throw new AssertionError("Aucun événement reçu en " + timeout);
                }
                if (!event.comment()) {
                    return event;
                }
            }
        }

        /** Prochain commentaire « ping ». */
        Event nextPing(Duration timeout) throws InterruptedException {
            long deadline = System.nanoTime() + timeout.toNanos();
            while (true) {
                Event event = events.poll(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
                if (event == null) {
                    throw new AssertionError("Aucun ping reçu en " + timeout);
                }
                if (event.comment()) {
                    return event;
                }
            }
        }

        /** Tous les événements nommés reçus pendant la durée donnée. */
        List<Event> drain(Duration during) throws InterruptedException {
            List<Event> received = new ArrayList<>();
            long deadline = System.nanoTime() + during.toNanos();
            while (System.nanoTime() < deadline) {
                Event event = events.poll(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
                if (event != null && !event.comment()) {
                    received.add(event);
                }
            }
            return received;
        }

        boolean awaitEnd(Duration timeout) throws InterruptedException {
            reader.join(timeout.toMillis());
            return ended;
        }

        @Override
        public void close() throws IOException {
            response.body().close();
        }
    }
}
