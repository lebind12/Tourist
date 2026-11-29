package dev.tourist.shared.api.events;

import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanContext;
import io.opentelemetry.api.trace.TraceFlags;
import io.opentelemetry.api.trace.TraceState;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;

import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.kafka.KafkaContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.*;

class OutboxIntegrationTest {
    private static final Instant NOW = Instant.parse("2026-01-01T00:00:00Z");
    private static final UUID ACCOUNT = UUID.randomUUID();
    private static final String TRACE_ID = "1234567890abcdef1234567890abcdef";
    private static final String SPAN_ID = "1234567890abcdef";
    private static final String AGGREGATE = "R-001";
    private static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer(
            DockerImageName.parse("pgvector/pgvector:0.8.7-pg17").asCompatibleSubstituteFor("postgres"));
    private static final KafkaContainer KAFKA = new KafkaContainer("apache/kafka:4.1.2");
    private static final PGSimpleDataSource DATA_SOURCE = new PGSimpleDataSource();
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final JdbcOutbox OUTBOX = new JdbcOutbox("test_events");

    private final MutableClock clock = new MutableClock();
    private String topic;
    private KafkaEventPublisher publisher;

    @BeforeAll
    static void startContainers() throws Exception {
        POSTGRES.start();
        try {
            KAFKA.start();
            DATA_SOURCE.setURL(POSTGRES.getJdbcUrl());
            DATA_SOURCE.setUser(POSTGRES.getUsername());
            DATA_SOURCE.setPassword(POSTGRES.getPassword());
            try (var connection = DATA_SOURCE.getConnection();
                 var sql = connection.createStatement();
                 var ddl = OutboxIntegrationTest.class.getResourceAsStream("/dev/tourist/shared/events/outbox.sql")) {
                sql.execute("CREATE SCHEMA test_events");
                sql.execute(new String(ddl.readAllBytes(), StandardCharsets.UTF_8)
                        .replace("${schema}", "test_events"));
                sql.execute("CREATE TABLE test_events.state (id text PRIMARY KEY)");
                sql.execute("CREATE TABLE test_events.processed_event (event_id uuid PRIMARY KEY)");
            }
        } catch (Exception | Error failure) {
            stopContainers();
            throw failure;
        }
    }

    @AfterAll
    static void stopContainers() {
        try {
            KAFKA.stop();
        } finally {
            POSTGRES.stop();
        }
    }

    @BeforeEach
    void prepare() throws Exception {
        try (var connection = DATA_SOURCE.getConnection(); var sql = connection.createStatement()) {
            sql.execute("TRUNCATE test_events.outbox, test_events.state, test_events.processed_event");
        }
        topic = "reservation-events-" + UUID.randomUUID();
        try (var admin = Admin.create(Map.of("bootstrap.servers", KAFKA.getBootstrapServers()))) {
            admin.createTopics(List.of(new NewTopic(topic, 3, (short) 1))).all().get(20, TimeUnit.SECONDS);
        }
        publisher = new KafkaEventPublisher(KAFKA.getBootstrapServers(), topic, Duration.ofSeconds(3));
    }

    @AfterEach
    void closePublisher() {
        if (publisher != null) publisher.close();
    }

    @Test
    void stateAndOutboxRollbackTogether() throws Exception {
        try (var connection = DATA_SOURCE.getConnection()) {
            assertThrows(IllegalStateException.class, () -> OUTBOX.append(connection, event("held"), EventTrace.NONE));
            connection.setAutoCommit(false);
            insertState(connection, AGGREGATE);
            OUTBOX.append(connection, event("held"), EventTrace.NONE);
            connection.rollback();
        }
        assertEquals(0, count("state"));
        assertEquals(0, count("outbox"));
        assertEquals(OutboxRelay.Result.EMPTY, relay(publisher).relayOne());
    }

