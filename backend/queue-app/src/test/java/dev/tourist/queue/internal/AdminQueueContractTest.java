package dev.tourist.queue.internal;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

@ActiveProfiles("local")
@TestPropertySource(properties = {
        "tourist.queue.admin-token=queue-monitor-test",
        "tourist.queue.crowd-token=queue-monitor-internal-test",
        "tourist.queue.monitor-event-id=monitor"
})
class AdminQueueContractTest extends QueueRedisTest {

    private static final OpenApiInteractionValidator ADMIN = OpenApiInteractionValidator.createForSpecificationUrl(
            Path.of(System.getProperty("tourist.contracts.dir", "../contracts"), "admin.yaml").toUri().toString()).build();
    private static final String MONITOR = "/admin/queue";
    private static final String QUEUE = "/holiday/events/monitor/queue-tickets";
    private static final Duration TIMEOUT = Duration.ofSeconds(3);
    private static final Map<String, String> AUTH = Map.of("Authorization", "Bearer queue-monitor-test");

    @Autowired QueueStore store;
    @Autowired Clock clock;

    @Test
    void requiresTheLocalBearerToken() throws Exception {
        assertContract(ADMIN, GET, MONITOR, request(GET, MONITOR), 401);
        assertContract(ADMIN, GET, MONITOR,
                request(GET, MONITOR, Map.of("Authorization", "Bearer wrong")), 401);
    }

    @Test
    void internalCrowdMonitorUsesTheSameContractBehindTheServiceCredential() throws Exception {
        String internal = "/internal/queue/monitor";
        assertEquals(401, request(GET, internal).statusCode());
        assertEquals(401, request(GET, internal,
                Map.of("Authorization", "Bearer queue-monitor-test", "X-Tourist-Actor", "bot")).statusCode());
        assertContract(ADMIN, GET, MONITOR, request(GET, internal,
                Map.of("Authorization", "Bearer queue-monitor-internal-test", "X-Tourist-Actor", "bot")), 200);
    }

    @Test
    void countsArrivalsAdmissionsAndTimeoutsAndUsesSafeFlowIds() throws Exception {
        var real = request(POST, QUEUE, Map.of("X-Tourist-Actor", "bot"));
        assertEquals(201, real.statusCode(), real.body());
        String ticket = JSON.readTree(real.body()).get("id").asString();
        store.join("monitor", true, UUID.randomUUID().toString()).block(TIMEOUT);

        var waiting = monitor();
        assertEquals(1, waiting.get("waiting").get("actual").asInt());
        assertEquals(1, waiting.get("waiting").get("simulated").asInt());
        assertEquals(1, waiting.get("totals").get("simulatedArrivals").asInt());
        assertEquals(2, waiting.get("remainingSeats").asInt());
        String fingerprint = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(ticket.getBytes(StandardCharsets.UTF_8)));
        assertTrue(waiting.get("flows").valueStream().anyMatch(flow -> fingerprint.equals(flow.get("id").asString())));
        assertTrue(waiting.get("flows").valueStream().noneMatch(flow -> ticket.equals(flow.get("id").asString())));

        var event = new QueueSettings.Event("monitor", clock.instant().minusSeconds(60), 2, 2, QueueSettings.Status.OPEN);
        assertEquals(2, store.advance(event, "test-monitor", clock.instant()).block(TIMEOUT));
        var pending = monitor();
        assertEquals(2, pending.get("pendingAdmissions").asInt());
        assertEquals(0, pending.get("remainingSeats").asInt());

        String path = QUEUE + "/" + ticket + "/admission";
        var first = request(POST, path);
        var retry = request(POST, path);
        assertContract(HOLIDAY, POST, path, first, 200);
        assertContract(HOLIDAY, POST, path, retry, 200);
        assertEquals(JSON.readTree(first.body()), JSON.readTree(retry.body()));
        var admitted = monitor();
        assertEquals(1, admitted.get("activeAdmissions").asInt());
        assertEquals(1, admitted.get("totals").get("admissionsIssued").asInt());

        await().atMost(TIMEOUT).until(() -> store.advance(event, "test-monitor", clock.instant().plusSeconds(11))
                .block(TIMEOUT) == 0);
        var expired = monitor();
        assertEquals(1, expired.get("expiredAdmissions").asInt());
        assertEquals(1, expired.get("remainingSeats").asInt());
        assertEquals(10, expired.get("trend").size());
        assertEquals(1, expired.get("trend").valueStream().mapToInt(point -> point.get("issued").asInt()).sum());
    }

    private JsonNode monitor() throws Exception {
        HttpResponse<String> response = request(GET, MONITOR, AUTH);
        assertContract(ADMIN, GET, MONITOR, response, 200);
        return JSON.readTree(response.body());
    }
}
