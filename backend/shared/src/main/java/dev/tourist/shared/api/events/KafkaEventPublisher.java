package dev.tourist.shared.api.events;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;

import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.KafkaException;
import org.apache.kafka.common.errors.InterruptException;
import org.apache.kafka.common.serialization.StringSerializer;

public final class KafkaEventPublisher implements OutboxRelay.Publisher, AutoCloseable {
    private final KafkaProducer<String, String> producer;
    private final String topic;

    public KafkaEventPublisher(String bootstrapServers, String topic, Duration deliveryTimeout) {
        int timeoutMillis = Math.toIntExact(deliveryTimeout.toMillis());
        if (timeoutMillis < 1) throw new IllegalArgumentException("Delivery timeout must be positive");
        this.topic = topic;
        producer = new KafkaProducer<>(Map.of(
                ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers,
                ProducerConfig.ACKS_CONFIG, "all",
                ProducerConfig.ENABLE_IDEMPOTENCE_CONFIG, true,
                ProducerConfig.MAX_BLOCK_MS_CONFIG, (long) timeoutMillis,
                ProducerConfig.DELIVERY_TIMEOUT_MS_CONFIG, timeoutMillis,
                ProducerConfig.REQUEST_TIMEOUT_MS_CONFIG, Math.max(1, timeoutMillis / 2),
                ProducerConfig.LINGER_MS_CONFIG, 0L), new StringSerializer(), new StringSerializer());
    }

    @Override
    public void publish(EventEnvelope event, EventTrace trace) throws InterruptedException {
        publishTo(topic, event, trace);
    }

    public void publishTo(String destination, EventEnvelope event, EventTrace trace) throws InterruptedException {
        var record = new ProducerRecord<>(destination, event.aggregateId(), EventJson.write(event));
        if (trace.traceparent() != null) {
            record.headers().add(EventTrace.PARENT, trace.traceparent().getBytes(StandardCharsets.UTF_8));
        }
        if (trace.tracestate() != null) {
            record.headers().add(EventTrace.STATE, trace.tracestate().getBytes(StandardCharsets.UTF_8));
        }
        try (var scope = trace.context().makeCurrent()) {
            awaitAcknowledgment(producer.send(record));
        } catch (InterruptException interrupted) {
            var failure = new InterruptedException(interrupted.getMessage());
            failure.initCause(interrupted);
            throw failure;
        } catch (ExecutionException failed) {
            throw new OutboxRelay.PublishFailed(failed.getCause());
        } catch (KafkaException failed) {
            throw new OutboxRelay.PublishFailed(failed);
        }
    }

    private static void awaitAcknowledgment(Future<?> delivery) throws ExecutionException {
        boolean interrupted = false;
        try {
            while (true) {
                try {
                    delivery.get();
                    return;
                } catch (InterruptedException deferred) {
                    // Releasing the database lock while this send is in flight could reorder a retry.
                    interrupted = true;
                }
            }
        } finally {
            if (interrupted) Thread.currentThread().interrupt();
        }
    }

    @Override
    public void close() {
        producer.close(Duration.ofSeconds(2));
    }
}
