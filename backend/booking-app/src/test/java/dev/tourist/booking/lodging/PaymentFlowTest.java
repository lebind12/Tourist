package dev.tourist.booking.lodging;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.http.Fault;
import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.lodging.api.LodgingFaultControls;
import dev.tourist.lodging.api.LodgingPaymentOperations;
import dev.tourist.lodging.internal.reservation.PaymentService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import static com.github.tomakehurst.wiremock.client.WireMock.*;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.options;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static dev.tourist.booking.lodging.LodgingContractTest.checkResponse;

@SpringBootTest(properties = {"tourist.lodging.hold-sweep-ms=3600000", "tourist.lodging.payment-sweep-ms=3600000"})
@Import(PaymentFlowTest.TestTime.class)
class PaymentFlowTest extends PostgresIntegrationTest {
    private static final WireMockServer TOSS = new WireMockServer(options().dynamicPort());
    private static final Instant BASE = Instant.parse("2027-01-26T03:00:00Z");
    static { TOSS.start(); }

    @DynamicPropertySource
    static void paymentProperties(DynamicPropertyRegistry registry) {
        registry.add("tourist.lodging.toss.base-url", TOSS::baseUrl);
        registry.add("tourist.lodging.toss.secret-key", () -> "wiremock-tourist");
        registry.add("tourist.lodging.toss.timeout-ms", () -> "1200");
    }

    @AfterAll
    static void stopToss() { TOSS.stop(); }

    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @Autowired MutableClock clock;
    @Autowired PaymentService payments;
    @Autowired LodgingPaymentOperations operations;
    @Autowired LodgingFaultControls faults;

    MockMvc mvc;
    String auth;
    long room;
    long property;
    String id;
    String order;

    @BeforeEach
    void setUp() throws Exception {
        TOSS.resetAll();
        faults.configure(0, false, false);
        clock.now.set(BASE);
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        var token = mvc.perform(post("/member/auth/trial")).andReturn().getResponse();
        auth = "Bearer " + json.readTree(token.getContentAsByteArray()).path("accessToken").asString();
        property = jdbc.sql("""
                INSERT INTO lodging.lodging(source,source_id,name,type,lat,lng)
                VALUES('test',:fixture,'결제 시험 숙소','호텔',37.501,127.053) RETURNING id
                """).param("fixture", UUID.randomUUID().toString()).query(Long.class).single();
        room = jdbc.sql("""
                INSERT INTO lodging.room_type(lodging_id,code,name,capacity,base_rate)
                VALUES(:property,'twin','트윈',2,110000) RETURNING id
                """).param("property", property).query(Long.class).single();
        LocalDate day = LocalDate.of(2027, 2, 2);
        jdbc.sql("INSERT INTO lodging.room_rate VALUES (:room,:day,110000)").param("room", room).param("day", day).update();
        jdbc.sql("INSERT INTO lodging.room_inventory VALUES (:room,:day,1,0,0)").param("room", room).param("day", day).update();
        var selection = Map.of("lodgingId", Long.toString(property), "roomId", Long.toString(room),
                "checkIn", day.toString(), "checkOut", day.plusDays(1).toString(), "guests", 2);
        var cart = mvc.perform(post("/cart/items").header("Authorization", auth).contentType("application/json")
                .content(json.writeValueAsString(Map.of("kind", "LODGING", "selection", selection))))
                .andReturn().getResponse();
        assertThat(cart.getStatus()).isEqualTo(201);
        String cartId = json.readTree(cart.getContentAsByteArray()).path("id").asString();
        var held = mvc.perform(post("/cart/items/" + cartId + "/start").header("Authorization", auth))
                .andReturn().getResponse();
        assertThat(held.getStatus()).isEqualTo(200);
        id = json.readTree(held.getContentAsByteArray()).path("reservationId").asString();
        order = "lodging-" + id;
    }

