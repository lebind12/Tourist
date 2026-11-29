package dev.tourist.queue.internal;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import java.util.stream.Collectors;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import tools.jackson.databind.json.JsonMapper;

@Component
final class QueueEventCatalog {

    private static final Logger LOG = LoggerFactory.getLogger(QueueEventCatalog.class);
    private static final Duration MAX_AGE = Duration.ofSeconds(30);
    private static final Duration FETCH_TIMEOUT = Duration.ofSeconds(2);
    private final HttpClient transport;
    private final HttpRequest request;
    private final JsonMapper json = new JsonMapper();
    private final Clock clock;
    private final QueueStore store;
    private final boolean inline;
    private final AtomicReference<Catalog> catalog;

    QueueEventCatalog(QueueSettings settings, Clock clock, QueueStore store) {
        this.clock = clock;
        this.store = store;
        inline = !settings.events().isEmpty();
        boolean remote = !inline && settings.catalogEnabled();
        transport = remote ? HttpClient.newBuilder().connectTimeout(FETCH_TIMEOUT).build() : null;
        request = remote ? HttpRequest.newBuilder(URI.create(settings.transportBaseUrl()).resolve("/internal/holiday/queue-events"))
                .timeout(FETCH_TIMEOUT).build() : null;
        var initial = settings.events().stream().map(event -> new Entry(event, 0))
                .collect(Collectors.toUnmodifiableMap(entry -> entry.event().id(), Function.identity()));
        catalog = new AtomicReference<>(new Catalog(initial, inline ? clock.instant() : null, null, Map.of()));
    }

    @Scheduled(fixedDelay = 5000)
    Mono<Void> refresh() {
        if (transport == null) {
            return Mono.empty();
        }
        return Mono.fromCallable(this::fetch).subscribeOn(Schedulers.boundedElastic())
                .timeout(FETCH_TIMEOUT.plusSeconds(1))
                .flatMap(events -> store.deletedEvents(events.items(), events.sampledAt())
                        .flatMapMany(Flux::fromIterable)
                        .flatMap(id -> store.deleteEvent(id, events.sampledAt(), clock.instant()))
                        .thenMany(Flux.fromIterable(events.items()))
                        .flatMap(event -> store.observe(event, events.sampledAt()).map(transition -> {
                            if (transition < 0) {
                                throw new IllegalStateException("Superseded holiday event state for " + event.id());
                            }
                            return new Entry(event, transition);
                        }))
                        .collectMap(entry -> entry.event().id())
                        .doOnNext(entries -> {
                            var next = new Catalog(Map.copyOf(entries), clock.instant(), events.sampledAt(), events.bookingStages());
                            catalog.updateAndGet(current -> current.sampledAt() == null
                                    || !next.sampledAt().isBefore(current.sampledAt()) ? next : current);
                        }))
                .onErrorResume(error -> {
                    LOG.warn("Could not refresh holiday event settings", error);
                    return Mono.empty();
                }).then();
    }

    private Events fetch() throws IOException, InterruptedException {
        Instant startedAt = Instant.now();
        var response = transport.send(request, HttpResponse.BodyHandlers.ofByteArray());
        if (response.statusCode() != 200) {
            throw new IOException("Holiday event catalog returned HTTP " + response.statusCode());
        }
        var events = json.readValue(response.body(), Events.class);
        return events.sampledAt() == null ? new Events(events.items(), startedAt, events.bookingStages()) : events;
    }

    @PreDestroy
    void close() {
        if (transport != null) {
            transport.shutdownNow();
        }
    }

    Collection<QueueSettings.Event> events() {
        return entries().stream().map(Entry::event).toList();
    }

    Collection<Entry> entries() {
        return catalog.get().entries().values();
    }

    QueueSettings.Event event(String eventId) {
        return eventOf(catalog.get().entries().get(eventId));
    }

    QueueSettings.Event availableEvent(String eventId) {
        return eventOf(availableEntry(eventId));
    }

    Entry availableEntry(String eventId) {
        var current = catalog.get();
        if (current.loadedAt() == null) {
            throw QueueFailure.QUEUE_CATALOG_UNAVAILABLE.rejection();
        }
        return current.entries().get(eventId);
    }

    QueueSettings.Event joinableEvent(String eventId) {
        return joinableEntry(eventId).event();
    }

    Entry joinableEntry(String eventId) {
        var current = catalog.get();
        if (current.loadedAt() == null || (!inline && current.loadedAt().plus(MAX_AGE).isBefore(clock.instant()))) {
            throw QueueFailure.QUEUE_CATALOG_UNAVAILABLE.rejection();
        }
        var entry = current.entries().get(eventId);
        if (entry == null) {
            throw QueueFailure.EVENT_NOT_FOUND.rejection();
        }
        return entry;
    }

    private static QueueSettings.Event eventOf(Entry entry) {
        return entry == null ? null : entry.event();
    }

    BookingStages bookingStages(String eventId) {
        return catalog.get().bookingStages().getOrDefault(eventId, new BookingStages(0, 0, 0));
    }

    private record Catalog(Map<String, Entry> entries, Instant loadedAt, Instant sampledAt,
                           Map<String, BookingStages> bookingStages) {
    }

    record Entry(QueueSettings.Event event, long transition) {
        boolean observed() {
            return transition != 0;
        }
    }

    record Events(List<QueueSettings.Event> items, Instant sampledAt, Map<String, BookingStages> bookingStages) {
        Events {
            bookingStages = bookingStages == null ? Map.of() : Map.copyOf(bookingStages);
        }
    }

    record BookingStages(long seatSelection, long hold, long paymentComplete) {
    }
}
