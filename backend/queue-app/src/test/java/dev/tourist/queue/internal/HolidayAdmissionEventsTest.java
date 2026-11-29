package dev.tourist.queue.internal;

import com.nimbusds.jwt.SignedJWT;
import dev.tourist.shared.api.events.EventEnvelope;
import dev.tourist.shared.api.events.EventTrace;
import dev.tourist.shared.api.events.KafkaEventPublisher;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.NewTopic;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.kafka.KafkaContainer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@ActiveProfiles("reservation-events")
class HolidayAdmissionEventsTest extends QueueRedisTest {
    private static final String EVENT = "paid-queue";
    private static final String TOPIC = "tourist.holiday.admission.v1";
    private static final String GROUP = "tourist-queue-holiday-admission-v1";
    private static final Duration REDIS_TIMEOUT = Duration.ofSeconds(3);
    private static final KafkaContainer KAFKA = new KafkaContainer("apache/kafka:4.1.2");

    @DynamicPropertySource
    static void kafka(DynamicPropertyRegistry registry) throws Exception {
        KAFKA.start();
        try (var admin = kafkaAdmin()) {
            admin.createTopics(List.of(new NewTopic(TOPIC, 1, (short) 1))).all().get(15, TimeUnit.SECONDS);
        }
        registry.add("TOURIST_KAFKA_BOOTSTRAP_SERVERS", KAFKA::getBootstrapServers);
    }

    @Autowired ReactiveStringRedisTemplate redis;
    @Autowired QueueStore store;
    @Autowired QueueService queue;
    @Autowired QueueEventCatalog catalog;
    @Autowired Clock clock;

    @Test
    void confirmationReleasesCapacityAndReplaysCannotEndAReusedSequence() throws Exception {
        var event = catalog.event(EVENT);
        var first = queue.join(EVENT, false).block(REDIS_TIMEOUT);
        assertEquals(1L, store.advance(event, "pay", clock.instant()).block(REDIS_TIMEOUT));
        var admission = queue.admit(EVENT, first.id()).block(REDIS_TIMEOUT);
        var next = queue.join(EVENT, false).block(REDIS_TIMEOUT);
        assertEquals(1, store.monitor(event, clock.instant()).block(REDIS_TIMEOUT).active());

        var payload = JSON.createObjectNode().put("eventId", EVENT).put("sequence", first.sequence())
                .put("admissionId", SignedJWT.parse(admission.token()).getJWTClaimsSet().getJWTID());
        var end = new EventEnvelope(UUID.randomUUID(), "holiday.admission.ended", "T-test",
                UUID.randomUUID(), clock.instant(), 1, payload);
        try (var publisher = new KafkaEventPublisher(KAFKA.getBootstrapServers(), TOPIC, Duration.ofSeconds(5));
             var admin = kafkaAdmin()) {
            publisher.publish(end, EventTrace.current());
            awaitOffset(admin, 1);
            assertEquals(0, store.monitor(event, clock.instant()).block(REDIS_TIMEOUT).active());
            assertEquals(0, store.monitor(event, clock.instant()).block(REDIS_TIMEOUT).expired());
            assertThrows(QueueFailure.Rejection.class, () -> queue.admit(EVENT, first.id()).block(REDIS_TIMEOUT));

            redis.delete(QueueStore.key(EVENT, "tick")).block(REDIS_TIMEOUT);
            assertEquals(1L, store.advance(event, "pay", clock.instant()).block(REDIS_TIMEOUT));
            queue.admit(EVENT, next.id()).block(REDIS_TIMEOUT);
            assertEquals(1, store.monitor(event, clock.instant()).block(REDIS_TIMEOUT).active());

            redis.delete(redis.keys(QueueStore.key(EVENT, "*"))).block(REDIS_TIMEOUT);
            var replacement = queue.join(EVENT, false).block(REDIS_TIMEOUT);
            assertEquals(first.sequence(), replacement.sequence());
            assertEquals(1L, store.advance(event, "pay", clock.instant()).block(REDIS_TIMEOUT));
            var replacementPass = queue.admit(EVENT, replacement.id()).block(REDIS_TIMEOUT);
            publisher.publish(end, EventTrace.current());
            awaitOffset(admin, 2);
            assertEquals(1, store.monitor(event, clock.instant()).block(REDIS_TIMEOUT).active());
            assertEquals(replacementPass, queue.admit(EVENT, replacement.id()).block(REDIS_TIMEOUT));
        }
    }

    private static Admin kafkaAdmin() {
        return Admin.create(Map.of("bootstrap.servers", KAFKA.getBootstrapServers()));
    }

    private static void awaitOffset(Admin admin, long offset) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(12).toNanos();
        boolean committed = false;
        while (!committed && System.nanoTime() < deadline) {
            var positions = admin.listConsumerGroupOffsets(GROUP).partitionsToOffsetAndMetadata().get(4, TimeUnit.SECONDS);
            committed = positions.values().stream().anyMatch(position -> position.offset() >= offset);
            if (!committed) Thread.sleep(100);
        }
        assertTrue(committed, "Queue consumer should commit Kafka offset " + offset);
    }
}
