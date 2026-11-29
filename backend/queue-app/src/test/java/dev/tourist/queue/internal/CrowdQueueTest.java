package dev.tourist.queue.internal;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Map;

import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static dev.tourist.shared.api.auth.AdmissionPassVerifier.EVENT_ID;
import static dev.tourist.shared.api.auth.AdmissionPassVerifier.SEQUENCE;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

@ActiveProfiles("local")
@TestPropertySource(properties = {
        "tourist.queue.monitor-event-id=demo",
        "tourist.queue.crowd-token=crowd-test-token",
        "tourist.queue.admin-token=crowd-admin-token"
})
class CrowdQueueTest extends QueueRedisTest {

    private static final String INTERNAL = "/internal/queue";
    private static final Duration TIMEOUT = Duration.ofSeconds(3);

    @Autowired QueueStore store;
    @Autowired Clock clock;
    @Autowired ReactiveStringRedisTemplate redis;

    @Test
    void internalBatchRequiresBotHeaderAndItsOwnBearerToken() throws Exception {
        assertEquals(401, request(GET, INTERNAL + "/state").statusCode());
        assertEquals(401, request(GET, "/internal/%71ueue/state").statusCode());
        assertEquals(401, request(GET, "/internal/queue;probe=1/state").statusCode());
        assertEquals(401, request(GET, INTERNAL + "/state",
                Map.of("Authorization", "Bearer crowd-test-token")).statusCode());
        assertEquals(401, request(GET, INTERNAL + "/state", Map.of(
                "Authorization", "Bearer crowd-admin-token", "X-Tourist-Actor", "bot")).statusCode());
        assertEquals(400, post("/arrivals", """
                {"count":46,"opening":false}
                """).statusCode());
        assertEquals(400, post("/arrivals", """
                {"count":1501,"opening":true}
                """).statusCode());
    }

    @Test
    void batchesAddSimulatedArrivalsAndRedeemOnlyReadyBots() throws Exception {
        var spoof = request(POST, TICKETS, Map.of("X-Tourist-Actor", "bot"));
        assertEquals(201, spoof.statusCode(), spoof.body());
        var actualTicket = JSON.readTree(spoof.body());
        long actual = actualTicket.get("sequence").asLong();
        var batch = post("/arrivals", """
                {"count":3,"opening":false}
                """);
        assertEquals(200, batch.statusCode(), batch.body());
        var joined = JSON.readTree(batch.body());
        assertEquals(actual + 1, joined.get("first").asLong());
        assertEquals(3, joined.get("count").asInt());
        var identities = redis.<String, String>opsForHash()
                .multiGet(QueueStore.key("demo", "ticket_ids"),
                        List.of(Long.toString(actual + 1), Long.toString(actual + 2), Long.toString(actual + 3)))
                .block(TIMEOUT);
        assertNotNull(identities);
        assertTrue(identities.stream().allMatch(identity -> identity != null && !identity.isBlank()));
        assertEquals(3, new HashSet<>(identities).size());
        var repeated = post("/arrivals", """
                {"count":3,"opening":false}
                """);
        assertEquals(0, JSON.readTree(repeated.body()).get("count").asInt());

        var monitor = request(GET, "/admin/queue", Map.of("Authorization", "Bearer crowd-admin-token"));
        var waiting = JSON.readTree(monitor.body()).get("waiting");
        assertEquals(1, waiting.get("actual").asInt());
        assertEquals(3, waiting.get("simulated").asInt());

        var event = new QueueSettings.Event("demo", clock.instant().minusSeconds(60), 5, 2, QueueSettings.Status.OPEN);
        assertEquals(2, store.advance(event, "test-crowd", clock.instant()).block(TIMEOUT));
        String requestBody = """
                {"sequences":[%d,%d,%d,%d]}
                """.formatted(actual, actual + 1, actual + 1, actual + 2);
        var claims = post("/admissions", requestBody);
        assertEquals(200, claims.statusCode(), claims.body());
        var issued = JSON.readTree(claims.body()).get("issued");
        assertEquals(1, issued.size());
        assertEquals(actual + 1, issued.get(0).get("sequence").asLong());
        var claimsSet = SignedJWT.parse(issued.get(0).get("token").asString()).getJWTClaimsSet();
        assertEquals("demo", claimsSet.getStringClaim(EVENT_ID));
        assertEquals(actual + 1, claimsSet.getLongClaim(SEQUENCE));

        var remaining = request(GET, INTERNAL + "/state", Map.of(
                "Authorization", "Bearer crowd-test-token", "X-Tourist-Actor", "bot"));
        var state = JSON.readTree(remaining.body());
        assertEquals(2, state.get("waiting").asInt());
        assertEquals(actual + 1, state.get("pointer").asLong());
        assertTrue(JSON.readTree(post("/admissions", requestBody).body()).get("issued").isEmpty());
        var actualAdmission = TICKETS + "/" + actualTicket.get("id").asString() + "/admission";
        assertContract(HOLIDAY, POST, actualAdmission, request(POST, actualAdmission), 200);
    }

    private HttpResponse<String> post(String path, String body) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + INTERNAL + path))
                .timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer crowd-test-token")
                .header("X-Tourist-Actor", "bot")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request, HttpResponse.BodyHandlers.ofString());
        }
    }
}
