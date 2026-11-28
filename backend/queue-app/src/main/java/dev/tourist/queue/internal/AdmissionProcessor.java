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
    private final QueueService queue;
    private final QueueStore store;
    private final Clock clock;

    AdmissionProcessor(QueueService queue, QueueStore store, Clock clock) {
        this.queue = queue;
        this.store = store;
        this.clock = clock;
    }

    @Scheduled(fixedRate = 1000)
    Mono<Void> tick() {
        return Mono.defer(() -> Flux.fromIterable(queue.events())
                .filter(event -> !clock.instant().isBefore(event.opensAt()))
                .flatMap(event -> store.advance(event, owner, clock.instant())
                        .onErrorResume(error -> {
                            LOG.warn("Could not advance holiday queue for {}", event.id(), error);
                            return Mono.empty();
                        }))
                .then());
    }
}
