package dev.tourist.queue.internal;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.web.server.ResponseStatusException;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

class QueueReviewRegressionTest extends QueueRedisTest {

    private static final Instant START = Instant.parse("2026-11-29T00:00:00Z");
    private static final Duration TIMEOUT = Duration.ofSeconds(4);

    @Autowired QueueStore store;
    @Autowired QueueTicketCodec codec;
    @Autowired AdmissionIssuer issuer;
    @Autowired QueueExperiments experiments;
    @Autowired ReactiveStringRedisTemplate redis;

    @Test
    void pendingSnapshotCannotExpireATicketExchangedBeforeTheDeadline() {
        var event = event("review-stale-pending", 2, 2);
        var clock = new MutableClock();
        var settings = new QueueSettings(TEST_SECRET, List.of(event), null, event.id(), null,
                "http://127.0.0.1", false, null);
        var queue = new QueueService(store, codec, clock, new QueueEventCatalog(settings, clock, store),
                issuer, experiments);
        String admitted = queue.join(event.id(), false).block(TIMEOUT).id();
        String expired = queue.join(event.id(), false).block(TIMEOUT).id();
        assertEquals(2L, store.advance(event, "leader", START).block(TIMEOUT));

        clock.now.set(START.plusMillis(9500));
        queue.refresh().block(TIMEOUT);
        clock.now.set(START.plusMillis(9800));
        var pass = queue.admit(event.id(), admitted).block(TIMEOUT);
        clock.now.set(START.plusMillis(10001));
        assertEquals(QueueFailure.QUEUE_CATALOG_UNAVAILABLE,
                assertThrows(QueueFailure.Rejection.class, () -> queue.poll(event.id(), admitted)).failure);
        assertEquals(pass, queue.admit(event.id(), admitted).block(TIMEOUT));
        queue.refresh().block(TIMEOUT);
        assertEquals(QueueService.Status.ADMITTED, queue.poll(event.id(), admitted).status());
        assertEquals(QueueFailure.QUEUE_TICKET_EXPIRED,
                assertThrows(QueueFailure.Rejection.class, () -> queue.poll(event.id(), expired)).failure);
    }

    @Test
    void olderLeaderAllocatesAtMostTheObservedCapacityAndRate() {
        for (var limit : List.of(event("review-capacity", 1, 5), event("review-rate", 5, 1),
                event("review-both", 1, 1))) {
            var older = event(limit.id(), 5, 5);
            store.observe(older, START).block(TIMEOUT);
            for (int sequence = 1; sequence <= 5; sequence++) {
                store.join(older.id(), false, "ticket-" + sequence).block(TIMEOUT);
            }
            store.observe(limit, START.plusSeconds(1)).block(TIMEOUT);
            store.observe(older, START).block(TIMEOUT);

            assertEquals(1L, store.advance(older, "old-leader", START.plusSeconds(2)).block(TIMEOUT), limit.id());
            assertEquals(1, store.snapshot(older.id(), START.plusSeconds(2)).block(TIMEOUT).pending().size());
        }
    }

