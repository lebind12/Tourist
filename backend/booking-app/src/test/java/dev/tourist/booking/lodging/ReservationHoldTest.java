package dev.tourist.booking.lodging;

import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;
import java.nio.file.Path;
import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;

import dev.tourist.booking.PostgresIntegrationTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@SpringBootTest
class ReservationHoldTest extends PostgresIntegrationTest {
    private static final OpenApiInteractionValidator CART = OpenApiInteractionValidator.createForSpecificationUrl(
            Path.of(System.getProperty("tourist.contracts.dir"), "cart.yaml").toUri().toString()).build();
    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @Autowired Clock clock;
    MockMvc mvc;
    long lodging;
    long room;
    LocalDate from;
    LocalDate to;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        from = LocalDate.now(clock).plusDays(5);
        to = from.plusDays(2);
        lodging = jdbc.sql("""
                INSERT INTO lodging.lodging(source, source_id, name, type, lat, lng)
                VALUES ('test', :fixture, '동시성 숙소', '호텔', 37.505, 127.05) RETURNING id
                """).param("fixture", UUID.randomUUID().toString()).query(Long.class).single();
        room = jdbc.sql("""
                INSERT INTO lodging.room_type(lodging_id, code, name, capacity, base_rate)
                VALUES (:lodging, 'room', '트윈', 2, 100000) RETURNING id
                """).param("lodging", lodging).query(Long.class).single();
        from.datesUntil(to).forEach(day -> {
            jdbc.sql("INSERT INTO lodging.room_rate VALUES (:room, :day, 100000)")
                    .param("room", room).param("day", day).update();
            jdbc.sql("INSERT INTO lodging.room_inventory VALUES (:room, :day, 1, 0, 0)")
                    .param("room", room).param("day", day).update();
        });
    }

    @Test
    void oneOfFiftyRequestsHoldsEveryNight() throws Exception {
        var tokens = new String[50];
        for (int i = 0; i < tokens.length; i++) tokens[i] = token();
        var start = new CountDownLatch(1);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var requests = IntStream.range(0, 50).mapToObj(i -> workers.submit(() -> {
                start.await();
                return hold(tokens[i]);
            })).toList();
            start.countDown();
            int success = 0;
            for (var request : requests) {
                var response = request.get();
                if (response.getStatus() == 201) {
                    success++;
                } else {
                    assertThat(response.getStatus()).isEqualTo(409);
                    assertThat(response.getContentType()).startsWith("application/problem+json");
                    var body = json.readTree(response.getContentAsByteArray());
                    assertThat(body.path("code").asString()).isEqualTo("SOLD_OUT");
                    assertThat(body.path("alternatives").path("items").isArray()).isTrue();
                }
            }
            assertThat(success).isEqualTo(1);
        }
        assertThat(held()).containsExactly(1, 1);
        assertThat(jdbc.sql("SELECT sold FROM lodging.room_inventory WHERE room_type_id=:room ORDER BY date")
                .param("room", room).query(Integer.class).list()).containsExactly(0, 0);
        assertThat(jdbc.sql("SELECT count(*) FROM lodging.reservation WHERE room_type_id=:room")
                .param("room", room).query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void rollsBackEarlierNightsWhenLastNightIsSoldOut() throws Exception {
        jdbc.sql("UPDATE lodging.room_inventory SET sold=1 WHERE room_type_id=:room AND date=:day")
                .param("room", room).param("day", from.plusDays(1)).update();
        LodgingContractTest.checkResponse(mvc, post("/lodging/reservations").header("Authorization", token())
                .contentType("application/json").content(selection()), 409);
        assertThat(held()).containsExactly(0, 0);
        assertThat(jdbc.sql("""
                SELECT count(*) FROM lodging.outbox WHERE envelope #>> '{payload,display,selection,roomId}' = :room
                """).param("room", Long.toString(room)).query(Long.class).single()).isZero();
    }

    @Test
    void startsOneCartHoldUntilItExpiresAndRejectsDuplicateItems() throws Exception {
        String auth = token();
        String draft = "{\"kind\":\"LODGING\",\"selection\":" + selection() + "}";
        var added = cart(post("/cart/items").header("Authorization", auth).contentType("application/json").content(draft), 201);
        cart(post("/cart/items").header("Authorization", auth).contentType("application/json").content(draft), 409);
        String path = "/cart/items/" + json.readTree(added.getContentAsByteArray()).path("id").asString() + "/start";
        var started = cart(post(path).header("Authorization", auth), 200);
        String id = json.readTree(started.getContentAsByteArray()).path("reservationId").asString();
        var retry = mvc.perform(post(path).header("Authorization", auth)).andReturn().getResponse();
        assertThat(json.readTree(retry.getContentAsByteArray()).path("reservationId").asString()).isEqualTo(id);

        jdbc.sql("UPDATE lodging.reservation SET hold_expires_at=:past WHERE id=:id")
                .param("past", OffsetDateTime.ofInstant(clock.instant().minusSeconds(60), ZoneOffset.UTC))
                .param("id", id).update();
        var expired = mvc.perform(get("/lodging/reservations/" + id).header("Authorization", auth))
                .andReturn().getResponse();
        assertThat(json.readTree(expired.getContentAsByteArray()).path("status").asString()).isEqualTo("EXPIRED");
        assertThat(held()).containsExactly(0, 0);
        var next = mvc.perform(post(path).header("Authorization", auth)).andReturn().getResponse();
        assertThat(next.getStatus()).isEqualTo(200);
        assertThat(json.readTree(next.getContentAsByteArray()).path("reservationId").asString()).isNotEqualTo(id);
        assertThat(held()).containsExactly(1, 1);
    }

    @Test
    void readsTheCurrentPriceAndProtectsAnItemFromAnotherAccount() throws Exception {
        String auth = token();
        String draft = "{\"kind\":\"LODGING\",\"selection\":" + selection() + "}";
        var added = cart(post("/cart/items").header("Authorization", auth).contentType("application/json").content(draft), 201);
        String path = "/cart/items/" + json.readTree(added.getContentAsByteArray()).path("id").asString();
        cart(delete(path).header("Authorization", token()), 404);
        jdbc.sql("UPDATE lodging.room_rate SET rate=120000 WHERE room_type_id=:room").param("room", room).update();
        var list = cart(get("/cart/items").header("Authorization", auth), 200);
        var item = json.readTree(list.getContentAsByteArray()).path("items").get(0);
        assertThat(item.path("addedPrice").asLong()).isEqualTo(200000);
        assertThat(item.path("currentPrice").asLong()).isEqualTo(240000);
        String past = "{\"kind\":\"LODGING\",\"selection\":" + selection()
                .replace(from.toString(), from.minusDays(60).toString())
                .replace(to.toString(), to.minusDays(60).toString()) + "}";
        var replaced = cart(put(path).header("Authorization", auth).contentType("application/json").content(past), 200);
        assertThat(json.readTree(replaced.getContentAsByteArray()).path("past").asBoolean()).isTrue();
        var rejected = cart(post(path + "/start").header("Authorization", auth), 409);
        assertThat(json.readTree(rejected.getContentAsByteArray()).path("code").asString()).isEqualTo("ITEM_IN_PAST");
        var rejectedChange = cart(put(path).header("Authorization", auth).contentType("application/json").content(draft), 409);
        assertThat(json.readTree(rejectedChange.getContentAsByteArray()).path("code").asString()).isEqualTo("ITEM_IN_PAST");
        var unchanged = cart(get("/cart/items").header("Authorization", auth), 200);
        assertThat(json.readTree(unchanged.getContentAsByteArray()).path("items").get(0).path("selection").path("checkIn").asString())
                .isEqualTo(from.minusDays(60).toString());
        cart(delete(path).header("Authorization", auth), 204);
    }

    @Test
    void preservesAStartedReservationWhenTheDatesOrGuestCountAreEdited() throws Exception {
        String auth = token();
        String draft = "{\"kind\":\"LODGING\",\"selection\":" + selection() + "}";
        var added = cart(post("/cart/items").header("Authorization", auth).contentType("application/json").content(draft), 201);
        String path = "/cart/items/" + json.readTree(added.getContentAsByteArray()).path("id").asString();
        var started = cart(post(path + "/start").header("Authorization", auth), 200);
        String id = json.readTree(started.getContentAsByteArray()).path("reservationId").asString();

        var edits = java.util.List.of(draft.replace(from.toString(), from.plusDays(1).toString()),
                draft.replace("\"guests\":2", "\"guests\":1"));
        for (String edit : edits) {
            var rejected = cart(put(path).header("Authorization", auth).contentType("application/json").content(edit), 409);
            assertThat(json.readTree(rejected.getContentAsByteArray()).path("code").asString()).isEqualTo("BOOKING_IN_PROGRESS");
        }
        jdbc.sql("""
                UPDATE lodging.reservation SET status='CONFIRMING', payment_key='check',
                    confirming_since=now(), payment_check_after=now()+interval '1 day' WHERE id=:id
                """).param("id", id).update();
        for (String edit : edits) {
            var rejected = cart(put(path).header("Authorization", auth).contentType("application/json").content(edit), 409);
            assertThat(json.readTree(rejected.getContentAsByteArray()).path("code").asString()).isEqualTo("BOOKING_IN_PROGRESS");
        }
        var retry = cart(post(path + "/start").header("Authorization", auth), 200);
        assertThat(json.readTree(retry.getContentAsByteArray()).path("reservationId").asString()).isEqualTo(id);
        var list = cart(get("/cart/items").header("Authorization", auth), 200);
        var current = json.readTree(list.getContentAsByteArray()).path("items").get(0).path("selection");
        assertThat(current.path("checkIn").asString()).isEqualTo(from.toString());
        assertThat(current.path("guests").asInt()).isEqualTo(2);
        assertThat(held()).containsExactly(1, 1);
    }

    private org.springframework.mock.web.MockHttpServletResponse cart(MockHttpServletRequestBuilder request, int status)
            throws Exception {
        return cartResponse(mvc, request, status);
    }

    static org.springframework.mock.web.MockHttpServletResponse cartResponse(MockMvc mvc,
            MockHttpServletRequestBuilder request, int status) throws Exception {
        var exchange = mvc.perform(request).andReturn();
        var response = exchange.getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(status);
        var message = SimpleResponse.Builder.status(status).withContentType(response.getContentType())
                .withBody(response.getContentAsByteArray()).build();
        var inbound = exchange.getRequest();
        assertThat(CART.validateResponse(inbound.getRequestURI(), Request.Method.valueOf(inbound.getMethod()), message)
                .getMessages()).isEmpty();
        return response;
    }

    String token() throws Exception {
        var response = mvc.perform(post("/member/auth/trial")).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(201);
        return "Bearer " + json.readTree(response.getContentAsByteArray()).path("accessToken").asString();
    }

    String selection() {
        return """
                {"lodgingId":"%s","roomId":"%s","checkIn":"%s","checkOut":"%s","guests":2}
                """.formatted(lodging, room, from, to).strip();
    }

    org.springframework.mock.web.MockHttpServletResponse hold(String auth) throws Exception {
        return mvc.perform(post("/lodging/reservations").header("Authorization", auth)
                .contentType("application/json").content(selection())).andReturn().getResponse();
    }

    private java.util.List<Integer> held() {
        return jdbc.sql("SELECT held FROM lodging.room_inventory WHERE room_type_id=:room ORDER BY date")
                .param("room", room).query(Integer.class).list();
    }
}
