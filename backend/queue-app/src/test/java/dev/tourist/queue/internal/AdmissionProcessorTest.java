package dev.tourist.queue.internal;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import reactor.core.publisher.Flux;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;

class AdmissionProcessorTest extends QueueRedisTest {

    private static final Duration TIMEOUT = Duration.ofSeconds(3);
    private static final Instant NOW = Instant.parse("2026-11-29T00:00:00Z");

    @Autowired QueueStore store;

    @Test
    void threeProcessorsRespectRateAndCapacityAndTakeOverAnExpiredLease() {
        var event = new QueueSettings.Event("concurrent", NOW, 3, 2, QueueSettings.Status.OPEN);
        for (int i = 0; i < 6; i++) {
            store.join(event.id(), false, "ticket-" + (i + 1)).block(TIMEOUT);
        }

        var contenders = List.of("instance-one", "instance-two", "instance-three");
        var results = Flux.fromIterable(contenders)
                .flatMap(owner -> store.advance(event, owner, NOW).map(count -> new TickResult(owner, count)))
                .collectList().block(TIMEOUT);
        assertEquals(List.of(-1L, -1L, 2L), results.stream().map(TickResult::count).sorted().toList());
        String leader = results.stream().filter(result -> result.count() == 2).findFirst().orElseThrow().owner();
        String successor = contenders.stream().filter(owner -> !owner.equals(leader)).findFirst().orElseThrow();

        var first = store.snapshot(event.id(), NOW).block(TIMEOUT);
        assertEquals(2, first.pointer());
        assertEquals(2, first.pending().size());
        assertEquals(NOW.plusSeconds(10).toEpochMilli(), first.pending().get(2L).deadline());
        var ticket = new QueueTicketCodec.Ticket(1, NOW, 1, "ticket-1");
        var receipt = new QueueStore.Receipt("test-admission", NOW.plusSeconds(601));
        assertEquals(receipt, store.exchange(event, ticket, NOW.plusSeconds(1), receipt).block(TIMEOUT));
        assertEquals(receipt, store.exchange(event, ticket, NOW.plusSeconds(2), null).block(TIMEOUT));
        assertEquals(QueueStore.ExchangeStatus.EXPIRED,
                store.exchange(event, ticket, NOW.plusSeconds(601), null).block(TIMEOUT));
        assertEquals(-1L, store.advance(event, leader, NOW.plusSeconds(2)).block(TIMEOUT));

        await().atMost(Duration.ofSeconds(3)).until(() -> store.advance(event, leader, NOW.plusSeconds(2))
                .block(TIMEOUT) == 1);
        var full = store.snapshot(event.id(), NOW.plusSeconds(2)).block(TIMEOUT);
        assertEquals(3, full.pointer());
        assertEquals(3, full.active().size() + full.pending().size());
        assertEquals(-1L, store.advance(event, successor, NOW.plusSeconds(11)).block(TIMEOUT));

        await().atMost(Duration.ofSeconds(5)).until(() -> store.advance(event, successor, NOW.plusSeconds(11))
                .block(TIMEOUT) == 1);
        var handedOver = store.snapshot(event.id(), NOW.plusSeconds(11)).block(TIMEOUT);
        assertEquals(4, handedOver.pointer());
        assertEquals(List.of(3L, 4L), handedOver.pending().keySet().stream().sorted().toList());
        assertEquals(1, handedOver.active().size());

        await().atMost(Duration.ofSeconds(3)).until(() -> store.advance(event, successor, NOW.plusSeconds(601))
                .block(TIMEOUT) == 2);
        var cleaned = store.snapshot(event.id(), NOW.plusSeconds(601)).block(TIMEOUT);
        assertEquals(6, cleaned.pointer());
        assertEquals(List.of(5L, 6L), cleaned.pending().keySet().stream().sorted().toList());
        assertEquals(0, cleaned.active().size());

        await().atMost(Duration.ofSeconds(3)).until(() -> store.advance(event, successor, NOW.plusSeconds(611))
                .block(TIMEOUT) == 0);
        assertEquals(6, store.snapshot(event.id(), NOW.plusSeconds(611)).block(TIMEOUT).pointer());
    }

    private record TickResult(String owner, long count) {
    }
}
