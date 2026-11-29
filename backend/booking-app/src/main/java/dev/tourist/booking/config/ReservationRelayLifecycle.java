package dev.tourist.booking.config;

import dev.tourist.shared.api.events.KafkaEventPublisher;
import dev.tourist.shared.api.events.OutboxRelay;
import dev.tourist.shared.api.events.ReservationEventChannel;
import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import javax.sql.DataSource;
import org.springframework.context.SmartLifecycle;

class ReservationRelayLifecycle implements SmartLifecycle {
    private static final System.Logger LOG = System.getLogger(ReservationRelayLifecycle.class.getName());
    private final DataSource dataSource;
    private final Clock clock;
    private final String servers;
    private final String schema;
    private final String topic;
    private volatile ScheduledExecutorService worker;
    private KafkaEventPublisher publisher;

    ReservationRelayLifecycle(DataSource dataSource, Clock clock, String servers, String schema, String topic) {
        this.dataSource = dataSource;
        this.clock = clock;
        this.servers = servers;
        this.schema = schema;
        this.topic = topic;
    }

    @Override
    public synchronized void start() {
        if (worker != null) return;
        publisher = new KafkaEventPublisher(servers, topic, Duration.ofSeconds(5));
        worker = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().name(schema + "-outbox").daemon().factory());
        new OutboxRelay(dataSource, schema, (event, trace) -> {
            if (ReservationEventChannel.HOLIDAY_ADMISSION_ENDED.equals(event.type())) {
                publisher.publishTo(ReservationEventChannel.HOLIDAY_ADMISSION_TOPIC, event, trace);
            } else {
                publisher.publish(event, trace);
            }
        }, clock, Duration.ofSeconds(1), Duration.ofMinutes(1))
                .schedule(worker, Duration.ofMillis(500), 25,
                        failure -> LOG.log(System.Logger.Level.WARNING, "Outbox poll for " + schema + " failed: {0}",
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
