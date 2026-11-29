package dev.tourist.queue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.skyscreamer.jsonassert.JSONAssert;
import org.skyscreamer.jsonassert.JSONCompareMode;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.boot.test.context.SpringBootTest.WebEnvironment.RANDOM_PORT;

@SpringBootTest(classes = QueueApplication.class, webEnvironment = RANDOM_PORT,
        properties = {
                "tourist.queue.ticket-secret=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
                "tourist.queue.catalog-enabled=false",
                "management.health.redis.enabled=false"
        })
class QueueApplicationTest {

    @DynamicPropertySource
    static void signing(DynamicPropertyRegistry registry) {
        QueueTestKeys.register(registry);
    }

    @LocalServerPort
    private int port;

    @Test
    void healthReturnsUp() throws Exception {
        var response = get("/actuator/health");

        assertEquals(200, response.statusCode());
        JSONAssert.assertEquals("{\"status\":\"UP\"}", response.body(), JSONCompareMode.LENIENT);
    }

    @Test
    void livenessReturnsOk() throws Exception {
        assertEquals(200, get("/actuator/health/liveness").statusCode());
    }

    @Test
    void readinessReturnsOk() throws Exception {
        assertEquals(200, get("/actuator/health/readiness").statusCode());
    }

    private HttpResponse<String> get(String path) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .timeout(Duration.ofSeconds(5))
                .build();

        try (var client = HttpClient.newHttpClient()) {
            return client.send(request, HttpResponse.BodyHandlers.ofString());
        }
    }
}