    @Test
    void approvesOnlyOnceWithStoredPriceAndProviderIdempotencyKey() throws Exception {
        var preparation = prepare(200);
        assertThat(preparation.path("amount").asLong()).isEqualTo(110000);
        assertThat(preparation.path("customerKey").asString()).isEqualTo(prepare(200).path("customerKey").asString());
        assertThat(confirm("expected", 109999, 400).path("code").asString()).isEqualTo("AMOUNT_MISMATCH");
        TOSS.verify(0, postRequestedFor(urlEqualTo("/v1/payments/confirm")));
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm")).withBasicAuth("wiremock-tourist", "")
                .withHeader("Idempotency-Key", matching(".*" + id + ".*"))
                .withRequestBody(matchingJsonPath("$.amount", equalTo("110000")))
                .willReturn(okJson(provider("expected", "DONE"))));
        assertThat(confirm("expected", 110000, 200).path("status").asString()).isEqualTo("CONFIRMED");
        assertThat(confirm("expected", 110000, 200).path("status").asString()).isEqualTo("CONFIRMED");
        TOSS.verify(1, postRequestedFor(urlEqualTo("/v1/payments/confirm")));
        assertInventory(0, 1);
        var cart = mvc.perform(get("/cart/items").header("Authorization", auth)).andReturn().getResponse();
        assertThat(json.readTree(cart.getContentAsByteArray()).path("items").size()).isZero();
    }

    @Test
    void timeoutKeepsTheRoomAndWebhookUsesTheProviderLookup() throws Exception {
        prepare(200);
        clock.now.set(BASE.plusSeconds(599));
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(okJson(provider("timed-out", "DONE")).withFixedDelay(3500)));
        assertThat(confirm("timed-out", 110000, 503).path("code").asString()).isEqualTo("PAYMENT_UNKNOWN");
        clock.now.set(BASE.plusSeconds(620));
        assertThat(detail().path("status").asString()).isEqualTo("CONFIRMING");
        assertInventory(1, 0);

        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order)).willReturn(okJson(provider("timed-out", "IN_PROGRESS"))));
        webhook("DONE");
        assertThat(detail().path("status").asString()).isEqualTo("CONFIRMING");

        clock.now.set(BASE.plusSeconds(630));
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order)).willReturn(okJson(provider("timed-out", "DONE"))));
        webhook("ABORTED");
        assertThat(detail().path("status").asString()).isEqualTo("CONFIRMED");
        assertInventory(0, 1);
    }

    @Test
    void declineAllowsAnotherPaymentAndDisconnectionCanBeSettledAsExpired() throws Exception {
        prepare(200);
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(aResponse().withStatus(403).withHeader("Content-Type", "application/json")
                        .withBody("{\"code\":\"REJECT_CARD_PAYMENT\"}")));
        assertThat(confirm("declined", 110000, 409).path("code").asString()).isEqualTo("PAYMENT_DECLINED");
        assertThat(detail().path("status").asString()).isEqualTo("PAYMENT_PENDING");
        assertInventory(1, 0);

        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm")).willReturn(aResponse().withFault(Fault.EMPTY_RESPONSE)));
        assertThat(confirm("disconnected", 110000, 503).path("code").asString()).isEqualTo("PAYMENT_UNKNOWN");
        clock.now.set(BASE.plusSeconds(30));
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order)).willReturn(okJson(provider("disconnected", "EXPIRED"))));
        payments.reconcileDue();
        assertThat(detail().path("status").asString()).isEqualTo("EXPIRED");
        assertInventory(0, 0);
    }

    @Test
    void expiryThatWinsPreventsAnyProviderApproval() throws Exception {
        prepare(200);
        clock.now.set(BASE.plusSeconds(600));
        assertThat(detail().path("status").asString()).isEqualTo("EXPIRED");
        assertThat(confirm("late", 110000, 410).path("code").asString()).isEqualTo("HOLD_EXPIRED");
        assertInventory(0, 0);
        TOSS.verify(0, postRequestedFor(urlEqualTo("/v1/payments/confirm")));
    }

    @Test
    void theBatchRecordsAnUnresolvedPaymentForManualReviewAndLaterConfirmsIt() throws Exception {
        prepare(200);
        faults.configure(0, true, false);
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(okJson(provider("dropped", "DONE"))));
        assertThat(confirm("dropped", 110000, 503).path("code").asString()).isEqualTo("PAYMENT_UNKNOWN");
        clock.now.set(BASE.plusSeconds(1801));
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order))
                .willReturn(aResponse().withStatus(503)));
        payments.reconcileDue();
        assertThat(operations.report().unknown()).anyMatch(row -> row.reservationId().equals(id));
        assertThat(operations.report().reconciliations()).anyMatch(run -> run.remaining() >= 1);
        assertInventory(1, 0);
        clock.now.set(BASE.plusSeconds(1862));
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order))
                .willReturn(okJson(provider("dropped", "DONE"))));
        payments.reconcileDue();
        assertThat(operations.report().unknown()).noneMatch(row -> row.reservationId().equals(id));
        assertThat(operations.report().reconciliations()).anyMatch(run -> run.confirmed() >= 1);
        assertInventory(0, 1);
    }

    JsonNode prepare(int expected) throws Exception {
        var action = checkResponse(mvc, post("/lodging/reservations/" + id + "/payment")
                .header("Authorization", auth).contentType("application/json").content("{\"guestName\":\"홍길동\"}"), expected);
        return json.readTree(action.andReturn().getResponse().getContentAsByteArray());
    }

    JsonNode confirm(String paymentKey, long amount, int expected) throws Exception {
        var body = json.writeValueAsString(Map.of("paymentKey", paymentKey, "orderId", order, "amount", amount));
        var action = checkResponse(mvc, post("/lodging/payments/confirm").header("Authorization", auth)
                .contentType("application/json").content(body), expected);
        return json.readTree(action.andReturn().getResponse().getContentAsByteArray());
    }

    void webhook(String reportedStatus) throws Exception {
        var body = json.writeValueAsString(Map.of("eventType", "PAYMENT_STATUS_CHANGED", "createdAt", BASE.toString(),
                "data", Map.of("paymentKey", "untrusted-request-value", "orderId", order, "status", reportedStatus)));
        checkResponse(mvc, post("/lodging/payments/webhook").contentType("application/json").content(body), 200);
    }

    JsonNode detail() throws Exception {
        var action = checkResponse(mvc, get("/lodging/reservations/" + id).header("Authorization", auth), 200);
        return json.readTree(action.andReturn().getResponse().getContentAsByteArray());
    }

    String provider(String paymentKey, String status) {
        return """
                {"paymentKey":"%s","orderId":"%s","status":"%s","totalAmount":110000,"approvedAt":"2027-01-26T12:00:00+09:00"}
                """.formatted(paymentKey, order, status);
    }

    void assertInventory(int held, int sold) {
        assertThat(jdbc.sql("SELECT held,sold FROM lodging.room_inventory WHERE room_type_id=:room")
                .param("room", room).query((rs, n) -> java.util.List.of(rs.getInt(1), rs.getInt(2))).single())
                .containsExactly(held, sold);
    }

    @TestConfiguration
    static class TestTime {
        @Bean @Primary MutableClock paymentTestClock() { return new MutableClock(); }
    }

    static final class MutableClock extends Clock {
        final AtomicReference<Instant> now = new AtomicReference<>(BASE);
        @Override public Instant instant() { return now.get(); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) {
            return tick(Clock.fixed(now.get(), zone), Duration.ofNanos(1));
        }
    }
}
