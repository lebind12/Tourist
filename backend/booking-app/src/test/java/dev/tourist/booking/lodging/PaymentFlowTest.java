package dev.tourist.booking.lodging;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.http.Fault;
import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.lodging.api.LodgingFaultControls;
import dev.tourist.lodging.api.LodgingPaymentOperations;
import dev.tourist.lodging.internal.reservation.PaymentService;
import dev.tourist.member.internal.reservationevents.ReservationEventConsumer;
import dev.tourist.shared.api.events.EventJson;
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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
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
        registry.add("tourist.lodging.toss.timeout-ms", () -> "3000");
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
    @Autowired ReservationEventConsumer projection;

    MockMvc mvc;
    String auth;
    UUID account;
    long room;
    long property;
    String id;
    String cartId;
    String order;

    @BeforeEach
    void setUp() throws Exception {
        TOSS.resetAll();
        faults.configure(0, false, false);
        clock.now.set(BASE);
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        var token = mvc.perform(post("/member/auth/trial")).andReturn().getResponse();
        var member = json.readTree(token.getContentAsByteArray());
        auth = "Bearer " + member.path("accessToken").asString();
        account = UUID.fromString(member.path("member").path("id").asString());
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
        cartId = json.readTree(cart.getContentAsByteArray()).path("id").asString();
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
        var laggingCart = ReservationHoldTest.cartResponse(mvc, get("/cart/items").header("Authorization", auth), 200);
        assertThat(json.readTree(laggingCart.getContentAsByteArray()).path("items").size()).isEqualTo(1);
        ReservationHoldTest.cartResponse(mvc, post("/cart/items/" + cartId + "/start")
                .header("Authorization", auth), 404);
        replayOutbox();
        var cart = mvc.perform(get("/cart/items").header("Authorization", auth)).andReturn().getResponse();
        assertThat(json.readTree(cart.getContentAsByteArray()).path("items").size()).isZero();
    }

    @Test
    void timeoutKeepsTheRoomAndWebhookUsesTheProviderLookup() throws Exception {
        prepare(200);
        clock.now.set(BASE.plusSeconds(599));
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(okJson(provider("timed-out", "DONE")).withFixedDelay(7000)));
        assertThat(confirm("timed-out", 110000, 503).path("code").asString()).isEqualTo("PAYMENT_UNKNOWN");
        clock.now.set(BASE.plusSeconds(620));
        assertThat(detail().path("status").asString()).isEqualTo("CONFIRMING");
        assertInventory(1, 0);

        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/v1/payments/orders/" + order)).willReturn(okJson(provider("timed-out", "IN_PROGRESS"))));
        webhook("DONE");
        assertThat(detail().path("status").asString()).isEqualTo("CONFIRMING");

        clock.now.set(BASE.plusSeconds(635));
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

    @Test
    void quotesCalendarBoundariesInSeoulAndRoundsRefundsDownToAThousandWon() throws Exception {
        for (int[] test : new int[][]{{7, 113000}, {6, 79000}, {3, 79000}, {2, 56000}, {1, 56000}, {0, 0}}) {
            LocalDate date = LocalDate.of(2027, 1, 26).plusDays(test[0]);
            String reference = "R-QUOTE-" + UUID.randomUUID();
            jdbc.sql("""
                    INSERT INTO lodging.reservation(id,account_id,lodging_id,room_type_id,check_in,check_out,guests,amount,
                        status,hold_expires_at,payment_key,paid_at,created_at,updated_at)
                    VALUES(:id,:account,:property,:room,:arrival,:departure,2,113987,'CONFIRMED',
                        '2027-01-26T03:10Z','test-quote','2027-01-26T03:01Z','2027-01-26T03:00Z','2027-01-26T03:00Z')
                    """).param("id", reference).param("account", account).param("property", property).param("room", room)
                    .param("arrival", date).param("departure", date.plusDays(1)).update();
            var response = checkResponse(mvc, get("/lodging/reservations/" + reference + "/cancellation-quote")
                    .header("Authorization", auth), 200).andReturn().getResponse();
            var quote = json.readTree(response.getContentAsByteArray());
            assertThat(quote.path("refundAmount").asLong()).isEqualTo(test[1]);
            assertThat(quote.path("feeAmount").asLong()).isEqualTo(113987 - test[1]);
            assertThat(quote.path("policy").path("article").asString()).contains("2.3");
        }
    }

    @Test
    void failedRefundKeepsTheBookingAndSuccessfulRefundReleasesSoldInventoryOnlyOnce() throws Exception {
        prepare(200);
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(okJson(provider("refund-key", "DONE"))));
        confirm("refund-key", 110000, 200);
        var lagging = ReservationHoldTest.cartResponse(mvc,
                get("/cart/reservations").param("period", "UPCOMING").header("Authorization", auth), 200);
        assertThat(json.readTree(lagging.getContentAsByteArray()).path("items").size()).isZero();
        assertThat(replayOutbox()).containsExactly("lodging.reservation.held", "lodging.reservation.confirming",
                "lodging.reservation.confirmed");
        var upcoming = ReservationHoldTest.cartResponse(mvc,
                get("/cart/reservations").param("period", "UPCOMING").header("Authorization", auth), 200);
        assertThat(json.readTree(upcoming.getContentAsByteArray()).path("items").get(0).path("id").asString()).isEqualTo(id);
        ReservationHoldTest.cartResponse(mvc, get("/cart/reservations/" + id).header("Authorization", auth), 200);
        var otherToken = mvc.perform(post("/member/auth/trial")).andReturn().getResponse();
        String otherAuth = "Bearer " + json.readTree(otherToken.getContentAsByteArray()).path("accessToken").asString();
        ReservationHoldTest.cartResponse(mvc, get("/cart/reservations/" + id).header("Authorization", otherAuth), 404);
        ReservationHoldTest.cartResponse(mvc, get("/cart/reservations/" + id + "/cancellation-quote")
                .header("Authorization", auth), 200);
        var notifications = ReservationHoldTest.cartResponse(mvc, get("/cart/notifications")
                .header("Authorization", auth), 200);
        var feed = json.readTree(notifications.getContentAsByteArray());
        assertThat(feed.path("items").get(0).path("kind").asString()).isEqualTo("PAYMENT");
        assertThat(feed.path("unreadCount").asInt()).isEqualTo(1);
        String notice = feed.path("items").get(0).path("id").asString();
        ReservationHoldTest.cartResponse(mvc, put("/cart/notifications/" + notice + "/read")
                .header("Authorization", otherAuth), 404);
        ReservationHoldTest.cartResponse(mvc, put("/cart/notifications/" + notice + "/read")
                .header("Authorization", auth), 204);
        ReservationHoldTest.cartResponse(mvc, put("/cart/notifications/" + UUID.randomUUID() + "/read")
                .header("Authorization", auth), 404);

        String tossCancel = "/v1/payments/refund-key/cancel";
        String cancellation = "/lodging/reservations/" + id + "/cancellation";
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo(tossCancel)).willReturn(serverError()));
        checkResponse(mvc, post(cancellation).header("Authorization", auth), 502);
        assertThat(detail().path("status").asString()).isEqualTo("CONFIRMED");
        assertInventory(0, 1);
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo(tossCancel))
                .withHeader("Idempotency-Key", equalTo("cancel-" + id))
                .withRequestBody(matchingJsonPath("$.cancelAmount", equalTo("110000")))
                .willReturn(okJson(provider("refund-key", "CANCELED").replace("\"approvedAt\"", "\"balanceAmount\":0,\"approvedAt\""))));
        var cancelled = ReservationHoldTest.cartResponse(mvc, post("/cart/reservations/" + id + "/cancellation")
                .header("Authorization", auth), 200);
        assertThat(json.readTree(cancelled.getContentAsByteArray()).path("reservation").path("status").asString())
                .isEqualTo("CANCELLED");
        checkResponse(mvc, post(cancellation).header("Authorization", auth), 409);
        assertInventory(0, 0);
        TOSS.verify(2, postRequestedFor(urlEqualTo(tossCancel)));
        assertThat(replayOutbox()).endsWith("lodging.reservation.cancelled");
        ReservationHoldTest.cartResponse(mvc, put("/cart/notifications/read").header("Authorization", auth), 204);
        var readFeed = ReservationHoldTest.cartResponse(mvc, get("/cart/notifications")
                .header("Authorization", auth), 200);
        assertThat(json.readTree(readFeed.getContentAsByteArray()).path("unreadCount").asInt()).isZero();
        var past = ReservationHoldTest.cartResponse(mvc,
                get("/cart/reservations").param("period", "PAST").header("Authorization", auth), 200);
        assertThat(json.readTree(past.getContentAsByteArray()).path("items").get(0).path("id").asString()).isEqualTo(id);
    }

    private java.util.List<String> replayOutbox() throws Exception {
        var messages = jdbc.sql("SELECT envelope::text FROM lodging.outbox WHERE aggregate_id=:id ORDER BY sequence")
                .param("id", id).query(String.class).list().stream().map(EventJson::read).toList();
        for (var event : messages) projection.consume(event);
        return messages.stream().map(event -> event.type()).toList();
    }

    @Test
    void cannotCancelWhilePaymentIsBeingChecked() throws Exception {
        prepare(200);
        TOSS.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(urlEqualTo("/v1/payments/confirm"))
                .willReturn(serverError()));
        confirm("pending-key", 110000, 503);
        checkResponse(mvc, post("/lodging/reservations/" + id + "/cancellation").header("Authorization", auth), 409);
        assertInventory(1, 0);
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
