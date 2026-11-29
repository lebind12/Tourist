package dev.tourist.member.internal.reservationevents;

import java.sql.SQLException;
import java.time.Duration;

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
    private volatile boolean running;
    private volatile KafkaEventSubscriber active;
    private Thread worker;

    ReservationEventListener(ReservationEventConsumer projection,
                            @Value("${TOURIST_KAFKA_BOOTSTRAP_SERVERS:localhost:9092}") String bootstrapServers) {
        this.projection = projection;
        this.bootstrapServers = bootstrapServers;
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
                    while (running) {
                        subscriber.receiveOne(Duration.ofMillis(500), projection::consume);
                    }
                } catch (SQLException | RuntimeException failure) {
                    if (!running) return;
                    LOG.log(System.Logger.Level.WARNING, "Retrying reservation event consumption after {0}",
                            failure.getClass().getSimpleName());
                    Thread.sleep(Duration.ofSeconds(1));
                } finally {
                    active = null;
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } finally {
            running = false;
        }
    }
}
