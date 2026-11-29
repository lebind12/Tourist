package dev.tourist.booking.transport;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.shared.api.events.EventEnvelope;
import dev.tourist.shared.api.events.EventJson;
import dev.tourist.shared.api.events.ReservationEventChannel;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.serialization.StringSerializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.SmartLifecycle;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.kafka.KafkaContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.*;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.options;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

@SpringBootTest(properties = {"tourist.transport.expiry-sweep-ms=3600000", "tourist.transport.payment-sweep-ms=3600000",
        "spring.datasource.hikari.minimum-idle=0"})
@ActiveProfiles("reservation-events")
class TransportBookingTest extends PostgresIntegrationTest {
    private static final WireMockServer TOSS = new WireMockServer(options().dynamicPort());
    private static final OpenApiInteractionValidator TRANSPORT = contract("transport-booking.yaml");
    private static final OpenApiInteractionValidator LOOKUP = contract("transport.yaml");
    private static final OpenApiInteractionValidator HOLIDAY = contract("holiday.yaml");
    private static final OpenApiInteractionValidator CART = contract("cart.yaml");
    private static final KafkaContainer KAFKA = new KafkaContainer("apache/kafka:4.1.2");
    private static final ECKey ADMISSION_KEYS = admissionKeys();
    static { TOSS.start(); }

    private static ECKey admissionKeys() {
        try {
            return new ECKeyGenerator(Curve.P_256).keyID("holiday-test").generate();
        } catch (com.nimbusds.jose.JOSEException failure) {
            throw new IllegalStateException(failure);
        }
    }

    @Autowired @Qualifier("reservationEventListener") SmartLifecycle consumer;

    @DynamicPropertySource
    static void eventBroker(DynamicPropertyRegistry registry) throws Exception {
        KAFKA.start();
        try (var admin = Admin.create(Map.of("bootstrap.servers", KAFKA.getBootstrapServers()))) {
            admin.createTopics(List.of(new NewTopic(ReservationEventChannel.LODGING_TOPIC, 3, (short) 1),
                    new NewTopic(ReservationEventChannel.TRANSPORT_TOPIC, 3, (short) 1),
                    new NewTopic(ReservationEventChannel.HOLIDAY_ADMISSION_TOPIC, 3, (short) 1))).all().get(20, TimeUnit.SECONDS);
        }
        registry.add("TOURIST_KAFKA_BOOTSTRAP_SERVERS", KAFKA::getBootstrapServers);
    }

    @DynamicPropertySource
    static void provider(DynamicPropertyRegistry registry) {
        registry.add("tourist.lodging.toss.base-url", TOSS::baseUrl);
        registry.add("tourist.holiday.admission-jwks-url", () -> TOSS.baseUrl() + "/holiday/.well-known/jwks.json");
        registry.add("tourist.lodging.toss.secret-key", () -> "transport-test-provider");
    }

    @AfterAll
    static void stopProvider() {
        TOSS.stop();
        KAFKA.stop();
    }

    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @Autowired Clock clock;
    MockMvc mvc;
    long trip;
    long schedule;
    String holidayEvent;
    LocalDate day;

