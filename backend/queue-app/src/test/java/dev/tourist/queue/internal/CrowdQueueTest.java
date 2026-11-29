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
import java.util.Optional;

import com.nimbusds.jose.jwk.JWKSet;
import dev.tourist.shared.api.auth.AdmissionPassVerifier;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import dev.tourist.shared.api.auth.JwksSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.web.server.ResponseStatusException;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.spy;

@ActiveProfiles("local")
@TestPropertySource(properties = {
        "tourist.queue.monitor-event-id=" + CrowdQueueTest.HTTP_EVENT_ID,
        "tourist.queue.events[0].id=" + CrowdQueueTest.HTTP_EVENT_ID,
        "tourist.queue.crowd-token=crowd-test-token",
        "tourist.queue.admin-token=crowd-admin-token"
})
class CrowdQueueTest extends QueueRedisTest {

    static final String HTTP_EVENT_ID = "crowd-http";
    private static final String HTTP_TICKETS = "/holiday/events/" + HTTP_EVENT_ID + "/queue-tickets";
    private static final String INTERNAL = "/internal/queue";
    private static final Duration TIMEOUT = Duration.ofSeconds(3);

    @Autowired QueueStore store;
    @Autowired Clock clock;
    @Autowired ReactiveStringRedisTemplate redis;
    @Autowired AdmissionIssuer issuer;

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
                {"count":46,"opening":false,"targetWaiting":1500}
                """).statusCode());
        assertEquals(400, post("/arrivals", """
                {"count":1501,"opening":true,"targetWaiting":1500}
                """).statusCode());
    }

    @Test
    void batchesAddSimulatedArrivalsAndRedeemOnlyReadyBots() throws Exception {
        var spoof = request(POST, HTTP_TICKETS, Map.of("X-Tourist-Actor", "bot"));
        assertEquals(201, spoof.statusCode(), spoof.body());
        var actualTicket = JSON.readTree(spoof.body());
        long actual = actualTicket.get("sequence").asLong();
        var batch = post("/arrivals", """
                {"count":3,"opening":false,"targetWaiting":1500}
                """);
        assertEquals(200, batch.statusCode(), batch.body());
        var joined = JSON.readTree(batch.body()).get("tickets");
        assertEquals(actual + 1, joined.get(0).get("sequence").asLong());
        assertEquals(3, joined.size());
        var identities = redis.<String, String>opsForHash()
                .multiGet(QueueStore.key(HTTP_EVENT_ID, "ticket_ids"),
                        List.of(Long.toString(actual + 1), Long.toString(actual + 2), Long.toString(actual + 3)))
                .block(TIMEOUT);
        assertNotNull(identities);
        assertTrue(identities.stream().allMatch(identity -> identity != null && !identity.isBlank()));
        assertEquals(3, new HashSet<>(identities).size());
        assertEquals(identities, joined.valueStream().map(ticket -> ticket.get("identity").asString()).toList());
        var repeated = post("/arrivals", """
                {"count":3,"opening":false,"targetWaiting":1500}
                """);
        assertTrue(JSON.readTree(repeated.body()).get("tickets").isEmpty());

        var monitor = request(GET, "/admin/queue", Map.of("Authorization", "Bearer crowd-admin-token"));
        var waiting = JSON.readTree(monitor.body()).get("waiting");
        assertEquals(1, waiting.get("actual").asInt());
        assertEquals(3, waiting.get("simulated").asInt());

        var event = event(HTTP_EVENT_ID);
        assertEquals(2, store.advance(event, "test-crowd", clock.instant()).block(TIMEOUT));
        var publicClaim = Map.of("sequence", actual, "identity",
                redis.opsForHash().get(QueueStore.key(HTTP_EVENT_ID, "ticket_ids"), Long.toString(actual)).block(TIMEOUT));
        String requestBody = JSON.writeValueAsString(
                Map.of("tickets", List.of(publicClaim, joined.get(0), joined.get(0), joined.get(1))));
        var claims = post("/admissions", requestBody);
        assertEquals(200, claims.statusCode(), claims.body());
        var issued = JSON.readTree(claims.body()).get("issued");
        assertTrue(JSON.readTree(claims.body()).get("retryable").isEmpty());
        assertEquals(1, issued.size());
        assertEquals(actual + 1, issued.get(0).get("sequence").asLong());
        var jwks = JWKSet.parse(request(GET, "/holiday/.well-known/jwks.json").body());
        JwksSource keys = kid -> Optional.ofNullable(jwks.getKeyByKeyId(kid));
        String token = issued.get(0).get("token").asString();
        var verifier = new AdmissionPassVerifier(keys, clock);
        var pass = verifier.verify(token, HTTP_EVENT_ID);
        assertEquals(HTTP_EVENT_ID, pass.eventId());
        assertEquals(actual + 1, pass.sequence());
        assertThrows(InvalidAccessTokenException.class, () -> verifier.verify(token, "another-event"));
        var expired = new AdmissionPassVerifier(keys, Clock.fixed(pass.expiresAt(), clock.getZone()));
        assertThrows(InvalidAccessTokenException.class, () -> expired.verify(token, HTTP_EVENT_ID));

        var remaining = request(GET, INTERNAL + "/state", Map.of(
                "Authorization", "Bearer crowd-test-token", "X-Tourist-Actor", "bot"));
        var state = JSON.readTree(remaining.body());
        assertEquals(0, state.get("waitingActual").asInt());
        assertEquals(2, state.get("waitingSimulated").asInt());
        assertEquals(actual + 1, state.get("pointer").asLong());
        var receipt = JSON.readTree(post("/admissions", requestBody).body());
        assertEquals(issued, receipt.get("issued"));
        assertTrue(receipt.get("retryable").isEmpty());
        assertCounts(event, 1, 1, 1, 3);
        var actualAdmission = HTTP_TICKETS + "/" + actualTicket.get("id").asString() + "/admission";
        assertContract(HOLIDAY, POST, actualAdmission, request(POST, actualAdmission), 200);
    }

    @Test
    void arrivalAccountsForActualVisitorsWhoJoinAfterTheStateRead() throws Exception {
        var event = event("crowd-mixed-goal");
        var controller = controller(event, issuer);
        controller.state().block(TIMEOUT);
        store.join(event.id(), false, "actual-one").block(TIMEOUT);
        store.join(event.id(), false, "actual-two").block(TIMEOUT);
        var request = JSON.readValue("""
                {"count":3,"targetWaiting":3,"opening":false}
                """, CrowdQueueController.ArrivalRequest.class);
        assertEquals(1, controller.join(request).block(TIMEOUT).tickets().size());
        var mixed = controller.state().block(TIMEOUT);
        assertEquals(2L, mixed.waitingActual());
        assertEquals(1L, mixed.waitingSimulated());

        var full = event("crowd-full-goal");
        var fullController = controller(full, issuer);
        store.join(full.id(), false, "actual-one").block(TIMEOUT);
        store.join(full.id(), false, "actual-two").block(TIMEOUT);
        store.join(full.id(), false, "actual-three").block(TIMEOUT);
        assertTrue(fullController.join(request).block(TIMEOUT).tickets().isEmpty());
    }

    @Test
    void signingFailureLeavesOnlyTheUnsignedTicketPendingForRetry() {
        var event = event("crowd-signing");
        var signer = spy(issuer);
        var controller = controller(event, signer);
        var batch = controller.join(new CrowdQueueController.ArrivalRequest(2, false, 1500)).block(TIMEOUT);
        var first = batch.tickets().get(0);
        var second = batch.tickets().get(1);
        assertEquals(2, store.advance(event, "crowd-test", clock.instant()).block(TIMEOUT));
        doThrow(new IllegalStateException("test signer unavailable")).doCallRealMethod()
                .when(signer).issue(any(), argThat(ticket -> ticket.sequence() == second.sequence()), any());

        var request = new CrowdQueueController.AdmissionRequest(batch.tickets());
        var partiallyIssued = controller.admit(request).block(TIMEOUT);
        assertEquals(first.sequence(), partiallyIssued.issued().getFirst().sequence());
        assertEquals(1, partiallyIssued.issued().size());
        assertEquals(List.of(second), partiallyIssued.retryable());
        assertCounts(event, 1, 1, 1, 2);
        var retried = controller.admit(new CrowdQueueController.AdmissionRequest(partiallyIssued.retryable())).block(TIMEOUT);
        assertEquals(second.sequence(), retried.issued().getFirst().sequence());
        assertEquals(1, retried.issued().size());
        assertTrue(retried.retryable().isEmpty());
        assertCounts(event, 0, 2, 2, 2);
        var receipts = controller.admit(request).block(TIMEOUT);
        assertEquals(List.of(partiallyIssued.issued().getFirst(), retried.issued().getFirst()), receipts.issued());
        assertCounts(event, 0, 2, 2, 2);
    }

    @Test
    void aReissuedSequenceCanOnlyBeExchangedByTheCurrentTicket() {
        var event = event("crowd-rewind");
        var controller = controller(event, issuer);
        var arrival = new CrowdQueueController.ArrivalRequest(1, false, 1500);
        var original = controller.join(arrival).block(TIMEOUT).tickets().getFirst();
        redis.delete(redis.keys(QueueStore.key(event.id(), "*"))).block(TIMEOUT);
        var replacement = controller.join(arrival).block(TIMEOUT).tickets().getFirst();
        assertEquals(original.sequence(), replacement.sequence());
        assertNotEquals(original.identity(), replacement.identity());
        assertEquals(1, store.advance(event, "crowd-test", clock.instant()).block(TIMEOUT));
        var stale = controller.admit(new CrowdQueueController.AdmissionRequest(List.of(original))).block(TIMEOUT);
        assertTrue(stale.issued().isEmpty());
        assertTrue(stale.retryable().isEmpty());
        assertCounts(event, 1, 0, 0, 1);
        assertEquals(1, controller.admit(new CrowdQueueController.AdmissionRequest(List.of(replacement)))
                .block(TIMEOUT).issued().size());
        assertCounts(event, 0, 1, 1, 1);
    }

    @Test
    void redisClosureCancelsUnissuedTicketsAndPreservesReceiptsAcrossReopening() {
        var open = event("crowd-lifecycle");
        var controller = controller(open, issuer);
        var joined = controller.join(new CrowdQueueController.ArrivalRequest(3, false, 1500)).block(TIMEOUT).tickets();
        assertEquals(2, store.advance(open, "crowd-test", clock.instant()).block(TIMEOUT));
        var firstRequest = new CrowdQueueController.AdmissionRequest(List.of(joined.getFirst()));
        var issued = controller.admit(firstRequest).block(TIMEOUT);
        assertEquals(1, issued.issued().size());
        assertCounts(open, 1, 1, 1, 3);

        var closed = new QueueSettings.Event(open.id(), open.opensAt(), open.capacity(), open.maxPerSecond(),
                QueueSettings.Status.CLOSED);
        var observedAt = clock.instant();
        store.observe(closed, observedAt).block(TIMEOUT);
        var rejected = assertThrows(ResponseStatusException.class,
                () -> controller.join(new CrowdQueueController.ArrivalRequest(1, false, 1500)).block(TIMEOUT));
        assertEquals(409, rejected.getStatusCode().value());
        assertEquals(issued, controller(closed, issuer).admit(firstRequest).block(TIMEOUT));
        var unissued = new CrowdQueueController.AdmissionRequest(joined.subList(1, joined.size()));
        assertTrue(controller.admit(unissued).block(TIMEOUT).issued().isEmpty());
        assertCounts(closed, 0, 1, 1, 3);

        store.observe(open, observedAt.plusSeconds(1)).block(TIMEOUT);
        assertTrue(controller.admit(unissued).block(TIMEOUT).issued().isEmpty());
        var fresh = await().atMost(TIMEOUT).until(
                () -> controller.join(new CrowdQueueController.ArrivalRequest(1, false, 1500)).block(TIMEOUT),
                response -> !response.tickets().isEmpty()).tickets().getFirst();
        assertEquals(joined.getLast().sequence() + 1, fresh.sequence());
        await().atMost(TIMEOUT).until(() -> store.advance(open, "crowd-test", clock.instant()).block(TIMEOUT) == 1);
        assertEquals(1, controller.admit(new CrowdQueueController.AdmissionRequest(List.of(fresh)))
                .block(TIMEOUT).issued().size());
        assertCounts(open, 0, 2, 2, 4);
    }

    private QueueSettings.Event event(String id) {
        return new QueueSettings.Event(id, clock.instant().minusSeconds(60), 5, 2, QueueSettings.Status.OPEN);
    }

    private CrowdQueueController controller(QueueSettings.Event event, AdmissionIssuer signer) {
        var settings = new QueueSettings(TEST_SECRET, List.of(event), null, event.id(), null,
                "http://127.0.0.1", false, null);
        return new CrowdQueueController(redis, new QueueEventCatalog(settings, clock, store), signer, settings, clock);
    }

    private void assertCounts(QueueSettings.Event event, long pending, long active, long issued, long arrivals) {
        var reading = store.monitor(event, clock.instant()).block(TIMEOUT);
        assertEquals(pending, reading.pending());
        assertEquals(active, reading.active());
        assertEquals(issued, reading.issued());
        assertEquals(arrivals, reading.simulatedArrivals());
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
