package dev.tourist.member.internal.reservationevents;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.TimeGauge;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import dev.tourist.shared.api.events.KafkaEventSubscriber;
import dev.tourist.shared.api.events.ReservationEventChannel;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

@Component
@Profile("reservation-events")
final class ReservationEventListener implements SmartLifecycle {
    private static final System.Logger LOG = System.getLogger(ReservationEventListener.class.getName());

    private final ReservationEventConsumer projection;
    private final String bootstrapServers;
    private final Clock clock;
    private final AtomicLong pending = new AtomicLong(-1);
    private final AtomicLong lastEventAgeMillis = new AtomicLong(-1);
    private volatile boolean running;
    private volatile KafkaEventSubscriber active;
    private Thread worker;

    ReservationEventListener(ReservationEventConsumer projection, Clock clock, MeterRegistry meters,
                            @Value("${TOURIST_KAFKA_BOOTSTRAP_SERVERS:localhost:9092}") String bootstrapServers) {
        this.projection = projection;
        this.bootstrapServers = bootstrapServers;
        this.clock = clock;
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
                        ReservationEventChannel.LODGING_TOPIC, ReservationEventChannel.MEMBER_GROUP)) {
                    active = subscriber;
                    long nextSample = System.nanoTime();
                    while (running) {
                        subscriber.receiveOne(Duration.ofMillis(500), event -> {
                            projection.consume(event);
                            lastEventAgeMillis.set(Math.max(0, Duration.between(event.occurredAt(), clock.instant()).toMillis()));
                        });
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
    private void samplePending(KafkaEventSubscriber subscriber) {
        try {
            pending.set(subscriber.uncommittedCount(Duration.ofSeconds(1)));
        } catch (RuntimeException unavailable) {
            pending.set(-1);
        }
    }
}
