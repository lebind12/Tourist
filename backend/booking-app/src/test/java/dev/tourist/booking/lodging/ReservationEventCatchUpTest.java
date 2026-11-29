package dev.tourist.booking.lodging;

import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.shared.api.events.EventEnvelope;
import dev.tourist.shared.api.events.EventJson;
import dev.tourist.shared.api.events.ReservationEventChannel;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.serialization.StringSerializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.SmartLifecycle;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.kafka.KafkaContainer;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "tourist.lodging.hold-sweep-ms=3600000")
@ActiveProfiles("reservation-events")
class ReservationEventCatchUpTest extends PostgresIntegrationTest {
    private static final KafkaContainer KAFKA = new KafkaContainer("apache/kafka:4.1.2");

    @DynamicPropertySource
    static void broker(DynamicPropertyRegistry properties) throws Exception {
        KAFKA.start();
        try (var admin = Admin.create(Map.of("bootstrap.servers", KAFKA.getBootstrapServers()))) {
            admin.createTopics(List.of(new NewTopic(ReservationEventChannel.LODGING_TOPIC, 3, (short) 1),
                            new NewTopic(ReservationEventChannel.TRANSPORT_TOPIC, 3, (short) 1)))
                    .all().get(20, TimeUnit.SECONDS);
        }
        properties.add("TOURIST_KAFKA_BOOTSTRAP_SERVERS", KAFKA::getBootstrapServers);
    }

    @AfterAll
    static void closeBroker() { KAFKA.stop(); }

    @Autowired @Qualifier("reservationEventListener") SmartLifecycle consumer;
    @Autowired @Qualifier("reservationRelayLifecycle") SmartLifecycle relay;
    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @Autowired Clock clock;
    @Autowired MeterRegistry meters;

    @AfterEach
    void stopWorkers() {
        consumer.stop();
        relay.stop();
    }

