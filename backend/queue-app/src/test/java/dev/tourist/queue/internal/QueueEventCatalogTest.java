package dev.tourist.queue.internal;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class QueueEventCatalogTest {

    @Test
    void consumesTransportConfigurationAndRefusesNewArrivalsWhenItBecomesStale() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var available = new AtomicBoolean(true);
        server.createContext("/internal/holiday/queue-events", exchange -> {
            try (exchange) {
                if (!available.get()) {
                    exchange.sendResponseHeaders(503, -1);
                    return;
                }
                byte[] body = """
                        {"items":[
                            {"id":"live","opensAt":"2026-01-01T00:00:00Z","capacity":7,"maxPerSecond":3,"status":"OPEN"},
                            {"id":"old","opensAt":"2026-01-01T00:00:00Z","capacity":4,"maxPerSecond":2,"status":"CLOSED"}
                        ], "bookingStages":{"live":{"seatSelection":3,"hold":2,"paymentComplete":1}}}
                        """.getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        server.start();
        try {
            var clock = new AdjustableClock();
            var settings = new QueueSettings("", List.of(), null, "live", "",
                    "http://127.0.0.1:" + server.getAddress().getPort(), true, null);
            var store = mock(QueueStore.class);
            when(store.deletedEvents(any(), any())).thenReturn(Mono.just(List.of()));
            when(store.observe(any(), any())).thenReturn(Mono.just(1L));
            var catalog = new QueueEventCatalog(settings, clock, store);
            try {
                assertEquals(QueueFailure.QUEUE_CATALOG_UNAVAILABLE,
                        assertThrows(QueueFailure.Rejection.class, () -> catalog.joinableEvent("live")).failure);
                catalog.refresh().block(Duration.ofSeconds(3));

                var event = catalog.joinableEvent("live");
                assertTrue(event.isOpen(clock.instant()));
                assertEquals(7, event.capacity());
                assertEquals(3, event.maxPerSecond());
                assertFalse(catalog.joinableEvent("old").isOpen(clock.instant()));
                assertEquals(new QueueEventCatalog.BookingStages(3, 2, 1), catalog.bookingStages("live"));
                assertEquals(new QueueEventCatalog.BookingStages(0, 0, 0), catalog.bookingStages("old"));
                assertThrows(QueueFailure.Rejection.class, () -> catalog.joinableEvent("unknown"));

                available.set(false);
                clock.now = clock.now.plusSeconds(31);
                catalog.refresh().block(Duration.ofSeconds(3));
                assertEquals(event, catalog.event("live"));
                assertEquals(503, assertThrows(QueueFailure.Rejection.class, () -> catalog.joinableEvent("live"))
                        .failure.status.value());
            } finally {
                catalog.close();
            }
        } finally {
            server.stop(0);
        }
    }

    private static final class AdjustableClock extends Clock {
        Instant now = Instant.parse("2026-11-29T00:00:00Z");

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(now, zone);
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
