package dev.tourist.shared.api.events;

import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.apache.kafka.clients.consumer.CloseOptions;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringDeserializer;

public final class KafkaEventSubscriber implements AutoCloseable {
    private final KafkaConsumer<String, String> consumer;

    public KafkaEventSubscriber(String bootstrapServers, String topic, String group) {
        consumer = new KafkaConsumer<>(Map.of(
                ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers,
                ConsumerConfig.GROUP_ID_CONFIG, group,
                ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG, false,
                ConsumerConfig.ALLOW_AUTO_CREATE_TOPICS_CONFIG, false,
                ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest",
                ConsumerConfig.MAX_POLL_RECORDS_CONFIG, 1,
                ConsumerConfig.DEFAULT_API_TIMEOUT_MS_CONFIG, 5000,
                ConsumerConfig.REQUEST_TIMEOUT_MS_CONFIG, 3000),
                new StringDeserializer(), new StringDeserializer());
        consumer.subscribe(List.of(topic));
    }

    /** The handler returns after its transaction commits. Polling and closing use the same thread. */
    public boolean receiveOne(Duration timeout, Handler handler) throws SQLException {
        var records = consumer.poll(timeout);
        if (records.isEmpty()) return false;

        var record = records.iterator().next();
        var partition = new TopicPartition(record.topic(), record.partition());
        try {
            var event = EventJson.read(record.value());
            if (!event.aggregateId().equals(record.key())) {
                throw new IllegalArgumentException("Kafka key does not match the aggregate ID");
            }
            handler.accept(event);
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
}