    @Test
    void invalidRecordsDoNotBlockTheNextEventInTheSamePartition() throws Exception {
        consumer.start();
        String reservation = "R-" + UUID.randomUUID();
        var payload = json.createObjectNode().put("title", "격리 시험 숙소")
                .put("startsAt", "2027-01-29T06:00:00Z").put("endsAt", "2027-01-31T02:00:00Z")
                .put("amount", 120000).put("status", "CONFIRMED");
        UUID account = UUID.randomUUID();
        var invalid = new EventEnvelope(UUID.randomUUID(), "lodging.reservation.confirmed",
                reservation, account, clock.instant(), 2, payload);
        var valid = new EventEnvelope(invalid.eventId(), invalid.type(), reservation, account,
                clock.instant(), 1, payload);
        var badDisplay = payload.deepCopy();
        badDisplay.putObject("display").put("detail", "객실\u0000");
        var rejectedByDatabase = new EventEnvelope(valid.eventId(), valid.type(), reservation, account,
                clock.instant(), 1, badDisplay);
        var raw = List.of("{bad json", EventJson.write(invalid), EventJson.write(rejectedByDatabase), EventJson.write(valid));
        long mismatchedOffset;
        var offsets = new ArrayList<Long>();
        try (var producer = new KafkaProducer<>(Map.of("bootstrap.servers", KAFKA.getBootstrapServers()),
                new StringSerializer(), new StringSerializer())) {
            mismatchedOffset = producer.send(new ProducerRecord<>(ReservationEventChannel.TRANSPORT_TOPIC, 0,
                    reservation, EventJson.write(valid))).get(10, TimeUnit.SECONDS).offset();
            for (String value : raw) {
                offsets.add(producer.send(new ProducerRecord<>(ReservationEventChannel.LODGING_TOPIC, 0, reservation, value))
                        .get(10, TimeUnit.SECONDS).offset());
            }
        }
        await().atMost(Duration.ofSeconds(15)).untilAsserted(() -> assertThat(jdbc.sql("""
                SELECT status FROM member.reservation_view WHERE reservation_id = :id
                """).param("id", reservation).query(String.class).optional()).contains("CONFIRMED"));
        var dead = jdbc.sql("""
                SELECT convert_from(event_key, 'UTF8') AS key, convert_from(event_value, 'UTF8') AS value, reason
                FROM member.dead_reservation_event WHERE topic = :topic
                  AND partition_id = 0 AND record_offset IN (:offsets) ORDER BY record_offset
                """).param("topic", ReservationEventChannel.LODGING_TOPIC).param("offsets", offsets)
                .query().listOfRows();
        assertThat(dead).containsExactly(
                Map.of("key", reservation, "value", raw.get(0), "reason", "invalid_envelope"),
                Map.of("key", reservation, "value", raw.get(1), "reason", "unsupported_version"),
                Map.of("key", reservation, "value", raw.get(2), "reason", "invalid_storage_value"));
        await().atMost(Duration.ofSeconds(15)).untilAsserted(() -> {
            assertThat(jdbc.sql("""
                    SELECT reason FROM member.dead_reservation_event WHERE topic=:topic AND partition_id=0 AND record_offset=:offset
                    """).param("topic", ReservationEventChannel.TRANSPORT_TOPIC).param("offset", mismatchedOffset)
                    .query(String.class).optional()).contains("topic_type_mismatch");
            assertThat(meters.get("tourist.member.reservation.events.quarantined").counter().count()).isEqualTo(4);
        });
        assertThat(jdbc.sql("SELECT count(*) FROM member.notification WHERE reservation_id = :id")
                .param("id", reservation).query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void notificationFeedCapsItemsAndCountsOlderUnreadNotifications() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        var signup = mvc.perform(post("/member/auth/trial")).andExpect(status().isCreated()).andReturn().getResponse();
        var session = json.readTree(signup.getContentAsByteArray());
        String auth = "Bearer " + session.path("accessToken").asString();
        var account = UUID.fromString(session.path("member").path("id").asString());
        jdbc.sql("""
                WITH receipts AS (
                    INSERT INTO member.processed_event (event_id)
                    SELECT gen_random_uuid() FROM generate_series(1, 51) RETURNING event_id
                )
                INSERT INTO member.notification (id, account_id, kind, title, body, reservation_id, created_at)
                SELECT event_id, :account, 'EXPIRED', '만료', '본문', 'R-1',
                       now() + row_number() OVER (ORDER BY event_id) * interval '1 second' FROM receipts
                """).param("account", account).update();

        var feed = ReservationHoldTest.cartResponse(mvc, get("/cart/notifications").header("Authorization", auth), 200);
        var data = json.readTree(feed.getContentAsByteArray());
        assertThat(data.path("items").size()).isEqualTo(50);
        assertThat(data.path("unreadCount").asInt()).isEqualTo(51);
        assertThat(data.path("items").get(0).path("createdAt").asString())
                .isGreaterThan(data.path("items").get(49).path("createdAt").asString());
        ReservationHoldTest.cartResponse(mvc, put("/cart/notifications/read").header("Authorization", auth), 204);
        var read = ReservationHoldTest.cartResponse(mvc, get("/cart/notifications").header("Authorization", auth), 200);
        assertThat(json.readTree(read.getContentAsByteArray()).path("unreadCount").asInt()).isZero();
    }

    @Test
    void restartedMemberConsumerCatchesUpTenRealReservationTransitions() throws Exception {
        consumer.stop();
        relay.start();
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        var signup = mvc.perform(post("/member/auth/trial")).andExpect(status().isCreated()).andReturn().getResponse();
        var session = json.readTree(signup.getContentAsByteArray());
        String auth = "Bearer " + session.path("accessToken").asString();
        var account = UUID.fromString(session.path("member").path("id").asString());
        long property = jdbc.sql("""
                INSERT INTO lodging.lodging(source,source_id,name,type,lat,lng)
                VALUES ('test',:source,'따라잡기 숙소','호텔',37.501,127.053) RETURNING id
                """).param("source", UUID.randomUUID().toString()).query(Long.class).single();
        long room = jdbc.sql("""
                INSERT INTO lodging.room_type(lodging_id,code,name,capacity,base_rate)
                VALUES (:property,'twin','트윈',2,110000) RETURNING id
                """).param("property", property).query(Long.class).single();

        var ids = new ArrayList<String>();
        LocalDate start = LocalDate.now(clock).plusDays(7);
        for (int index = 0; index < 10; index++) {
            var day = start.plusDays(index);
            jdbc.sql("INSERT INTO lodging.room_rate VALUES (:room,:day,110000)").param("room", room).param("day", day).update();
            jdbc.sql("INSERT INTO lodging.room_inventory VALUES (:room,:day,1,0,0)").param("room", room).param("day", day).update();
            String selection = json.writeValueAsString(Map.of("lodgingId", Long.toString(property),
                    "roomId", Long.toString(room), "checkIn", day, "checkOut", day.plusDays(1), "guests", 2));
            var held = mvc.perform(post("/lodging/reservations").header("Authorization", auth)
                    .contentType("application/json").content(selection))
                    .andExpect(status().isCreated()).andReturn().getResponse();
            String id = json.readTree(held.getContentAsByteArray()).path("id").asString();
            ids.add(id);
            jdbc.sql("UPDATE lodging.reservation SET hold_expires_at = :time WHERE id = :id")
                    .param("time", clock.instant().minusSeconds(60).atOffset(ZoneOffset.UTC)).param("id", id).update();
            var expired = mvc.perform(get("/lodging/reservations/" + id).header("Authorization", auth))
                    .andExpect(status().isOk()).andReturn().getResponse();
            assertThat(json.readTree(expired.getContentAsByteArray()).path("status").asString()).isEqualTo("EXPIRED");
        }

        await().atMost(Duration.ofSeconds(35)).untilAsserted(() ->
                assertThat(jdbc.sql("SELECT count(*) FROM lodging.outbox WHERE aggregate_id IN (:ids) AND sent_at IS NOT NULL")
                        .param("ids", ids).query(Long.class).single()).isEqualTo(20L));
        assertThat(jdbc.sql("SELECT count(*) FROM member.reservation_view WHERE account_id = :account")
                .param("account", account).query(Long.class).single()).isZero();

        consumer.start();
        await().atMost(Duration.ofSeconds(45)).untilAsserted(() -> {
            assertThat(jdbc.sql("""
                    SELECT reservation_id FROM member.reservation_view
                    WHERE account_id = :account AND status = 'EXPIRED'
                    """).param("account", account).query(String.class).list()).containsExactlyInAnyOrderElementsOf(ids);
            assertThat(jdbc.sql("SELECT reservation_id FROM member.notification WHERE account_id = :account AND kind = 'EXPIRED'")
                    .param("account", account).query(String.class).list()).containsExactlyInAnyOrderElementsOf(ids);
            assertThat(meters.get("tourist.member.reservation.events.pending").gauge().value()).isZero();
            assertThat(meters.get("tourist.member.reservation.events.age").timeGauge()
                    .value(TimeUnit.MILLISECONDS)).isGreaterThanOrEqualTo(0);
        });
        var feed = ReservationHoldTest.cartResponse(mvc, get("/cart/notifications").header("Authorization", auth), 200);
        assertThat(json.readTree(feed.getContentAsByteArray()).path("unreadCount").asInt()).isEqualTo(10);
    }
}
