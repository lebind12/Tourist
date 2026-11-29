package dev.tourist.queue.internal;

import dev.tourist.shared.api.events.EventEnvelope;
import dev.tourist.shared.api.events.KafkaEventSubscriber;
import dev.tourist.shared.api.events.ReservationEventChannel;
import java.sql.SQLException;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

@Component
@Profile("reservation-events")
final class HolidayAdmissionEvents implements SmartLifecycle {
    private static final System.Logger LOG = System.getLogger(HolidayAdmissionEvents.class.getName());
    private final QueueStore store;
    private final String servers;
    private final String consumerGroup;
    private volatile KafkaEventSubscriber active;
    private volatile boolean running;
    private Thread worker;

    HolidayAdmissionEvents(QueueStore store, @Value("${TOURIST_KAFKA_BOOTSTRAP_SERVERS:localhost:9092}") String servers,
                           @Value("${tourist.queue.admission-consumer-group:tourist-queue-holiday-admission-v1}")
                           String consumerGroup) {
        this.store = store;
        this.servers = servers;
        this.consumerGroup = consumerGroup;
    }

    @Override
    public synchronized void start() {
        if (worker != null && worker.isAlive()) return;
        running = true;
        worker = Thread.ofPlatform().daemon().name("queue-admission-events").start(this::listen);
    }

    @Override
    public synchronized void stop() {
        running = false;
        var subscriber = active;
        if (subscriber != null) subscriber.wakeup();
        if (worker == null) return;
        try {
            if (!worker.join(Duration.ofSeconds(8))) {
                LOG.log(System.Logger.Level.WARNING, "Holiday admission consumer is still shutting down");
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
                try (var subscriber = new KafkaEventSubscriber(servers, ReservationEventChannel.HOLIDAY_ADMISSION_TOPIC, consumerGroup)) {
                    active = subscriber;
                    while (running) {
                        subscriber.receiveOne(Duration.ofMillis(500), this::handle, (record, failure) ->
                                LOG.log(System.Logger.Level.WARNING, "Rejected holiday admission event at {0}/{1}/{2}: {3}",
                                        record.topic(), record.partition(), record.offset(), failure.getMessage()));
                    }
                } catch (SQLException | RuntimeException failure) {
                    if (!running) return;
                    LOG.log(System.Logger.Level.WARNING, "Retrying holiday admission consumption after {0}",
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

    private void handle(String topic, EventEnvelope event) {
        var payload = event.payload();
        var sequence = payload.path("sequence");
        var eventId = payload.path("eventId").asString("");
        var admissionId = payload.path("admissionId").asString("");
        if (!ReservationEventChannel.matches(topic, event.type()) || event.schemaVersion() != 1
                || eventId.isBlank() || admissionId.isBlank() || !sequence.isIntegralNumber() || !sequence.canConvertToLong()
                || sequence.asLong() <= 0) {
            throw new KafkaEventSubscriber.InvalidEvent("invalid_admission_ended");
        }
        store.complete(eventId, sequence.asLong(), admissionId).block(Duration.ofSeconds(4));
    }
}
