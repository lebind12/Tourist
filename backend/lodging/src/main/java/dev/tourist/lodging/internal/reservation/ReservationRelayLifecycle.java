package dev.tourist.lodging.internal.reservation;

import dev.tourist.shared.api.events.KafkaEventPublisher;
import dev.tourist.shared.api.events.OutboxRelay;
import dev.tourist.shared.api.events.ReservationEventChannel;
import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

@Component
@Profile("reservation-events")
class ReservationRelayLifecycle implements SmartLifecycle {
    private static final System.Logger LOG = System.getLogger(ReservationRelayLifecycle.class.getName());
    private final DataSource dataSource;
    private final Clock clock;
    private final String servers;
    private volatile ScheduledExecutorService worker;
    private KafkaEventPublisher publisher;

    ReservationRelayLifecycle(DataSource dataSource, Clock clock,
                              @Value("${TOURIST_KAFKA_BOOTSTRAP_SERVERS:localhost:9092}") String servers) {
        this.dataSource = dataSource;
        this.clock = clock;
        this.servers = servers;
    }

    @Override
    public synchronized void start() {
        if (worker != null) return;
        publisher = new KafkaEventPublisher(servers, ReservationEventChannel.LODGING_TOPIC, Duration.ofSeconds(5));
        worker = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().name("lodging-outbox").daemon().factory());
        new OutboxRelay(dataSource, "lodging", publisher, clock, Duration.ofSeconds(1), Duration.ofMinutes(1))
                .schedule(worker, Duration.ofMillis(500), 25,
                        failure -> LOG.log(System.Logger.Level.WARNING, "Lodging outbox poll failed: {0}",
                                failure.getClass().getSimpleName()));
    }

    @Override
    public synchronized void stop() {
        if (worker == null) return;
        worker.shutdown();
        try {
            if (!worker.awaitTermination(12, java.util.concurrent.TimeUnit.SECONDS)) worker.shutdownNow();
        } catch (InterruptedException interrupted) {
            worker.shutdownNow();
            Thread.currentThread().interrupt();
        } finally {
            publisher.close();
            worker = null;
        }
    }

    @Override
    public boolean isRunning() { return worker != null; }
}