    @Test
    void concurrentRelaysSkipLockedHeadsAndRetainReservationOrder() throws Exception {
        var held = event("held");
        var confirmed = event("confirmed");
        var context = SpanContext.create(TRACE_ID, SPAN_ID, TraceFlags.getSampled(),
                TraceState.builder().put("tourist", "example").build());
        try (var scope = Span.wrap(context).makeCurrent()) {
            append(held, EventTrace.current());
        }
        append(confirmed, EventTrace.NONE);
        CountDownLatch sending = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        var firstRelay = relay((event, trace) -> {
            sending.countDown();
            if (!release.await(10, TimeUnit.SECONDS)) throw new AssertionError("First relay was not released");
            publisher.publish(event, trace);
        });
        var secondRelay = relay(publisher);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(firstRelay::relayOne);
            try {
                assertTrue(sending.await(5, TimeUnit.SECONDS));
                assertEquals(OutboxRelay.Result.EMPTY, executor.submit(secondRelay::relayOne).get(3, TimeUnit.SECONDS));
            } finally {
                release.countDown();
            }
            assertEquals(OutboxRelay.Result.PUBLISHED, first.get(10, TimeUnit.SECONDS));
        }
        assertEquals(OutboxRelay.Result.PUBLISHED, secondRelay.relayOne());
        assertEquals(OutboxRelay.Result.EMPTY, secondRelay.relayOne());
        var records = readUntil(recordsRead -> recordsRead.size() >= 2);
        assertEquals(2, records.size());
        assertEquals(List.of(held, confirmed), records.stream().map(r -> EventJson.read(r.value())).toList());
        assertEquals(AGGREGATE, records.getFirst().key());
        assertEquals(records.getFirst().partition(), records.getLast().partition());
        assertEquals("00-" + TRACE_ID + "-" + SPAN_ID + "-01", new String(records.getFirst().headers().lastHeader("traceparent").value(),
                StandardCharsets.UTF_8));
        assertEquals("tourist=example", new String(records.getFirst().headers().lastHeader("tracestate").value(),
                StandardCharsets.UTF_8));
    }

    @Test
    void brokerOutageRetriesWithBackoffAndBlocksLaterEventsForTheSameReservation() throws Exception {
        publisher.publish(event("warmup"), EventTrace.NONE);
        var held = event("held");
        var confirmed = event("confirmed");
        append(held, EventTrace.NONE);
        append(confirmed, EventTrace.NONE);
        var relay = relay(publisher);
        var docker = DockerClientFactory.instance().client();
        docker.pauseContainerCmd(KAFKA.getContainerId()).exec();
        try {
            assertEquals(OutboxRelay.Result.RETRY_SCHEDULED, relay.relayOne());
            assertEquals(OutboxRelay.Result.EMPTY, relay.relayOne());
            clock.advance(Duration.ofSeconds(1));
            assertEquals(OutboxRelay.Result.RETRY_SCHEDULED, relay.relayOne());
            clock.advance(Duration.ofSeconds(1));
            assertEquals(OutboxRelay.Result.EMPTY, relay.relayOne());
        } finally {
            docker.unpauseContainerCmd(KAFKA.getContainerId()).exec();
        }
        clock.advance(Duration.ofSeconds(1));
        try (var restarted = new KafkaEventPublisher(KAFKA.getBootstrapServers(), topic, Duration.ofSeconds(10))) {
            assertEquals(OutboxRelay.Result.PUBLISHED, relay(restarted).relayOne());
            assertEquals(OutboxRelay.Result.PUBLISHED, relay(restarted).relayOne());
        }
        var observed = readUntil(records -> records.stream()
                .anyMatch(record -> EventJson.read(record.value()).equals(confirmed)))
                .stream().map(record -> EventJson.read(record.value())).distinct().toList();
        assertEquals(held, observed.get(1));
        assertEquals(confirmed, observed.getLast());
    }

    @Test
    void aPublishFailureEndsTheCurrentBatchEvenWithOtherReservationsWaiting() throws Exception {
        var first = event("held");
        var second = new EventEnvelope(UUID.randomUUID(), first.type(), "R-002",
                ACCOUNT, NOW, 1, first.payload());
        append(first, EventTrace.NONE);
        append(second, EventTrace.NONE);
        var attempts = new ConcurrentLinkedQueue<String>();
        var attempted = new CountDownLatch(1);
        try (var executor = Executors.newSingleThreadScheduledExecutor()) {
            var periodic = relay((event, trace) -> {
                attempts.add(event.aggregateId());
                attempted.countDown();
                throw new OutboxRelay.PublishFailed(new IllegalStateException("Broker unavailable"));
            }).schedule(executor, Duration.ofSeconds(1), 25, failure -> fail(failure));
            try {
                assertTrue(attempted.await(5, TimeUnit.SECONDS));
                executor.submit(() -> {}).get(5, TimeUnit.SECONDS);
                assertEquals(List.of(AGGREGATE), List.copyOf(attempts));
            } finally {
                periodic.cancel(true);
            }
        }
    }

    @Test
    void scheduledRelayDeliversARecordCommittedAfterItsFirstPoll() throws Exception {
        var failures = new ConcurrentLinkedQueue<Exception>();
        try (var executor = Executors.newSingleThreadScheduledExecutor()) {
            var periodic = relay(publisher).schedule(executor, Duration.ofMillis(100), 2, failures::add);
            try {
                executor.submit(() -> {}).get(5, TimeUnit.SECONDS);
                var held = event("held");
                append(held, EventTrace.NONE);
                var records = readUntil(observed -> !observed.isEmpty());
                assertEquals(held, EventJson.read(records.getFirst().value()));
                assertTrue(failures.isEmpty(), failures::toString);
            } finally {
                periodic.cancel(true);
            }
        }
    }

    @Test
    void processingFailureRollsBackBothReceiptAndEffectThenDuplicateIsIgnored() throws Exception {
        var held = event("held");
        var failed = new JdbcEventConsumer(DATA_SOURCE, "test_events", (connection, event) -> {
            insertState(connection, event.aggregateId());
            throw new SQLException("projection failed");
        });
        assertThrows(SQLException.class, () -> failed.consume(held));
        assertEquals(0, count("processed_event"));
        assertEquals(0, count("state"));
        var consumer = new JdbcEventConsumer(DATA_SOURCE, "test_events",
                (connection, event) -> insertState(connection, event.aggregateId()));
        assertTrue(consumer.consume(held));
        assertFalse(consumer.consume(held));
        assertEquals(1, count("processed_event"));
        assertEquals(1, count("state"));
    }

    @Test
    void kafkaHandlerRestoresThePublishedTrace() throws Exception {
        var held = event("held");
        publisher.publish(held, new EventTrace("00-" + TRACE_ID + "-" + SPAN_ID + "-01", "tourist=example"));
        try (var subscriber = new KafkaEventSubscriber(KAFKA.getBootstrapServers(), topic, "trace-" + UUID.randomUUID())) {
            awaitOne(subscriber, event -> {
                assertEquals(held, event);
                assertEquals(TRACE_ID, Span.current().getSpanContext().getTraceId());
                assertEquals("example", Span.current().getSpanContext().getTraceState().get("tourist"));
            });
        }
        assertFalse(Span.current().getSpanContext().isValid());
    }

    @Test
    void kafkaOffsetWaitsForTheDatabaseCommitAndRedeliveryIsDeduplicated() throws Exception {
        String group = "member-test-" + UUID.randomUUID();
        var held = event("held");
        var confirmed = event("confirmed");
        publisher.publish(held, EventTrace.NONE);
        publisher.publish(held, EventTrace.NONE);
        publisher.publish(confirmed, EventTrace.NONE);

        try (var subscriber = new KafkaEventSubscriber(KAFKA.getBootstrapServers(), topic, group)) {
            assertThrows(SQLException.class, () -> awaitOne(subscriber, event -> {
                assertEquals(held, event);
                throw new SQLException("database offline");
            }));
        }
        assertEquals(0, count("processed_event"));

        var projection = new JdbcEventConsumer(DATA_SOURCE, "test_events",
                (connection, event) -> insertState(connection, event.eventId().toString()));
        var observed = new ArrayList<EventEnvelope>();
        try (var restarted = new KafkaEventSubscriber(KAFKA.getBootstrapServers(), topic, group)) {
            for (int index = 0; index < 3; index++) {
                awaitOne(restarted, event -> {
                    projection.consume(event);
                    observed.add(event);
                });
            }
        }
        assertEquals(List.of(held, held, confirmed), observed);
        assertEquals(2, count("processed_event"));
        assertEquals(2, count("state"));
        try (var admin = Admin.create(Map.of("bootstrap.servers", KAFKA.getBootstrapServers()))) {
            var offsets = admin.listConsumerGroupOffsets(group).partitionsToOffsetAndMetadata(group)
                    .get(10, TimeUnit.SECONDS);
            assertEquals(List.of(3L), offsets.values().stream().map(offset -> offset.offset()).toList());
        }
    }

    private static void awaitOne(KafkaEventSubscriber subscriber, KafkaEventSubscriber.Handler handler) throws SQLException {
        long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
        while (System.nanoTime() < deadline) {
            if (subscriber.receiveOne(Duration.ofMillis(250), handler)) return;
        }
        fail("Kafka event was not delivered before the deadline");
    }

    private OutboxRelay relay(OutboxRelay.Publisher send) {
        return new OutboxRelay(DATA_SOURCE, "test_events", send, clock, Duration.ofSeconds(1), Duration.ofMinutes(1));
    }

    private void append(EventEnvelope event, EventTrace trace) throws Exception {
        try (var connection = DATA_SOURCE.getConnection()) {
            connection.setAutoCommit(false);
            OUTBOX.append(connection, event, trace);
            connection.commit();
        }
    }

    private List<ConsumerRecord<String, String>> readUntil(Predicate<List<ConsumerRecord<String, String>>> complete) {
        var settings = Map.<String, Object>of("bootstrap.servers", KAFKA.getBootstrapServers(),
                "group.id", UUID.randomUUID().toString(), "auto.offset.reset", "earliest", "enable.auto.commit", false);
        try (var consumer = new KafkaConsumer<>(settings, new StringDeserializer(), new StringDeserializer())) {
            consumer.subscribe(Collections.singleton(topic));
            long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
            var records = new ArrayList<ConsumerRecord<String, String>>();
            while (!complete.test(records) && System.nanoTime() < deadline) {
                consumer.poll(Duration.ofMillis(250)).forEach(records::add);
            }
            assertTrue(complete.test(records), "Requested Kafka delivery was not observed before the deadline");
            return records;
        }
    }

    private static EventEnvelope event(String suffix) {
        return new EventEnvelope(UUID.randomUUID(), "lodging.reservation." + suffix, AGGREGATE,
                ACCOUNT, NOW, 1, JSON.createObjectNode().put("title", "해운대 숙소"));
    }

    private static void insertState(Connection connection, String id) throws SQLException {
        try (var sql = connection.prepareStatement("INSERT INTO test_events.state VALUES (?)")) {
            sql.setString(1, id);
            sql.executeUpdate();
        }
    }

    private static long count(String table) throws SQLException {
        try (var connection = DATA_SOURCE.getConnection();
             var sql = connection.createStatement();
             var rows = sql.executeQuery("SELECT count(*) FROM test_events." + table)) {
            rows.next();
            return rows.getLong(1);
        }
    }

    private static final class MutableClock extends Clock {
        private Instant now = NOW;

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(now, zone); }
        @Override public Instant instant() { return now; }

        void advance(Duration duration) {
            now = now.plus(duration);
        }
    }
}