    @Test
    void aFreshCatalogCleansUpDeletedEventsAndPreservesExistingPassesUntilExpiry() throws Exception {
        var event = event("review-deletion", 2, 2);
        var clock = Clock.fixed(START, ZoneOffset.UTC);
        var firstSample = Instant.now();
        var response = new AtomicReference<>("""
                {"sampledAt":"%s","items":[
                    {"id":"review-deletion","opensAt":"2026-01-01T00:00:00Z",
                     "capacity":2,"maxPerSecond":2,"status":"OPEN"}]}
                """.formatted(firstSample));
        var transport = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        transport.createContext("/internal/holiday/queue-events", exchange -> {
            try (exchange) {
                byte[] body = response.get().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        transport.start();
        var settings = new QueueSettings(TEST_SECRET, List.of(), null, event.id(), null,
                "http://127.0.0.1:" + transport.getAddress().getPort(), true, null);
        var initial = new QueueEventCatalog(settings, clock, store);
        var restarted = new QueueEventCatalog(settings, clock, store);
        try {
            initial.refresh().block(TIMEOUT);
            var queue = new QueueService(store, codec, clock, initial, issuer, experiments);
            var active = queue.join(event.id(), false).block(TIMEOUT);
            queue.join(event.id(), false).block(TIMEOUT);
            queue.join(event.id(), true).block(TIMEOUT);
            assertEquals(2L, store.advance(event, "old-leader", START).block(TIMEOUT));
            var pass = new QueueStore.Receipt("existing-pass", START.plusSeconds(4));
            var activeTicket = codec.decode(event.id(), active.id());
            assertEquals(pass, store.exchange(event, activeTicket, START, pass).block(TIMEOUT));

            response.set("{\"sampledAt\":\"%s\",\"items\":[]}".formatted(Instant.now()));
            restarted.refresh().block(TIMEOUT);
            assertEquals(1, store.snapshot(event.id(), START).block(TIMEOUT).pending().size());
            assertEquals(1, store.monitor(event, START).block(TIMEOUT).waitingBot());

            response.set("""
                    {"sampledAt":"%s","items":[
                        {"id":"review-remaining","opensAt":"2026-01-01T00:00:00Z",
                         "capacity":2,"maxPerSecond":2,"status":"OPEN"}]}
                    """.formatted(Instant.now()));
            restarted.refresh().block(TIMEOUT);
            assertNull(restarted.availableEvent(event.id()));
            var snapshot = store.snapshot(event.id(), START).block(TIMEOUT);
            assertEquals(snapshot.lastSequence(), snapshot.pointer());
            assertEquals(0, snapshot.pending().size());
            assertEquals(1, snapshot.active().size());
            for (String key : List.of("waiting_bot", "waiting_actual", "pending", "stats")) {
                assertFalse(redis.hasKey(QueueStore.key(event.id(), key)).block(TIMEOUT), key);
            }
            assertEquals(0L, store.join(event.id(), true, "late").block(TIMEOUT));
            assertEquals(0L, store.advance(event, "old-leader", START).block(TIMEOUT));
            assertEquals(pass, store.exchange(event, activeTicket, START, null).block(TIMEOUT));

            await().atMost(Duration.ofSeconds(8)).untilAsserted(() -> {
                for (String key : List.of("active", "actors", "ticket_ids", "last_seq", "pointer", "lifecycle",
                        "admission_receipt:1")) {
                    assertFalse(redis.hasKey(QueueStore.key(event.id(), key)).block(TIMEOUT), key);
                }
            });
            assertEquals(QueueFailure.EVENT_NOT_OPEN, assertThrows(QueueFailure.Rejection.class,
                    () -> queue.join(event.id(), false).block(TIMEOUT)).failure);
            assertEquals(0L, store.advance(event, "old-leader", START, true).block(TIMEOUT));
            var crowd = new CrowdQueueController(redis, initial, issuer, settings, clock);
            var arrival = new CrowdQueueController.ArrivalRequest(1, false, 1500);
            assertEquals(409, assertThrows(ResponseStatusException.class,
                    () -> crowd.join(arrival).block(TIMEOUT)).getStatusCode().value());
            assertFalse(redis.hasKey(QueueStore.key(event.id(), "waiting_bot")).block(TIMEOUT));
        } finally {
            initial.close();
            restarted.close();
            transport.stop(0);
        }
    }

    private static QueueSettings.Event event(String id, int capacity, int rate) {
        return new QueueSettings.Event(id, START, capacity, rate, QueueSettings.Status.OPEN);
    }

    private static final class MutableClock extends Clock {
        final AtomicReference<Instant> now = new AtomicReference<>(START);

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(instant(), zone); }
        @Override public Instant instant() { return now.get(); }
    }
}
