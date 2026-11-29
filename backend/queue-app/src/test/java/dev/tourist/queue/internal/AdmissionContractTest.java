package dev.tourist.queue.internal;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AdmissionContractTest extends QueueRedisTest {

    private static final Duration TIMEOUT = Duration.ofSeconds(3);

    @Autowired ReactiveStringRedisTemplate redis;
    @Autowired Clock clock;
    @Autowired QueueService queue;
    @Autowired QueueStore store;
    @Autowired QueueTicketCodec codec;
    @Autowired QueueEventCatalog catalog;
    @Autowired AdmissionIssuer issuer;
    @Autowired QueueExperiments experiments;

    @Test
    void signingFailureLeavesTheSlotAvailableForExactlyOneRetry() {
        String eventId = "signing-retry";
        var ticket = queue.join(eventId, false).block(TIMEOUT);
        var now = clock.instant();
        assertEquals(1, store.advance(catalog.event(eventId), "signing-test", now).block(TIMEOUT));
        var signer = mock(AdmissionIssuer.class);
        when(signer.issue(any(), any(), any())).thenThrow(new IllegalStateException("test signer unavailable"));
        var failing = new QueueService(store, codec, clock, catalog, signer, experiments);
        assertThrows(IllegalStateException.class, () -> failing.admit(eventId, ticket.id()).block(TIMEOUT));
        var afterFailure = store.monitor(catalog.event(eventId), now).block(TIMEOUT);
        assertEquals(1, afterFailure.pending());
        assertEquals(0, afterFailure.active());
        assertEquals(0, afterFailure.issued());

        var attempts = Flux.range(0, 2).flatMap(index -> Mono.defer(() -> queue.admit(eventId, ticket.id()))
                .map(admission -> "issued").onErrorResume(QueueFailure.Rejection.class,
                        rejection -> Mono.just(rejection.failure.name()))).collectList().block(TIMEOUT);
        assertEquals(List.of("QUEUE_TICKET_EXPIRED", "issued"), attempts.stream().sorted().toList());
        assertEquals(1, store.monitor(catalog.event(eventId), clock.instant()).block(TIMEOUT).issued());
    }

    @Test
    void aReissuedSequenceBelongsOnlyToTheNewTicket() throws Exception {
        String eventId = "rewound";
        String path = TICKETS.replace("/demo/", "/rewound/");
        var fixedClock = Clock.fixed(clock.instant(), clock.getZone());
        var instance = new QueueService(store, codec, fixedClock, catalog, issuer, experiments);
        var original = instance.join(eventId, false).block(TIMEOUT);
        redis.delete(redis.keys(QueueStore.key(eventId, "*"))).block(TIMEOUT);
        var replacement = instance.join(eventId, true).block(TIMEOUT);
        assertEquals(original.sequence(), replacement.sequence());
        assertNotEquals(original.id(), replacement.id());
        assertEquals(1, store.advance(catalog.event(eventId), "rewind-test", clock.instant()).block(TIMEOUT));
        queue.refresh().block(TIMEOUT);

        String first = path + "/" + original.id();
        String current = path + "/" + replacement.id();
        assertContract(HOLIDAY, POST, first + "/admission", request(POST, first + "/admission"), 410);
        assertContract(HOLIDAY, GET, first, request(GET, first), 410);
        assertContract(HOLIDAY, GET, current, request(GET, current), 200);
        assertContract(HOLIDAY, POST, current + "/admission", request(POST, current + "/admission"), 200);
    }

    @Test
    void anExistingTicketWithAnIndividualFingerprintCanStillBeExchanged() throws Exception {
        String eventId = "legacy";
        var now = clock.instant();
        var event = new QueueSettings.Event(eventId, now.minusSeconds(1), 2, 2, QueueSettings.Status.OPEN);
        var settings = new QueueSettings(TEST_SECRET, List.of(event), null, eventId, null, "http://127.0.0.1", false, null);
        var instance = new QueueService(store, codec, clock, new QueueEventCatalog(settings, clock), issuer, experiments);
        String actual = legacyTicket(eventId, 1, now);
        String simulated = legacyTicket(eventId, 2, now);
        redis.opsForValue().set(QueueStore.key(eventId, "last_seq"), "2").block(TIMEOUT);
        redis.opsForHash().put(QueueStore.key(eventId, "actors"), "1", QueueTicketCodec.fingerprint(actual)).block(TIMEOUT);
        redis.opsForHash().put(QueueStore.key(eventId, "actors"), "2", "bot").block(TIMEOUT);
        assertEquals(2, store.advance(event, "legacy-test", now).block(TIMEOUT));
        instance.refresh().block(TIMEOUT);

        assertEquals(QueueService.Status.ADMITTABLE, instance.poll(eventId, actual).status());
        assertEquals(QueueFailure.QUEUE_TICKET_EXPIRED, assertThrows(QueueFailure.Rejection.class,
                () -> instance.admit(eventId, simulated).block(TIMEOUT)).failure);
        instance.admit(eventId, actual).block(TIMEOUT);
        assertEquals(1, store.monitor(event, now).block(TIMEOUT).issued());
    }

    private static String legacyTicket(String event, int sequence, Instant issuedAt) throws Exception {
        var encoder = Base64.getUrlEncoder().withoutPadding();
        String payload = encoder.encodeToString(event.getBytes(StandardCharsets.UTF_8))
                + "." + sequence + "." + issuedAt.toEpochMilli() + "." + sequence;
        var hmac = Mac.getInstance("HmacSHA256");
        hmac.init(new SecretKeySpec(Base64.getDecoder().decode(TEST_SECRET), "HmacSHA256"));
        return payload + "." + encoder.encodeToString(hmac.doFinal(payload.getBytes(StandardCharsets.US_ASCII)));
    }

    @Test
    void admitsOnlyDuringPendingWindowAndRejectsTicketReuse() throws Exception {
        var ticket = request(POST, TICKETS);
        assertEquals(201, ticket.statusCode(), ticket.body());
        var body = JSON.readTree(ticket.body());
        long sequence = body.get("sequence").asLong();
        String ticketPath = TICKETS + "/" + body.get("id").asString();
        String path = ticketPath + "/admission";
        var tooEarly = request(POST, path);
        assertContract(HOLIDAY, POST, path, tooEarly, 409);
        assertEquals("NOT_YOUR_TURN", JSON.readTree(tooEarly.body()).get("code").asString());

        redis.opsForValue().set(QueueStore.key("demo", "pointer"), Long.toString(sequence)).block(Duration.ofSeconds(2));
        redis.opsForZSet().add(QueueStore.key("demo", "pending"), Long.toString(sequence),
                clock.instant().plusSeconds(10).toEpochMilli()).block(Duration.ofSeconds(2));
        var admission = request(POST, path);
        assertContract(HOLIDAY, POST, path, admission, 200);
        assertContract(HOLIDAY, POST, path, request(POST, path), 410);

        var invalid = TICKETS + "/forged/admission";
        assertContract(HOLIDAY, POST, invalid, request(POST, invalid), 404);
    }

    @Test
    void rejectsPendingAtItsDeadlineEvenBeforeCleanup() throws Exception {
        var ticket = JSON.readTree(request(POST, TICKETS).body());
        String sequence = ticket.get("sequence").asString();
        String ticketPath = TICKETS + "/" + ticket.get("id").asString();
        redis.opsForValue().set(QueueStore.key("demo", "pointer"), sequence).block(Duration.ofSeconds(2));
        redis.opsForZSet().add(QueueStore.key("demo", "pending"), sequence,
                clock.instant().toEpochMilli()).block(Duration.ofSeconds(2));

        String path = ticketPath + "/admission";
        var admission = request(POST, path);
        assertContract(HOLIDAY, POST, path, admission, 410);
        assertEquals("QUEUE_TICKET_EXPIRED", JSON.readTree(admission.body()).get("code").asString());
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(3)).untilAsserted(
                () -> assertContract(HOLIDAY, GET, ticketPath, request(GET, ticketPath), 410));
    }
}
