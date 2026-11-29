package dev.tourist.shared.api.events;

import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.apache.kafka.clients.consumer.CloseOptions;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.ByteArrayDeserializer;
import tools.jackson.core.JacksonException;

public final class KafkaEventSubscriber implements AutoCloseable {
    private final KafkaConsumer<byte[], byte[]> consumer;

    public KafkaEventSubscriber(String bootstrapServers, String topic, String group) {
        this(bootstrapServers, List.of(topic), group);
    }

    public KafkaEventSubscriber(String bootstrapServers, List<String> topics, String group) {
        consumer = new KafkaConsumer<>(Map.of(
                ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers,
                ConsumerConfig.GROUP_ID_CONFIG, group,
                ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG, false,
                ConsumerConfig.ALLOW_AUTO_CREATE_TOPICS_CONFIG, false,
                ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest",
                ConsumerConfig.MAX_POLL_RECORDS_CONFIG, 1,
                ConsumerConfig.DEFAULT_API_TIMEOUT_MS_CONFIG, 5000,
                ConsumerConfig.REQUEST_TIMEOUT_MS_CONFIG, 3000),
                new ByteArrayDeserializer(), new ByteArrayDeserializer());
        consumer.subscribe(topics);
    }

    /** The handler returns after its transaction commits. Polling and closing use the same thread. */
    public boolean receiveOne(Duration timeout, Handler handler) throws SQLException {
        return receiveOne(timeout, handler, (record, failure) -> { throw failure; });
    }

    public boolean receiveOne(Duration timeout, Handler handler, RejectionHandler rejected) throws SQLException {
        return receiveOne(timeout, (topic, event) -> handler.accept(event), rejected);
    }

    public boolean receiveOne(Duration timeout, RecordHandler handler, RejectionHandler rejected) throws SQLException {
        var records = consumer.poll(timeout);
        if (records.isEmpty()) return false;

        var record = records.iterator().next();
        var partition = new TopicPartition(record.topic(), record.partition());
        try {
            try {
                handle(record, handler);
            } catch (InvalidEvent failure) {
                rejected.accept(new RejectedRecord(record.topic(), record.partition(), record.offset(),
                        record.key(), record.value()), failure);
            }
            consumer.commitSync(Map.of(partition, new OffsetAndMetadata(record.offset() + 1)));
        } catch (SQLException | RuntimeException failure) {
            try {
                consumer.seek(partition, record.offset());
            } catch (RuntimeException rewindFailure) {
                failure.addSuppressed(rewindFailure);
            }
            throw failure;
        }
        return true;
    }

    private static void handle(ConsumerRecord<byte[], byte[]> record, RecordHandler handler) throws SQLException {
        var trace = new EventTrace(header(record, EventTrace.PARENT), header(record, EventTrace.STATE));
        var span = GlobalOpenTelemetry.getTracer("dev.tourist.shared.events").spanBuilder("tourist.reservation.project")
                .setParent(trace.context()).setSpanKind(SpanKind.CONSUMER).startSpan();
        try (var scope = span.makeCurrent()) {
            handler.accept(record.topic(), decode(record));
        } catch (SQLException | RuntimeException failure) {
            span.setStatus(StatusCode.ERROR);
            throw failure;
        } finally {
            span.end();
        }
    }

    private static String header(ConsumerRecord<byte[], byte[]> record, String name) {
        var header = record.headers().lastHeader(name);
        return header == null || header.value() == null ? null : new String(header.value(), StandardCharsets.UTF_8);
    }

    private static EventEnvelope decode(ConsumerRecord<byte[], byte[]> record) {
        if (record.value() == null) throw new InvalidEvent("invalid_envelope");
        EventEnvelope event;
        try {
            event = EventJson.read(record.value());
        } catch (JacksonException | IllegalArgumentException | NullPointerException invalid) {
            throw new InvalidEvent("invalid_envelope");
        }
        if (!Arrays.equals(event.aggregateId().getBytes(StandardCharsets.UTF_8), record.key())) {
            throw new InvalidEvent("invalid_key");
        }
        return event;
    }

    public long uncommittedCount(Duration timeout) {
        var assigned = consumer.assignment();
        if (assigned.isEmpty()) return -1;
        var end = consumer.endOffsets(assigned, timeout);
        var committed = consumer.committed(assigned, timeout);
        var uninitialized = assigned.stream().filter(partition -> committed.get(partition) == null)
                .collect(Collectors.toSet());
        var beginning = uninitialized.isEmpty() ? Map.<TopicPartition, Long>of()
                : consumer.beginningOffsets(uninitialized, timeout);
        long count = 0;
        for (var partition : assigned) {
            var offset = committed.get(partition);
            long position = offset == null ? beginning.get(partition) : offset.offset();
            count += Math.max(0, end.get(partition) - position);
        }
        return count;
    }

    public void wakeup() {
        consumer.wakeup();
    }

    @Override
    public void close() {
        consumer.close(CloseOptions.timeout(Duration.ofSeconds(2)));
    }

    @FunctionalInterface
    public interface Handler {
        void accept(EventEnvelope event) throws SQLException;
    }

    @FunctionalInterface
    public interface RecordHandler {
        void accept(String topic, EventEnvelope event) throws SQLException;
    }

    @FunctionalInterface
    public interface RejectionHandler {
        void accept(RejectedRecord record, InvalidEvent failure) throws SQLException;
    }

    public record RejectedRecord(String topic, int partition, long offset, byte[] key, byte[] value) {}

    public static final class InvalidEvent extends IllegalArgumentException {
        public InvalidEvent(String reason) {
            super(reason);
        }
    }
}