    @BeforeEach
    void seed() {
        TOSS.resetAll();
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/holiday/.well-known/jwks.json"))
                .willReturn(okJson(new JWKSet(ADMISSION_KEYS.toPublicJWK()).toString())));
        holidayEvent = "transport-test-" + UUID.randomUUID();
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        day = LocalDate.now(clock.withZone(ZoneId.of("Asia/Seoul"))).plusDays(2);
        var stops = jdbc.sql("""
                INSERT INTO transport.station(kind,source,source_id,name,lat,lng)
                VALUES ('rail','transport-test',:from,'시험출발',37,127),('rail','transport-test',:to,'시험도착',36,128)
                RETURNING id
                """).param("from", UUID.randomUUID().toString()).param("to", UUID.randomUUID().toString())
                .query(Long.class).list();
        schedule = jdbc.sql("""
                INSERT INTO transport.timetable(kind,service_type,number,from_station_id,to_station_id,
                  depart_time,arrive_time,base_fare,operating_days)
                VALUES ('rail','KTX','00007',:from,:to,TIME '10:00',TIME '12:00',10000,ARRAY[1,2,3,4,5,6,7]::smallint[])
                RETURNING id
                """).param("from", stops.getFirst()).param("to", stops.getLast()).query(Long.class).single();
        jdbc.sql("""
                INSERT INTO transport.seat_layout VALUES ('TRANSPORT_BOOKING_TEST',
                    '{"cars":[{"number":1,"class":"standard","rows":[{"number":1,"aisle_after":"B",
                      "seats":[{"number":"1A","column":"A","window":true},{"number":"1B","column":"B","window":false}]}]}]}') ON CONFLICT DO NOTHING;
                INSERT INTO transport.car VALUES ('TRANSPORT_BOOKING_TEST',1,'standard') ON CONFLICT DO NOTHING
                """).update();
        trip = insertTrip();
    }

    private long insertTrip() {
        return insertTrip(day);
    }

    private long insertTrip(LocalDate serviceDate) {
        var id = jdbc.sql("""
                INSERT INTO transport.trip(timetable_id,service_date,layout_code)
                VALUES (:schedule,:day,'TRANSPORT_BOOKING_TEST') RETURNING id
                """).param("schedule", schedule).param("day", serviceDate).query(Long.class).single();
        jdbc.sql("""
                INSERT INTO transport.seat_inventory(trip_id,car_no,seat_no,class)
                VALUES (:trip,1,'1A','standard'),(:trip,1,'1B','standard')
                """).param("trip", id).update();
        return id;
    }

    @Test
    void startsCartSelectionThenHoldsExactlyTwoSeatsOrNone() throws Exception {
        String auth = token();
        String reservation = start(auth);
        String challenger = token();
        String competingReservation = start(challenger);
        assertThat(statuses()).containsExactly("available", "available");
        exchange(hold(auth, reservation, "1Z"), 409);
        assertThat(statuses()).containsExactly("available", "available");
        assertThat(jdbc.sql("SELECT count(*) FROM transport.outbox WHERE aggregate_id=:id")
                .param("id", reservation).query(Long.class).single()).isZero();
        var held = exchange(hold(auth, reservation, "1B"), 200);
        assertThat(held.path("status").asString()).isEqualTo("PAYMENT_PENDING");
        assertThat(statuses()).containsExactly("held", "held");
        var retry = exchange(hold(auth, reservation, "1B"), 200);
        assertThat(retry.path("holdExpiresAt")).isEqualTo(held.path("holdExpiresAt"));
        exchange(hold(challenger, competingReservation, "1B"), 409);
        exchange(hold(challenger, reservation, "1B"), 404);
    }

    @Test
    void concurrentHoldsHaveOnlyOneWinnerAndExpiryReleasesBothSeats() throws Exception {
        String owner = token();
        String other = token();
        String first = start(owner);
        String second = start(other);
        var begin = new CountDownLatch(1);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = workers.submit(() -> { begin.await(); return status(hold(owner, first, "1B")); });
            var b = workers.submit(() -> { begin.await(); return status(hold(other, second, "1B")); });
            begin.countDown();
            var aStatus = a.get();
            assertThat(List.of(aStatus, b.get())).containsExactlyInAnyOrder(200, 409);
            var id = aStatus == 200 ? first : second;
            var auth = aStatus == 200 ? owner : other;
            jdbc.sql("UPDATE transport.reservation SET hold_expires_at=:time WHERE id=:id")
                    .param("time", OffsetDateTime.ofInstant(clock.instant().minusSeconds(1), ZoneOffset.UTC))
                    .param("id", id).update();
            assertThat(exchange(get("/transport/reservations/{id}", id).header("Authorization", auth), 200)
                    .path("status").asString()).isEqualTo("EXPIRED");
            assertThat(statuses()).containsExactly("available", "available");
            await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> {
                assertThat(exchange(get("/cart/reservations").param("period", "PAST")
                        .header("Authorization", auth), 200).path("items").path(0).path("status").asString())
                        .isEqualTo("EXPIRED");
                assertThat(exchange(get("/cart/notifications").header("Authorization", auth), 200)
                        .path("items").path(0).path("title").asString()).isEqualTo("좌석 예약 시간이 지났어요");
            });
        }
    }

    @Test
    void confirmsOnlyOnceAndUsesTheTransportRefundRules() throws Exception {
        String auth = token();
        String id = start(auth);
        exchange(hold(auth, id, "1B"), 200);
        String path = "/transport/reservations/" + id + "/payment";
        var prepared = exchange(post(path).header("Authorization", auth), 200);
        String order = prepared.path("orderId").asString();
        assertThat(prepared.path("amount").asLong()).isEqualTo(20000);
        assertThat(exchange(confirm(auth, order, 19999, "paid"), 400).path("code").asString()).isEqualTo("AMOUNT_MISMATCH");
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .withHeader("Idempotency-Key", matching(".*" + id + ".*"))
                .willReturn(okJson(payment(order, "paid", "DONE", 20000))));
        exchange(confirm(auth, order, 20000, "paid"), 200);
        exchange(confirm(auth, order, 20000, "paid"), 200);
        TOSS.verify(1, postRequestedFor(urlEqualTo("/v1/payments/confirm")));
        assertThat(statuses()).containsExactly("sold", "sold");
        await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> {
            var confirmed = exchange(get("/cart/reservations").param("period", "UPCOMING").header("Authorization", auth), 200)
                    .path("items").path(0);
            assertThat(confirmed.path("kind").asString()).isEqualTo("TRANSPORT");
            assertThat(confirmed.path("detail").asString()).contains("1호차 1A", "1호차 1B");
        });
        String cancellation = "/cart/reservations/" + id;
        assertThat(exchange(get(cancellation + "/cancellation-quote").header("Authorization", auth), 200)
                .path("feeRate").asInt()).isZero();
        jdbc.sql("UPDATE transport.reservation SET service_date=:day WHERE id=:id")
                .param("day", LocalDate.now(clock.withZone(ZoneId.of("Asia/Seoul")))).param("id", id).update();
        assertThat(exchange(get(cancellation + "/cancellation-quote").header("Authorization", auth), 200)
                .path("feeRate").asInt()).isEqualTo(5);
        jdbc.sql("UPDATE transport.reservation SET starts_at=:starts WHERE id=:id")
                .param("starts", OffsetDateTime.ofInstant(clock.instant().minusSeconds(1), ZoneOffset.UTC))
                .param("id", id).update();
        assertThat(exchange(get(cancellation + "/cancellation-quote").header("Authorization", auth), 200)
                .path("feeRate").asInt()).isEqualTo(15);
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/paid/cancel"))
                .withRequestBody(matchingJsonPath("$.cancelAmount", equalTo("17000")))
                .willReturn(okJson(payment(order, "paid", "PARTIAL_CANCELED", 3000))));
        assertThat(exchange(post(cancellation + "/cancellation").header("Authorization", auth), 200)
                .path("quote").path("refundAmount").asLong()).isEqualTo(17000);
        assertThat(statuses()).containsExactly("available", "available");
    }

    @Test
    void restartedConsumerProjectsTransportPaymentAndCancellationOnce() throws Exception {
        String owner = token();
        String other = token();
        String item = add(owner);
        String id = start(owner, item);
        String path = "/cart/reservations/" + id;

        consumer.stop();
        try {
            exchange(hold(owner, id, "1B"), 200);
            String order = exchange(post("/transport/reservations/{id}/payment", id)
                    .header("Authorization", owner), 200).path("orderId").asString();
            TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                    .willReturn(serverError()));
            exchange(confirm(owner, order, 20000, "catch-up"), 503);
            assertThat(exchange(get("/cart/reservations").param("period", "UPCOMING")
                    .header("Authorization", owner), 200).path("items").size()).isZero();
            assertThat(exchange(get(path).header("Authorization", owner), 409).path("code").asString())
                    .isEqualTo("RESERVATION_SYNCING");
            exchange(get(path).header("Authorization", other), 404);


            var checking = jdbc.sql("""
                    SELECT envelope::text FROM transport.outbox WHERE aggregate_id=:id ORDER BY sequence DESC LIMIT 1
                    """).param("id", id).query(String.class).single();
            var transportEvent = EventJson.read(checking);
            var lodgingSnapshot = json.createObjectNode().put("title", "충돌 시험 숙소")
                    .put("startsAt", transportEvent.payload().path("startsAt").asString())
                    .put("endsAt", transportEvent.payload().path("endsAt").asString())
                    .put("amount", 1000).put("status", "EXPIRED").put("snapshot", true).put("revision", 1);
            var collision = new EventEnvelope(UUID.randomUUID(), "lodging.reservation.expired", id,
                    transportEvent.accountId(), clock.instant(), 1, lodgingSnapshot);
            publish(ReservationEventChannel.LODGING_TOPIC, List.of(collision));

            consumer.start();
            await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> {
                assertThat(exchange(get(path).header("Authorization", owner), 200)
                        .path("status").asString()).isEqualTo("PAYMENT_CHECKING");
                assertThat(jdbc.sql("SELECT kind FROM member.reservation_view WHERE reservation_id=:id")
                        .param("id", id).query(String.class).list()).containsExactlyInAnyOrder("LODGING", "TRANSPORT");
                assertThat(jdbc.sql("SELECT active_reservation_id FROM member.cart_item WHERE id=:item")
                        .param("item", UUID.fromString(item)).query(String.class).single()).isEqualTo(id);
            });

            consumer.stop();
            TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order))
                    .willReturn(okJson(payment(order, "catch-up", "DONE", 20000))));
            exchange(post("/transport/payments/webhook").contentType("application/json").content(
                    json.writeValueAsString(Map.of("eventType", "PAYMENT_STATUS_CHANGED", "data", Map.of("orderId", order)))), 200);
            assertThat(statuses()).containsExactly("sold", "sold");
            assertThat(exchange(get(path).header("Authorization", owner), 200).path("status").asString())
                    .isEqualTo("PAYMENT_CHECKING");
            assertThat(exchange(post("/cart/items/{id}/start", item).header("Authorization", owner), 404)
                    .path("code").asString()).isEqualTo("ITEM_NOT_FOUND");

            TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/catch-up/cancel"))
                    .withRequestBody(matchingJsonPath("$.cancelAmount", equalTo("20000")))
                    .willReturn(okJson(payment(order, "catch-up", "CANCELED", 0))));
            exchange(post(path + "/cancellation").header("Authorization", other), 404);
            assertThat(exchange(post(path + "/cancellation").header("Authorization", owner), 200)
                    .path("quote").path("refundAmount").asLong()).isEqualTo(20000);
            assertThat(statuses()).containsExactly("available", "available");
            TOSS.verify(1, postRequestedFor(urlEqualTo("/v1/payments/catch-up/cancel")));

            await().atMost(Duration.ofSeconds(20)).untilAsserted(() ->
                    assertThat(jdbc.sql("SELECT count(*) FROM transport.outbox WHERE aggregate_id=:id AND sent_at IS NOT NULL")
                            .param("id", id).query(Long.class).single()).isEqualTo(4));
            consumer.start();
            await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> {
                assertThat(exchange(get(path).header("Authorization", owner), 200).path("status").asString())
                        .isEqualTo("CANCELLED");
                assertThat(exchange(get("/cart/notifications").header("Authorization", owner), 200)
                        .path("items").findValues("kind").stream().map(JsonNode::asString).toList())
                        .containsExactlyInAnyOrder("PAYMENT", "CANCELLED");
                assertThat(exchange(get("/cart/items").header("Authorization", owner), 200).path("items").size()).isZero();
            });

            var events = jdbc.sql("SELECT envelope::text FROM transport.outbox WHERE aggregate_id=:id ORDER BY sequence")
                    .param("id", id).query(String.class).list().stream().map(EventJson::read).toList();
            assertThat(events.stream().map(EventEnvelope::type).toList()).containsExactly(
                    "transport.reservation.held", "transport.reservation.confirming",
                    "transport.reservation.confirmed", "transport.reservation.cancelled");
            var confirmed = events.get(2);
            var stale = new EventEnvelope(UUID.randomUUID(), confirmed.type(), id, confirmed.accountId(),
                    clock.instant().plusSeconds(5), 1, confirmed.payload());
            var wrongAccount = json.createObjectNode();
            confirmed.payload().properties().forEach(field -> wrongAccount.set(field.getKey(), field.getValue()));
            wrongAccount.put("revision", 50);
            var marker = new EventEnvelope(UUID.randomUUID(), confirmed.type(), id, UUID.randomUUID(),
                    clock.instant(), 1, wrongAccount);
            publish(ReservationEventChannel.TRANSPORT_TOPIC, List.of(events.getLast(), stale, marker));
            await().atMost(Duration.ofSeconds(20)).untilAsserted(() ->
                    assertThat(jdbc.sql("SELECT count(*) FROM member.processed_event WHERE event_id IN (:ids)")
                            .param("ids", List.of(stale.eventId(), marker.eventId())).query(Long.class).single()).isEqualTo(2));
            assertThat(exchange(get(path).header("Authorization", owner), 200).path("status").asString())
                    .isEqualTo("CANCELLED");
            assertThat(exchange(get("/cart/reservations").param("period", "PAST")
                    .header("Authorization", owner), 200).path("items").path(0).path("id").asString()).isEqualTo(id);
            exchange(get(path).header("Authorization", other), 404);
            assertThat(exchange(get("/cart/notifications").header("Authorization", owner), 200)
                    .path("unreadCount").asInt()).isEqualTo(2);
            assertThat(exchange(get("/cart/notifications").header("Authorization", other), 200)
                    .path("unreadCount").asInt()).isZero();
        } finally {
            consumer.start();
        }
    }

    @Test
    void equalClockTimesKeepTheNextDayArrivalThroughPaymentAndProjection() throws Exception {
        jdbc.sql("UPDATE transport.timetable SET arrive_time=depart_time WHERE id=:schedule")
                .param("schedule", schedule).update();
        String auth = token();
        var endpoints = jdbc.sql("SELECT from_station_id, to_station_id FROM transport.timetable WHERE id=:schedule")
                .param("schedule", schedule).query((rs, row) -> List.of(rs.getString(1), rs.getString(2))).single();
        var trips = exchange(get("/transport/trips").param("from", endpoints.getFirst()).param("to", endpoints.getLast())
                .param("date", day.toString()).param("passengers", "2"), 200);
        assertThat(trips.path("items").path(0).path("minutes").asLong()).isEqualTo(1440);

        String id = start(auth);
        var held = exchange(hold(auth, id, "1B"), 200);
        var startsAt = Instant.parse(held.path("startsAt").asString());
        assertThat(Instant.parse(held.path("endsAt").asString())).isEqualTo(startsAt.plus(Duration.ofDays(1)));

        String order = exchange(post("/transport/reservations/{id}/payment", id).header("Authorization", auth), 200)
                .path("orderId").asString();
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(okJson(payment(order, "overnight", "DONE", 20000))));
        exchange(confirm(auth, order, 20000, "overnight"), 200);
        await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> {
            var detail = exchange(get("/cart/reservations/" + id).header("Authorization", auth), 200);
            assertThat(detail.path("status").asString()).isEqualTo("CONFIRMED");
            assertThat(Instant.parse(detail.path("endsAt").asString())).isEqualTo(startsAt.plus(Duration.ofDays(1)));
        });
    }

    private static void publish(String topic, List<EventEnvelope> events) throws Exception {
        try (var producer = new KafkaProducer<>(Map.of("bootstrap.servers", KAFKA.getBootstrapServers()),
                new StringSerializer(), new StringSerializer())) {
            for (var event : events) {
                producer.send(new ProducerRecord<>(topic, event.aggregateId(), EventJson.write(event)))
                        .get(10, TimeUnit.SECONDS);
            }
        }
    }

    @Test
    void ambiguousApprovalKeepsSeatsAndWebhookChecksTheProvider() throws Exception {
        String auth = token();
        String id = start(auth);
        exchange(hold(auth, id, "1B"), 200);
        String order = "transport-" + id;
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(serverError()));
        exchange(confirm(auth, order, 20000, "unknown"), 503);
        jdbc.sql("UPDATE transport.reservation SET hold_expires_at=:past WHERE id=:id")
                .param("past", OffsetDateTime.ofInstant(clock.instant().minusSeconds(1), ZoneOffset.UTC))
                .param("id", id).update();
        assertThat(exchange(get("/transport/reservations/{id}", id).header("Authorization", auth), 200)
                .path("status").asString()).isEqualTo("CONFIRMING");
        assertThat(statuses()).containsExactly("held", "held");
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order))
                .willReturn(okJson(payment(order, "unknown", "DONE", 20000))));
        exchange(post("/transport/payments/webhook").contentType("application/json").content("""
                {"eventType":"PAYMENT_STATUS_CHANGED","data":{"orderId":"%s","status":"ABORTED"}}
                """.formatted(order)), 200);
        assertThat(statuses()).containsExactly("sold", "sold");
        assertThat(jdbc.sql("SELECT resolution FROM transport.payment_reconciliation WHERE reservation_id=:id")
                .param("id", id).query(String.class).single()).isEqualTo("CONFIRMED");
    }

    @Test
    void cartKeepsTheSameDepartureAfterItsDatabaseIdChanges() throws Exception {
        String auth = token();
        String cartItem = add(auth);
        long original = trip;
        jdbc.sql("DELETE FROM transport.trip WHERE id=:id").param("id", original).update();
        trip = insertTrip();
        assertThat(trip).isNotEqualTo(original);
        var item = exchange(get("/cart/items").header("Authorization", auth), 200).path("items").get(0);
        assertThat(item.path("selection").path("tripId").asString()).isEqualTo(Long.toString(trip));
        assertThat(start(auth, cartItem)).startsWith("T-");
    }

    @Test
    void replacementDiscardsAnUnheldSelectionButProtectsAnActiveHold() throws Exception {
        String auth = token();
        String item = add(auth);
        String original = start(auth, item);
        exchange(replace(auth, item), 200);
        assertThat(exchange(get("/transport/reservations/{id}", original).header("Authorization", auth), 200)
                .path("status").asString()).isEqualTo("EXPIRED");
        String next = start(auth, item);
        assertThat(next).isNotEqualTo(original);
        exchange(hold(auth, next, "1B"), 200);
        assertThat(exchange(replace(auth, item), 409).path("code").asString()).isEqualTo("BOOKING_IN_PROGRESS");
        assertThat(statuses()).containsExactly("held", "held");
    }

    @Test
    void rejectsAnOpenHolidayRouteAtCartStartAndBeforeHolding() throws Exception {
        String auth = token();
        String item = add(auth);
        String booking = start(auth, item);
        installHolidayFixture();
        try {
            var route = jdbc.sql("SELECT from_station_id, to_station_id FROM transport.timetable WHERE id=:id")
                    .param("id", schedule).query((rs, row) -> List.of(
                            Long.toString(rs.getLong(1)), Long.toString(rs.getLong(2)))).single();
            var marked = exchange(get("/transport/trips").param("from", route.getFirst()).param("to", route.getLast())
                    .param("date", day.toString()).param("passengers", "2"), 200);
            assertThat(marked.path("items").get(0).path("holidayEventId").asString()).isEqualTo(holidayEvent);
            var response = exchange(post("/cart/items/{id}/start", item).header("Authorization", auth), 409);
            assertThat(response.path("code").asString()).isEqualTo("HOLIDAY_ONLY");
            assertThat(response.path("holidayEventId").asString()).isEqualTo(holidayEvent);
            var held = exchange(hold(auth, booking, "1B"), 409);
            assertThat(held.path("code").asString()).isEqualTo("HOLIDAY_ONLY");
            assertThat(held.path("holidayEventId").asString()).isEqualTo(holidayEvent);
            assertThat(statuses()).containsExactly("available", "available");
        } finally {
            jdbc.sql("DELETE FROM transport.holiday_event_route WHERE event_id=:event").param("event", holidayEvent).update();
            jdbc.sql("DELETE FROM transport.holiday_event WHERE id=:event").param("event", holidayEvent).update();
        }
    }

    @Test
    void firstUseBindsTheAdmissionToOneMemberAndOneWindow() throws Exception {
        installHolidayFixture();
        String first = token();
        String second = token();
        String admission = admission(1, clock.instant().plusSeconds(600));
        var begin = new CountDownLatch(1);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = workers.submit(() -> { begin.await(); return status(holiday(get(trips()), first, admission, "a")); });
            var b = workers.submit(() -> { begin.await(); return status(holiday(get(trips()), second, admission, "b")); });
            begin.countDown();
            int result = a.get();
            assertThat(List.of(result, b.get())).containsExactlyInAnyOrder(200, 409);
            String winner = result == 200 ? first : second;
            String window = result == 200 ? "a" : "b";
            var items = exchange(holiday(get(trips()), winner, admission, window), 200).path("items");
            assertThat(items.get(0).path("id").asString()).isEqualTo(Long.toString(trip));
            assertThat(items.get(0).path("remaining").asInt()).isEqualTo(2);
            assertThat(exchange(holiday(get(trips()), winner, admission, "third"), 409).path("code").asString())
                    .isEqualTo("OTHER_WINDOW");
            assertThat(exchange(holiday(get(trips()), winner, admission(3, clock.instant().plusSeconds(600)), "third"),
                    409).path("code").asString()).isEqualTo("OTHER_WINDOW");
            assertThat(exchange(holiday(get(trips()), winner, admission(4, clock.instant().minusSeconds(5)), "third"),
                    410).path("code").asString()).isEqualTo("ADMISSION_EXPIRED");
        }
    }

    @Test
    void abandonedWindowKeepsItsHoldAndFailedReplacementRollsBack() throws Exception {
        installHolidayFixture();
        String owner = token();
        String old = admission(2, clock.instant().plusSeconds(600));
        String next = admission(3, clock.instant().plusSeconds(600));
        var hold = exchange(holiday(holidayHold(trip, "1A"), owner, old, "old"), 200);
        assertThat(exchange(holiday(holidayHold(trip, "1B", "9Z"), owner, old, "old"), 400)
                .path("code").asString()).isEqualTo("INVALID_SEATS");
        assertThat(statuses()).containsExactly("held", "available");
        var replacement = exchange(holiday(holidayHold(trip, "1B"), owner, old, "old"), 200);
        assertThat(replacement.path("id")).isEqualTo(hold.path("id"));
        assertThat(replacement.path("expiresAt")).isEqualTo(hold.path("expiresAt"));
        String challenger = token();
        var other = admission(4, clock.instant().plusSeconds(600));
        exchange(holiday(holidayHold(trip, "1A"), challenger, other, "other"), 200);
        assertThat(exchange(holiday(holidayHold(trip, "1A"), owner, old, "old"), 409).path("code").asString())
                .isEqualTo("SOLD_OUT");
        assertThat(statuses()).containsExactly("held", "held");
        exchange(holiday(get(trips()), owner, next, "next").header("X-Holiday-Abandoned-Window", "old"), 200);
        assertThat(exchange(holiday(get(trips() + "/" + trip + "/seats"), owner, old, "old"), 410)
                .path("code").asString()).isEqualTo("ADMISSION_EXPIRED");
        var seats = exchange(holiday(get(trips() + "/" + trip + "/seats"), owner, next, "next"), 200)
                .path("coaches").get(0).path("seats");
        assertThat(seats.get(1).path("status").asString()).isEqualTo("HELD");
        assertThat(jdbc.sql("SELECT hold_expires_at FROM transport.reservation WHERE id=:id")
                .param("id", hold.path("id").asString()).query(OffsetDateTime.class).single().toInstant())
                .isEqualTo(Instant.parse(hold.path("expiresAt").asString()));
    }

    @Test
    void takingOverEndsOnlyThePreviousAdmissionEvenWhenItsPaymentConfirmsLate() throws Exception {
        installHolidayFixture();
        String auth = token();
        String old = admission(2, clock.instant().plusSeconds(600));
        String next = admission(3, clock.instant().plusSeconds(600));
        long previousTrip = insertTrip(day.plusDays(1));
        long newTrip = insertTrip(day.plusDays(2));
        var previousHold = exchange(holiday(holidayHold(previousTrip, "1A"), auth, old, "old"), 200);
        String previousId = previousHold.path("id").asString();
        String id = holidayHoldId(trip, auth, old, "old");
        beginUncertainHolidayPayment(id, auth, old, "old");
        exchange(holiday(get(trips()), auth, next, "next").header("X-Holiday-Abandoned-Window", "old"), 200);
        assertThat(endings(old)).hasSize(1);
        assertThat(endings(next)).isEmpty();
        assertThat(exchange(holiday(holidayHold(newTrip, "1A", "1B"), auth, next, "next"), 409)
                .path("code").asString()).isEqualTo("SEAT_LIMIT_EXCEEDED");

        providerShowsPaid(id);
        deliverWebhook(id);
        deliverWebhook(id);
        assertThat(statuses()).containsExactly("sold", "sold");
        assertThat(endings(old)).hasSize(1);
        assertThat(endings(next)).isEmpty();
        exchange(holiday(get(trips()), auth, next, "next"), 200);
        var detail = exchange(get("/transport/reservations/{id}", previousId).header("Authorization", auth), 200);
        assertThat(detail.path("status").asString()).isEqualTo("PAYMENT_PENDING");
        assertThat(detail.path("holdExpiresAt").asString()).isEqualTo(previousHold.path("expiresAt").asString());
    }

    @Test
    void readsHolidayReservationWhileAnotherTransactionLocksIt() throws Exception {
        installHolidayFixture();
        String auth = token();
        String pass = admission(2, clock.instant().plusSeconds(600));
        String id = holidayHoldId(trip, auth, pass, "read");
        var source = context.getBean(javax.sql.DataSource.class);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor();
                var connection = source.getConnection()) {
            connection.setAutoCommit(false);
            try (var statement = connection.prepareStatement("SELECT id FROM transport.reservation WHERE id=? FOR UPDATE")) {
                statement.setString(1, id);
                statement.executeQuery().close();
                var read = workers.submit(() -> status(get("/transport/reservations/{id}", id).header("Authorization", auth)));
                assertThat(read.get(3, TimeUnit.SECONDS)).isEqualTo(200);
            } finally {
                connection.rollback();
            }
        }
    }

    @Test
    void webhookConfirmationEndsTheAdmissionOnce() throws Exception {
        installHolidayFixture();
        String auth = token();
        String pass = admission(2, clock.instant().plusSeconds(600));
        String id = holidayHoldId(trip, auth, pass, "webhook");
        beginUncertainHolidayPayment(id, auth, pass, "webhook");
        providerShowsPaid(id);
        deliverWebhook(id);
        deliverWebhook(id);
        assertThat(statuses()).containsExactly("sold", "sold");
        assertThat(endings(pass)).hasSize(1);
    }

    @Test
    void scheduledReconciliationEndsTheAdmissionOnce() throws Exception {
        installHolidayFixture();
        String auth = token();
        String pass = admission(2, clock.instant().plusSeconds(600));
        String id = holidayHoldId(trip, auth, pass, "batch");
        beginUncertainHolidayPayment(id, auth, pass, "batch");
        providerShowsPaid(id);
        for (int retry = 0; retry < 2; retry++) {
            org.springframework.test.util.ReflectionTestUtils.invokeMethod(
                    context.getBean("transportPayments"), "reconcileDue");
        }
        assertThat(statuses()).containsExactly("sold", "sold");
        assertThat(endings(pass)).hasSize(1);
        assertThat(jdbc.sql("SELECT source FROM transport.payment_reconciliation WHERE reservation_id=:id")
                .param("id", id).query(String.class).single()).isEqualTo("BATCH");
    }

    @Test
    void cancellationRestoresTheQuotaAndConcurrentHoldsStillShareIt() throws Exception {
        installHolidayFixture();
        long second = insertTrip(day.plusDays(1));
        long third = insertTrip(day.plusDays(2));
        String auth = token();
        String initial = admission(2, clock.instant().plusSeconds(600));
        String id = holidayHoldId(trip, auth, initial, "first");
        beginUncertainHolidayPayment(id, auth, initial, "first");
        providerShowsPaid(id);
        deliverWebhook(id);
        String next = admission(3, clock.instant().plusSeconds(600));
        holidayHoldId(second, auth, next, "next");
        assertThat(exchange(holiday(holidayHold(third, "1A", "1B"), auth, next, "next"), 409)
                .path("code").asString()).isEqualTo("SEAT_LIMIT_EXCEEDED");

        await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> assertThat(status(
                get("/cart/reservations/{id}", id).header("Authorization", auth))).isEqualTo(200));
        String key = "holiday-" + id;
        var refundStarted = new CountDownLatch(1);
        var finishRefund = new CountDownLatch(1);
        String refundPath = "/v1/payments/" + key + "/cancel";
        TOSS.addMockServiceRequestListener((request, response) -> {
            if (!request.getUrl().equals(refundPath)) return;
            refundStarted.countDown();
            try {
                finishRefund.await(4, TimeUnit.SECONDS);
            } catch (InterruptedException failure) {
                Thread.currentThread().interrupt();
            }
        });
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo(refundPath))
                .willReturn(okJson(payment("transport-" + id, key, "CANCELED", 0))));
        try (var worker = Executors.newVirtualThreadPerTaskExecutor()) {
            var cancellation = worker.submit(() ->
                    exchange(post("/cart/reservations/{id}/cancellation", id).header("Authorization", auth), 200));
            try {
                assertThat(refundStarted.await(3, TimeUnit.SECONDS)).isTrue();
                assertThat(exchange(holiday(holidayHold(third, "1A", "1B"), auth, next, "next"), 409)
                        .path("code").asString()).isEqualTo("SEAT_LIMIT_EXCEEDED");
                assertThat(cancellation.isDone()).isFalse();
            } finally {
                finishRefund.countDown();
            }
            cancellation.get(4, TimeUnit.SECONDS);
        }
        var begin = new CountDownLatch(1);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = workers.submit(() -> { begin.await(); return status(holiday(holidayHold(trip, "1A", "1B"), auth, next, "next")); });
            var b = workers.submit(() -> { begin.await(); return status(holiday(holidayHold(third, "1A", "1B"), auth, next, "next")); });
            begin.countDown();
            assertThat(List.of(a.get(), b.get())).containsExactlyInAnyOrder(200, 409);
        }
    }

    private String holidayHoldId(long tripId, String auth, String pass, String window) throws Exception {
        return exchange(holiday(holidayHold(tripId, "1A", "1B"), auth, pass, window), 200).path("id").asString();
    }

    private void beginUncertainHolidayPayment(String id, String auth, String pass, String window) throws Exception {
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(serverError()));
        var request = post(trips() + "/" + trip + "/hold/" + id + "/payment/confirm")
                .contentType("application/json").content("""
                        {"orderId":"transport-%s","paymentKey":"holiday-%s","amount":20000}
                        """.formatted(id, id));
        exchange(holiday(request, auth, pass, window), 503);
        jdbc.sql("UPDATE transport.reservation SET payment_check_after=now()-interval '1 second' WHERE id=:id")
                .param("id", id).update();
    }

    private void providerShowsPaid(String id) {
        String order = "transport-" + id;
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order))
                .willReturn(okJson(payment(order, "holiday-" + id, "DONE", 20000))));
    }

    private void deliverWebhook(String id) throws Exception {
        exchange(post("/transport/payments/webhook").contentType("application/json").content("""
                {"eventType":"PAYMENT_STATUS_CHANGED","data":{"orderId":"transport-%s","status":"DONE"}}
                """.formatted(id)), 200);
    }

    private List<String> endings(String pass) throws Exception {
        String admissionId = SignedJWT.parse(pass).getJWTClaimsSet().getJWTID();
        return jdbc.sql("""
                SELECT envelope::text FROM transport.outbox WHERE envelope->>'type'='holiday.admission.ended'
                    AND envelope #>> '{payload,admissionId}'=:admission
                """).param("admission", admissionId).query(String.class).list();
    }

    @Test
    void cumulativeLimitIncludesConcurrentHoldsOnDifferentTrips() throws Exception {
        installHolidayFixture();
        long second = insertTrip(day.plusDays(1));
        long third = insertTrip(day.plusDays(2));
        String owner = token();
        var pass = admission(7, clock.instant().plusSeconds(600));
        exchange(holiday(holidayHold(trip, "1A", "1B"), owner, pass, "limit"), 200);
        var begin = new CountDownLatch(1);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = workers.submit(() -> { begin.await(); return status(holiday(holidayHold(second, "1A", "1B"), owner, pass, "limit")); });
            var b = workers.submit(() -> { begin.await(); return status(holiday(holidayHold(third, "1A", "1B"), owner, pass, "limit")); });
            begin.countDown();
            assertThat(List.of(a.get(), b.get())).containsExactlyInAnyOrder(200, 409);
        }
    }

    @Test
    void holidayPaymentUsesTheServerAmountAndEmitsOneAdmissionEnd() throws Exception {
        installHolidayFixture();
        jdbc.sql("""
                INSERT INTO transport.seat_inventory(trip_id,car_no,seat_no,class) VALUES (:trip,2,'1A','first')
                """).param("trip", trip).update();
        String auth = token();
        String pass = admission(11, clock.instant().plusSeconds(600));
        long second = insertTrip(day.plusDays(1));
        String unusedHold = holidayHoldId(second, auth, pass, "pay");
        var hold = put(trips() + "/" + trip + "/hold").contentType("application/json")
                .content("""
                        {"seats":[{"coach":1,"seatId":"1A"},{"coach":2,"seatId":"1A"}]}
                        """);
        String id = exchange(holiday(hold, auth, pass, "pay"), 200).path("id").asString();
        String base = trips() + "/" + trip + "/hold/" + id + "/payment";
        String order = "transport-" + id;
        exchange(post("/transport/reservations/{id}/payment", id).header("Authorization", auth), 409);
        String paymentKey = "holiday-paid-" + id;
        exchange(confirm(auth, order, 23000, paymentKey), 409);
        var prepared = exchange(holiday(post(base), auth, pass, "pay"), 200);
        assertThat(prepared.path("orderId").asString()).isEqualTo(order);
        assertThat(prepared.path("amount").asLong()).isEqualTo(23000);
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(okJson(json.createObjectNode().put("orderId", order).put("paymentKey", paymentKey)
                        .put("status", "DONE").put("totalAmount", 23000).put("balanceAmount", 23000).toString())));
        var mismatched = json.createObjectNode().put("paymentKey", paymentKey).put("orderId", order).put("amount", 20000);
        exchange(holiday(post(base + "/confirm").contentType("application/json").content(mismatched.toString()),
                auth, pass, "pay"), 400);
        String body = """
                {"paymentKey":"%s","orderId":"%s","amount":23000}
                """.formatted(paymentKey, order);
        for (int attempt = 0; attempt < 2; attempt++) {
            var response = exchange(holiday(post(base + "/confirm").contentType("application/json").content(body),
                    auth, pass, "pay"), 200);
            assertThat(response.path("status").asString()).isEqualTo("CONFIRMED");
        }
        var detail = exchange(get("/transport/reservations/{id}", id).header("Authorization", auth), 200);
        assertThat(detail.path("cartItemId").isNull()).isTrue();
        assertThat(detail.path("status").asString()).isEqualTo("CONFIRMED");
        exchange(get("/transport/reservations/{id}", id).header("Authorization", token()), 404);
        TOSS.verify(1, postRequestedFor(urlEqualTo("/v1/payments/confirm")));
        assertThat(statuses()).containsExactlyInAnyOrder("sold", "sold", "available");
        var endings = endings(pass);
        assertThat(jdbc.sql("SELECT status FROM transport.reservation WHERE id=:id")
                .param("id", unusedHold).query(String.class).single()).isEqualTo("EXPIRED");
        assertThat(jdbc.sql("SELECT status FROM transport.seat_inventory WHERE trip_id=:trip")
                .param("trip", second).query(String.class).list()).containsOnly("available");
        assertThat(endings).hasSize(1);
        var payload = json.readTree(endings.getFirst()).path("payload");
        assertThat(payload.path("eventId").asString()).isEqualTo(holidayEvent);
        assertThat(payload.path("sequence").asLong()).isEqualTo(11);
        assertThat(payload.path("admissionId").asString()).isEqualTo(SignedJWT.parse(pass).getJWTClaimsSet().getJWTID());
        assertThat(exchange(holiday(get(trips()), auth, pass, "pay"), 410).path("code").asString())
                .isEqualTo("ADMISSION_EXPIRED");
    }

    @Test
    void holidayDeclinedAttemptReplaysItsResultAndKeepsHoldPayableWithNewKey() throws Exception {
        installHolidayFixture();
        String auth = token();
        String pass = admission(13, clock.instant().plusSeconds(600));
        String id = holidayHoldId(trip, auth, pass, "decline");
        String base = trips() + "/" + trip + "/hold/" + id + "/payment";
        var order = exchange(holiday(post(base), auth, pass, "decline"), 200);
        String declinedKey = "holiday-declined-" + id;
        String nextKey = "holiday-next-" + id;
        String keyPath = "/v1/payments/confirm";
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo(keyPath))
                .withRequestBody(matchingJsonPath("$.paymentKey", equalTo(declinedKey)))
                .willReturn(aResponse().withStatus(400).withHeader("Content-Type", "application/json")
                        .withBody("{\"code\":\"REJECT_CARD_PAYMENT\"}")));
        var attempt = json.createObjectNode().put("orderId", order.path("orderId").asString())
                .put("amount", order.path("amount").asLong()).put("paymentKey", declinedKey);
        for (int replay = 0; replay < 2; replay++) {
            assertThat(exchange(holiday(post(base + "/confirm").contentType("application/json")
                    .content(attempt.toString()), auth, pass, "decline"), 409).path("code").asString())
                    .isEqualTo("PAYMENT_DECLINED");
        }
        TOSS.verify(1, postRequestedFor(urlEqualTo(keyPath))
                .withRequestBody(matchingJsonPath("$.paymentKey", equalTo(declinedKey))));
        assertThat(exchange(get("/transport/reservations/{id}", id).header("Authorization", auth), 200)
                .path("status").asString()).isEqualTo("PAYMENT_PENDING");
        var recorded = mvc.perform(get("/transport/reservations/{id}", id).header("Authorization", auth)
                .header("X-Transport-Payment-Key", declinedKey)).andReturn().getResponse();
        assertThat(recorded.getStatus()).isEqualTo(200);
        assertThat(recorded.getHeader("X-Transport-Payment-Result")).isEqualTo("PAYMENT_DECLINED");
        var unknown = mvc.perform(get("/transport/reservations/{id}", id).header("Authorization", auth)
                .header("X-Transport-Payment-Key", nextKey)).andReturn().getResponse();
        assertThat(unknown.getStatus()).isEqualTo(200);
        assertThat(unknown.getHeader("X-Transport-Payment-Result")).isNull();
        var other = mvc.perform(get("/transport/reservations/{id}", id).header("Authorization", token())
                .header("X-Transport-Payment-Key", declinedKey)).andReturn().getResponse();
        assertThat(other.getStatus()).isEqualTo(404);
        assertThat(other.getHeader("X-Transport-Payment-Result")).isNull();
        exchange(holiday(post(base), auth, pass, "decline"), 200);
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo(keyPath))
                .withRequestBody(matchingJsonPath("$.paymentKey", equalTo(nextKey)))
                .willReturn(okJson(json.createObjectNode().put("orderId", order.path("orderId").asString())
                        .put("paymentKey", nextKey).put("status", "DONE")
                        .put("totalAmount", order.path("amount").asLong()).toString())));
        attempt.put("paymentKey", nextKey);
        exchange(holiday(post(base + "/confirm").contentType("application/json")
                .content(attempt.toString()), auth, pass, "decline"), 200);
        attempt.put("paymentKey", declinedKey);
        assertThat(exchange(holiday(post(base + "/confirm").contentType("application/json")
                .content(attempt.toString()), auth, pass, "decline"), 409).path("code").asString())
                .isEqualTo("PAYMENT_DECLINED");
        TOSS.verify(2, postRequestedFor(urlEqualTo(keyPath)));
    }

    @Test
    void holidayLookupReportsOnlyElapsedPaymentPendingHoldWithoutWriting() throws Exception {
        installHolidayFixture();
        String auth = token();
        String pass = admission(14, clock.instant().plusSeconds(600));
        String id = holidayHoldId(trip, auth, pass, "elapsed");
        var lookup = get("/transport/reservations/{id}", id).header("Authorization", auth);
        assertThat(mvc.perform(lookup).andReturn().getResponse().getHeader("X-Transport-Hold-Elapsed")).isNull();
        jdbc.sql("UPDATE transport.reservation SET hold_expires_at=:past WHERE id=:id")
                .param("past", OffsetDateTime.ofInstant(clock.instant().minusSeconds(1), ZoneOffset.UTC))
                .param("id", id).update();

        var elapsed = mvc.perform(lookup).andReturn().getResponse();
        assertThat(elapsed.getStatus()).isEqualTo(200);
        assertThat(elapsed.getHeader("X-Transport-Hold-Elapsed")).isEqualTo("true");
        assertThat(json.readTree(elapsed.getContentAsString()).path("status").asString()).isEqualTo("PAYMENT_PENDING");
        assertThat(jdbc.sql("SELECT status FROM transport.reservation WHERE id=:id").param("id", id)
                .query(String.class).single()).isEqualTo("PAYMENT_PENDING");
        var prepare = holiday(post(trips() + "/" + trip + "/hold/" + id + "/payment"), auth, pass, "elapsed");
        assertThat(exchange(prepare, 410).path("code").asString()).isEqualTo("HOLD_EXPIRED");

        jdbc.sql("UPDATE transport.reservation SET status='CONFIRMING',payment_check_after=:after WHERE id=:id")
                .param("after", OffsetDateTime.ofInstant(clock.instant().plusSeconds(60), ZoneOffset.UTC))
                .param("id", id).update();
        assertThat(mvc.perform(lookup).andReturn().getResponse().getHeader("X-Transport-Hold-Elapsed")).isNull();
    }

    private String trips() {
        return "/holiday/events/" + holidayEvent + "/trips";
    }

    private static MockHttpServletRequestBuilder holiday(MockHttpServletRequestBuilder request, String auth,
            String admission, String window) {
        return request.header("Authorization", auth).header("X-Holiday-Admission", admission)
                .header("X-Holiday-Window", window);
    }

    private MockHttpServletRequestBuilder holidayHold(long tripId, String... seats) {
        var draft = json.createObjectNode();
        var selection = draft.putArray("seats");
        for (String seat : seats) selection.addObject().put("coach", 1).put("seatId", seat);
        return put(trips() + "/" + tripId + "/hold").contentType("application/json")
                .content(draft.toString());
    }

    private String admission(long sequence, Instant expires) throws Exception {
        String id = UUID.randomUUID().toString();
        var claims = new JWTClaimsSet.Builder().issuer("tourist-queue").audience("transport")
                .subject(id).jwtID(id).issueTime(Date.from(expires.minusSeconds(600))).expirationTime(Date.from(expires))
                .claim("eventId", holidayEvent).claim("sequence", sequence).build();
        var token = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.ES256).keyID("holiday-test").build(), claims);
        token.sign(new ECDSASigner(ADMISSION_KEYS));
        return token.serialize();
    }

    private void installHolidayFixture() {
        jdbc.sql("""
                INSERT INTO transport.holiday_event(id,name,opens_at,travel_from,travel_to,
                    capacity,max_per_second,max_seats,always_open)
                VALUES (:event,'시험 행사',:opens,:day,:last,100,10,4,false)
                """).param("opens", OffsetDateTime.ofInstant(clock.instant().minusSeconds(60), ZoneOffset.UTC))
                .param("day", day).param("last", day.plusDays(2)).param("event", holidayEvent).update();
        jdbc.sql("""
                INSERT INTO transport.holiday_event_route(event_id,mode,source,from_source_id,to_source_id,
                    from_name,to_name)
                SELECT :event,'RAIL',f.source,f.source_id,d.source_id,f.name,d.name
                FROM transport.timetable t JOIN transport.station f ON f.id=t.from_station_id
                JOIN transport.station d ON d.id=t.to_station_id WHERE t.id=:id
                """).param("id", schedule).param("event", holidayEvent).update();
    }

    private java.util.List<String> statuses() {
        return jdbc.sql("SELECT status FROM transport.seat_inventory WHERE trip_id=:id ORDER BY seat_no")
                .param("id", trip).query(String.class).list();
    }

    private MockHttpServletRequestBuilder hold(String auth, String reservation, String second) {
        return put("/transport/reservations/{id}/seats", reservation).header("Authorization", auth)
                .contentType("application/json")
                .content(("""
                        {"seats":[{"carNumber":1,"seatNumber":"1A"},{"carNumber":1,"seatNumber":"%s"}]}
                        """).formatted(second));
    }

    private String token() throws Exception {
        return "Bearer " + exchange(post("/member/auth/trial"), 201).path("accessToken").asString();
    }

    private String start(String auth) throws Exception {
        return start(auth, add(auth));
    }

    private String add(String auth) throws Exception {
        var item = exchange(post("/cart/items").header("Authorization", auth)
                .contentType("application/json").content(draft()), 201);
        return item.path("id").asString();
    }

    private MockHttpServletRequestBuilder replace(String auth, String item) {
        return put("/cart/items/{id}", item).header("Authorization", auth)
                .contentType("application/json").content(draft());
    }

    private String draft() {
        return """
                {"kind":"TRANSPORT","selection":{"tripId":"%d","date":"%s","grade":"STANDARD","passengers":2}}
                """.formatted(trip, day);
    }

    private String start(String auth, String item) throws Exception {
        return exchange(post("/cart/items/{id}/start", item).header("Authorization", auth), 200)
                .path("reservationId").asString();
    }

    private JsonNode exchange(MockHttpServletRequestBuilder request, int expected) throws Exception {
        var exchange = mvc.perform(request).andReturn();
        var response = exchange.getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(expected);
        var inbound = exchange.getRequest();
        String path = inbound.getRequestURI();
        var validator = path.startsWith("/transport/trips") ? LOOKUP
                : path.startsWith("/transport/") ? TRANSPORT : path.startsWith("/cart/") ? CART : path.startsWith("/holiday/") ? HOLIDAY : null;
        if (validator != null) {
            var body = SimpleResponse.Builder.status(expected).withContentType(response.getContentType())
                    .withBody(response.getContentAsByteArray()).build();
            assertThat(validator.validateResponse(path, Request.Method.valueOf(inbound.getMethod()), body).getMessages())
                    .isEmpty();
        }
        return json.readTree(response.getContentAsByteArray());
    }

    private int status(MockHttpServletRequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse().getStatus();
    }

    private static OpenApiInteractionValidator contract(String name) {
        return OpenApiInteractionValidator.createForSpecificationUrl(
                Path.of(System.getProperty("tourist.contracts.dir"), name).toUri().toString()).build();
    }

    private static MockHttpServletRequestBuilder confirm(String auth, String order, long amount, String key) {
        return post("/transport/payments/confirm").header("Authorization", auth).contentType("application/json")
                .content("""
                        {"paymentKey":"%s","orderId":"%s","amount":%d}
                        """.formatted(key, order, amount));
    }

    private static String payment(String order, String key, String status, long balance) {
        return """
                {"orderId":"%s","paymentKey":"%s","status":"%s","totalAmount":20000,"balanceAmount":%d}
                """.formatted(order, key, status, balance);
    }
}
