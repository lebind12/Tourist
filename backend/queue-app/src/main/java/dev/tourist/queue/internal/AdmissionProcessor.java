package dev.tourist.queue.internal;

import java.time.Clock;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

@Component
@ConditionalOnProperty(name = "tourist.queue.processor-enabled", matchIfMissing = true)
final class AdmissionProcessor {

    private static final Logger LOG = LoggerFactory.getLogger(AdmissionProcessor.class);
    private final String owner = UUID.randomUUID().toString();
    private final QueueEventCatalog catalog;
    private final QueueStore store;
    private final Clock clock;
    private final QueueExperiments experiments;

    AdmissionProcessor(QueueEventCatalog catalog, QueueStore store, Clock clock, QueueExperiments experiments) {
        this.catalog = catalog;
        this.store = store;
        this.clock = clock;
        this.experiments = experiments;
    }

    @Scheduled(fixedDelay = 1000)
    Mono<Void> tick() {
        return Mono.defer(() -> {
            experiments.onTick();
            var now = clock.instant();
            return Flux.fromIterable(catalog.entries())
                    .filter(entry -> !now.isBefore(entry.event().opensAt()))
                    .flatMap(entry -> store.advance(entry.event(), owner, now, entry.observed())
                            .onErrorResume(error -> {
                                LOG.warn("Could not advance holiday queue for {}", entry.event().id(), error);
                                return Mono.empty();
                            }))
                    .then();
        });
    }
}
