package dev.tourist.queue.internal;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;

@Component
final class QueueEventCatalog {

    private static final Logger LOG = LoggerFactory.getLogger(QueueEventCatalog.class);
    private static final Duration MAX_AGE = Duration.ofSeconds(30);
    private final WebClient transport;
    private final Clock clock;
    private final boolean reloadEnabled;
    private final boolean inline;
    private volatile Catalog catalog;

    QueueEventCatalog(QueueSettings settings, Clock clock) {
        this.transport = WebClient.builder().baseUrl(settings.transportBaseUrl()).build();
        this.clock = clock;
        inline = !settings.events().isEmpty();
        reloadEnabled = !inline && settings.catalogEnabled();
        catalog = new Catalog(index(settings.events()), inline ? clock.instant() : null);
    }

    @Scheduled(fixedDelay = 5000)
    Mono<Void> refresh() {
        if (!reloadEnabled) {
            return Mono.empty();
        }
        return Mono.defer(() -> transport.get().uri("/internal/holiday/queue-events")
                .retrieve().bodyToMono(Events.class)
                .timeout(Duration.ofSeconds(2))
                .doOnNext(events -> catalog = new Catalog(index(events.items()), clock.instant()))
                .onErrorResume(error -> {
                    LOG.warn("Could not refresh holiday event settings from transport: {}", error.toString());
                    return Mono.empty();
                }).then());
    }

    Collection<QueueSettings.Event> events() {
        return catalog.events().values();
    }

    QueueSettings.Event event(String eventId) {
        return catalog.events().get(eventId);
    }

    QueueSettings.Event availableEvent(String eventId) {
        var current = catalog;
        if (current.loadedAt() == null) {
            throw QueueFailure.QUEUE_CATALOG_UNAVAILABLE.rejection();
        }
        return current.events().get(eventId);
    }

    QueueSettings.Event joinableEvent(String eventId) {
        var current = catalog;
        if (current.loadedAt() == null || (!inline && current.loadedAt().plus(MAX_AGE).isBefore(clock.instant()))) {
            throw QueueFailure.QUEUE_CATALOG_UNAVAILABLE.rejection();
        }
        var event = current.events().get(eventId);
        if (event == null) {
            throw QueueFailure.EVENT_NOT_FOUND.rejection();
        }
        return event;
    }

    private static Map<String, QueueSettings.Event> index(List<QueueSettings.Event> events) {
        return events.stream().collect(Collectors.toUnmodifiableMap(QueueSettings.Event::id, Function.identity()));
    }

    private record Catalog(Map<String, QueueSettings.Event> events, Instant loadedAt) {
    }

    record Events(List<QueueSettings.Event> items) {
    }
}
