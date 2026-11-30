package dev.tourist.member.internal.reservationevents;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.TimeGauge;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import dev.tourist.shared.api.events.KafkaEventSubscriber;
import dev.tourist.shared.api.events.ReservationEventChannel;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
@Profile("reservation-events & !local-readonly")
final class ReservationEventListener implements SmartLifecycle {
    private static final System.Logger LOG = System.getLogger(ReservationEventListener.class.getName());

    private final ReservationEventConsumer projection;
    private final String bootstrapServers;
    private final Clock clock;
    private final JdbcClient jdbc;
    private final Counter quarantined;
    private final AtomicLong pending = new AtomicLong(-1);
    private final AtomicLong lastEventAgeMillis = new AtomicLong(-1);
    private volatile boolean running;
    private volatile KafkaEventSubscriber active;
    private Thread worker;

    ReservationEventListener(ReservationEventConsumer projection, Clock clock, MeterRegistry meters, JdbcClient jdbc,
                            @Value("${TOURIST_KAFKA_BOOTSTRAP_SERVERS:localhost:9092}") String bootstrapServers) {
        this.projection = projection;
        this.bootstrapServers = bootstrapServers;
        this.clock = clock;
        this.jdbc = jdbc;
        quarantined = Counter.builder("tourist.member.reservation.events.quarantined")
                .description("New reservation records durably quarantined").register(meters);
        Gauge.builder("tourist.member.reservation.events.pending", pending, AtomicLong::doubleValue)
                .description("Uncommitted records in the assigned reservation topic partitions").register(meters);
        TimeGauge.builder("tourist.member.reservation.events.age", lastEventAgeMillis, TimeUnit.MILLISECONDS,
                AtomicLong::doubleValue).description("Time from event occurrence to member projection commit")
                .register(meters);
    }

    @Override
    public synchronized void start() {
        if (worker != null && worker.isAlive()) return;
        running = true;
        worker = Thread.ofPlatform().daemon().name("member-reservation-events").start(this::listen);
    }

    @Override
    public synchronized void stop() {
        running = false;
        var subscriber = active;
        if (subscriber != null) subscriber.wakeup();
        if (worker == null) return;
        try {
            if (!worker.join(Duration.ofSeconds(10))) {
                LOG.log(System.Logger.Level.WARNING, "Reservation event consumer is still shutting down");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    private void listen() {
        try {
            while (running) {
                try (var subscriber = new KafkaEventSubscriber(bootstrapServers,
                        List.of(ReservationEventChannel.LODGING_TOPIC, ReservationEventChannel.TRANSPORT_TOPIC),
                        ReservationEventChannel.MEMBER_GROUP)) {
                    active = subscriber;
                    long nextSample = System.nanoTime();
                    while (running) {
                        subscriber.receiveOne(Duration.ofMillis(500), (topic, event) -> {
                            if (!ReservationEventChannel.matches(topic, event.type())) {
                                throw new KafkaEventSubscriber.InvalidEvent("topic_type_mismatch");
                            }
                            if (projection.consume(event)) {
                                lastEventAgeMillis.set(Math.max(0,
                                        Duration.between(event.occurredAt(), clock.instant()).toMillis()));
                            }
                        }, this::quarantine);
                        long now = System.nanoTime();
                        if (now - nextSample >= 0) {
                            samplePending(subscriber);
                            nextSample = now + Duration.ofSeconds(5).toNanos();
                        }
                    }
                } catch (SQLException | RuntimeException failure) {
                    if (!running) return;
                    LOG.log(System.Logger.Level.WARNING, "Retrying reservation event consumption after {0}",
                            failure.getClass().getSimpleName());
                    Thread.sleep(Duration.ofSeconds(1));
                } finally {
                    active = null;
                    pending.set(-1);
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } finally {
            running = false;
        }
    }

    private void quarantine(KafkaEventSubscriber.RejectedRecord record, KafkaEventSubscriber.InvalidEvent failure) {
        int inserted = jdbc.sql("""
                INSERT INTO member.dead_reservation_event
                    (topic, partition_id, record_offset, event_key, event_value, reason)
                VALUES (:topic, :partition, :offset, :key, :value, :reason)
                ON CONFLICT (topic, partition_id, record_offset) DO NOTHING
                """).param("topic", record.topic()).param("partition", record.partition())
                .param("offset", record.offset()).param("key", record.key(), java.sql.Types.BINARY)
                .param("value", record.value(), java.sql.Types.BINARY).param("reason", failure.getMessage()).update();
        if (inserted == 0) return;
        quarantined.increment();
        LOG.log(System.Logger.Level.WARNING, "Quarantined Kafka reservation record {0}/{1}/{2} ({3})",
                record.topic(), record.partition(), record.offset(), failure.getMessage());
    }

    private void samplePending(KafkaEventSubscriber subscriber) {
        try {
            pending.set(subscriber.uncommittedCount(Duration.ofSeconds(1)));
        } catch (RuntimeException unavailable) {
            pending.set(-1);
        }
    }
}
