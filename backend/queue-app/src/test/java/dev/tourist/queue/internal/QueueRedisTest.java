package dev.tourist.queue.internal;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import dev.tourist.queue.QueueApplication;
import dev.tourist.queue.QueueTestKeys;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.utility.DockerImageName;
import reactor.blockhound.BlockHound;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

@SpringBootTest(classes = QueueApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "tourist.queue.processor-enabled=false",
                "tourist.queue.events[0].id=demo",
                "tourist.queue.events[0].opens-at=2020-01-01T00:00:00Z",
                "tourist.queue.events[0].capacity=5",
                "tourist.queue.events[0].max-per-second=2",
                "tourist.queue.events[1].id=future",
                "tourist.queue.events[1].opens-at=2090-01-01T00:00:00Z",
                "tourist.queue.events[1].capacity=5",
                "tourist.queue.events[1].max-per-second=2",
                "tourist.queue.events[2].id=monitor",
                "tourist.queue.events[2].opens-at=2020-01-01T00:00:00Z",
                "tourist.queue.events[2].capacity=2",
                "tourist.queue.events[2].max-per-second=2",
                "tourist.queue.events[3].id=rank",
                "tourist.queue.events[3].opens-at=2020-01-01T00:00:00Z",
                "tourist.queue.events[3].capacity=5",
                "tourist.queue.events[3].max-per-second=2",
                "tourist.queue.events[4].id=signing-retry",
                "tourist.queue.events[4].opens-at=2020-01-01T00:00:00Z",
                "tourist.queue.events[4].capacity=5",
                "tourist.queue.events[4].max-per-second=2",
                "tourist.queue.events[5].id=rewound",
                "tourist.queue.events[5].opens-at=2020-01-01T00:00:00Z",
                "tourist.queue.events[5].capacity=5",
                "tourist.queue.events[5].max-per-second=2",
                "tourist.queue.events[6].id=paid-queue",
                "tourist.queue.events[6].opens-at=2020-01-01T00:00:00Z",
                "tourist.queue.events[6].capacity=1",
                "tourist.queue.events[6].max-per-second=1"
        })
abstract class QueueRedisTest {

    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7.4-alpine"))
            .withExposedPorts(6379);

    static final String TICKETS = "/holiday/events/demo/queue-tickets";
    static final JsonMapper JSON = new JsonMapper();
    static final String TEST_SECRET = Base64.getEncoder().encodeToString(new byte[32]);
    static final OpenApiInteractionValidator HOLIDAY = OpenApiInteractionValidator.createForSpecificationUrl(
            Path.of(System.getProperty("tourist.contracts.dir", "../contracts"), "holiday.yaml").toUri().toString()).build();

    static {
        BlockHound.install();
        REDIS.start();
    }

    @DynamicPropertySource
    static void redis(DynamicPropertyRegistry registry) {
        QueueTestKeys.register(registry);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("tourist.queue.ticket-secret", () -> TEST_SECRET);
    }

    @LocalServerPort
    int port;

    HttpResponse<String> request(Request.Method method, String path) throws Exception {
        return request(method, path, Map.of());
    }

    HttpResponse<String> request(Request.Method method, String path, Map<String, String> headers) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .timeout(Duration.ofSeconds(5))
                .method(method.name(), HttpRequest.BodyPublishers.noBody());
        headers.forEach(request::header);
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    static void assertContract(OpenApiInteractionValidator validator, Request.Method method, String path,
                               HttpResponse<String> response, int status) {
        assertEquals(status, response.statusCode(), response.body());
        var report = validator.validateResponse(path, method,
                SimpleResponse.Builder.status(status).withBody(response.body())
                        .withContentType(response.headers().firstValue("content-type").orElseThrow()).build());
        assertFalse(report.hasErrors(), report::toString);
    }
}
