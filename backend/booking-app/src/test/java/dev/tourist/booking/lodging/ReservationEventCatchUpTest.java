package dev.tourist.booking.lodging;

import dev.tourist.booking.PostgresIntegrationTest;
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
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "tourist.lodging.hold-sweep-ms=3600000")
@ActiveProfiles("reservation-events")
class ReservationEventCatchUpTest extends PostgresIntegrationTest {
    private static final KafkaContainer KAFKA = new KafkaContainer("apache/kafka:4.1.2");

    @DynamicPropertySource
    static void broker(DynamicPropertyRegistry properties) throws Exception {
        KAFKA.start();
        try (var admin = Admin.create(Map.of("bootstrap.servers", KAFKA.getBootstrapServers()))) {
            admin.createTopics(List.of(new NewTopic(ReservationEventChannel.LODGING_TOPIC, 3, (short) 1)))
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
    void restartedMemberConsumerCatchesUpTenRealReservationTransitions() throws Exception {
        consumer.stop();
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
