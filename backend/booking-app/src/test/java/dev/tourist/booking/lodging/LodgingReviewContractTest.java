package dev.tourist.booking.lodging;

import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;

import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;

import static dev.tourist.booking.lodging.LodgingContractTest.checkResponse;
import static dev.tourist.booking.lodging.LodgingContractTest.expectContractCoverage;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = BookingApplication.class)
@Import(LodgingContractTest.TestClock.class)
@Transactional
class LodgingReviewContractTest extends PostgresIntegrationTest {
    @Autowired private WebApplicationContext context;
    @Autowired private JdbcClient jdbc;
    @Autowired private JsonMapper json;
    private MockMvc mvc;
    private long lodging;
    private long otherLodging;
    private String reviews;

    @AfterAll
    static void coversReviewContract() {
        expectContractCoverage("/lodging/properties/{lodgingId}/reviews");
    }

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        lodging = jdbc.sql("""
                INSERT INTO lodging.lodging (source, source_id, name, type, lat, lng)
                VALUES ('test', 'reviews', '리뷰 숙소', '호텔', 35.159, 129.16) RETURNING id
                """).query(Long.class).single();
        otherLodging = jdbc.sql("""
                INSERT INTO lodging.lodging(source,source_id,name,type,lat,lng)
                VALUES ('test','other-reviews','다른 숙소','호텔',35.159,129.16) RETURNING id
                """).query(Long.class).single();
        reviews = "/lodging/properties/" + lodging + "/reviews";
    }

    @Test
    void listsAnEmptySummaryAndReturnsNotFoundForUnknownProperties() throws Exception {
        checkResponse(mvc, get(reviews), 200)
                .andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.summary.count").value(0))
                .andExpect(jsonPath("$.summary.average").hasJsonPath())
                .andExpect(jsonPath("$.summary.average").isEmpty());
        checkResponse(mvc, get("/lodging/properties/unknown/reviews"), 404)
                .andExpect(jsonPath("$.code").value("LODGING_NOT_FOUND"));
    }

    @Test
    void rejectsMissingBearer() throws Exception {
        checkResponse(mvc, post(reviews).contentType("application/json")
                .content("""
                        {"reservationId":"R-REVIEW-1","rating":5,"comment":"위치가 좋았어요."}
                        """), 401).andExpect(jsonPath("$.code").value("INVALID_TOKEN"));
    }

    @Test
    void rejectsReviewCreationForAnUnknownProperty() throws Exception {
        Member member = trial();
        checkResponse(mvc, post("/lodging/properties/" + Long.MAX_VALUE + "/reviews")
                .header("Authorization", "Bearer " + member.token())
                .contentType("application/json")
                .content("""
                        {"reservationId":"R-REVIEW-1","rating":5,"comment":"위치가 좋았어요."}
                        """), 404)
                .andExpect(jsonPath("$.code").value("LODGING_NOT_FOUND"));
    }

    @Test
    void requiresACompletedConfirmedStayForTheAuthenticatedAccountAndProperty() throws Exception {
        Member member = trial();
        Member someoneElse = trial();
        LocalDate yesterday = LocalDate.of(2026, 11, 29);
        reservation("R-WRONG-ACCOUNT", someoneElse.id(), lodging, yesterday, true);
        reservation("R-WRONG-PROPERTY", member.id(), otherLodging, yesterday, true);
        reservation("R-TODAY", member.id(), lodging, yesterday.plusDays(1), true);
        reservation("R-FUTURE", member.id(), lodging, yesterday.plusDays(2), true);
        reservation("R-UNCONFIRMED", member.id(), lodging, yesterday, false);

        for (String id : new String[]{"R-WRONG-ACCOUNT", "R-WRONG-PROPERTY", "R-TODAY", "R-FUTURE",
                "R-UNCONFIRMED", "R-UNKNOWN"}) {
            checkResponse(mvc, draft(member, id, 5, "위치가 좋았어요."), 403)
                    .andExpect(jsonPath("$.code").value("COMPLETED_STAY_REQUIRED"));
        }
        checkResponse(mvc, get(reviews), 200).andExpect(jsonPath("$.summary.count").value(0));
    }

    @Test
    void savesOneReviewPerAccountAndPropertyAndSummarizesOnlyMembers() throws Exception {
        Member member = trial();
        LocalDate yesterday = LocalDate.of(2026, 11, 29);
        reservation("R-REVIEW-1", member.id(), lodging, yesterday, true);
        reservation("R-REVIEW-2", member.id(), lodging, yesterday, true);
        jdbc.sql("""
                INSERT INTO lodging.review (id, lodging_id, author, body, generated, created_at, rating)
                VALUES (:id, :lodging, 'Tourist 데모', '공개 지도에 표시된 숙소입니다.', true, '2026-11-25T00:00Z', 1)
                """).param("id", UUID.randomUUID()).param("lodging", lodging).update();
        checkResponse(mvc, get(reviews), 200)
                .andExpect(jsonPath("$.items[0].source").value("GENERATED"))
                .andExpect(jsonPath("$.summary.count").value(0))
                .andExpect(jsonPath("$.summary.average").isEmpty());

        checkResponse(mvc, draft(member, "R-REVIEW-1", 5, "다시 가고 싶어요."), 201)
                .andExpect(jsonPath("$.source").value("MEMBER"))
                .andExpect(jsonPath("$.author").value(member.name()))
                .andExpect(jsonPath("$.rating").value(5))
                .andExpect(jsonPath("$.comment").value("다시 가고 싶어요."))
                .andExpect(jsonPath("$.createdAt").value("2026-11-30T10:00:00Z"));
        checkResponse(mvc, draft(member, "R-REVIEW-1", 3, "중복 예약"), 409)
                .andExpect(jsonPath("$.code").value("REVIEW_EXISTS"));
        checkResponse(mvc, draft(member, "R-REVIEW-2", 4, "다른 예약"), 409)
                .andExpect(jsonPath("$.code").value("REVIEW_EXISTS"));

        Member other = trial();
        reservation("R-REVIEW-3", other.id(), lodging, yesterday, true);
        checkResponse(mvc, draft(other, "R-REVIEW-3", 3, "편리한 위치였어요."), 201);

        checkResponse(mvc, get(reviews), 200)
                .andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.items[0].source").value("MEMBER"))
                .andExpect(jsonPath("$.items[2].source").value("GENERATED"))
                .andExpect(jsonPath("$.summary.count").value(2))
                .andExpect(jsonPath("$.summary.average").value(4.0));
    }

    @Test
    void limitsTheLatestReviewsWhileKeepingOlderMemberRatingsInTheSummary() throws Exception {
        Member member = trial();
        reservation("R-OLDER-REVIEW", member.id(), lodging, LocalDate.of(2026, 11, 29), true);
        checkResponse(mvc, draft(member, "R-OLDER-REVIEW", 5, "이전 이용 후기"), 201);
        jdbc.sql("""
                INSERT INTO lodging.review (id, lodging_id, author, body, generated, created_at, rating)
                SELECT gen_random_uuid(), :lodging, 'Tourist 데모', '공개 데이터 기반 숙소 정보', true,
                    '2026-12-01T00:00Z'::timestamptz + i * interval '1 second', 4
                FROM generate_series(1, 101) i
                """).param("lodging", lodging).update();
        checkResponse(mvc, get(reviews), 200)
                .andExpect(jsonPath("$.items.length()").value(100))
                .andExpect(jsonPath("$.items[0].createdAt").value("2026-12-01T00:01:41Z"))
                .andExpect(jsonPath("$.summary.count").value(1))
                .andExpect(jsonPath("$.summary.average").value(5));
    }

    @Test
    void rejectsMalformedReviewBodies() throws Exception {
        Member member = trial();
        for (String body : new String[]{"{}", """
                {"reservationId":"R-REVIEW-1","rating":4.0,"comment":"감상"}
                """, """
                {"reservationId":"R-REVIEW-1","rating":4,"comment":"감상","author":"가짜"}
                """, "{"}) {
            checkResponse(mvc, post(reviews).header("Authorization", "Bearer " + member.token())
                    .contentType("application/json").content(body), 400)
                    .andExpect(jsonPath("$.code").value("INVALID_REVIEW"));
        }
        checkResponse(mvc, draft(member, "R-REVIEW-1", 6, "평점은 1에서 5까지"), 400);
        checkResponse(mvc, draft(member, "R-REVIEW-1", 4, "한".repeat(1001)), 400);
        checkResponse(mvc, draft(member, "R-REVIEW-1", 4, "a\u0000b"), 400);
        checkResponse(mvc, draft(member, "R-REVIEW-1", 4, " "), 400);
    }

    private Member trial() throws Exception {
        var response = mvc.perform(post("/member/auth/trial")).andExpect(status().isCreated()).andReturn();
        var body = json.readTree(response.getResponse().getContentAsByteArray());
        return new Member(UUID.fromString(body.path("member").path("id").asString()),
                body.path("member").path("displayName").asString(), body.path("accessToken").asString());
    }

    private MockHttpServletRequestBuilder draft(Member member, String reservation, int rating, String comment) {
        return post(reviews).header("Authorization", "Bearer " + member.token())
                .contentType("application/json").content(json.writeValueAsString(Map.of("reservationId", reservation,
                        "rating", rating, "comment", comment)));
    }

    private record Member(UUID id, String name, String token) {
    }

    private void reservation(String id, UUID account, long property, LocalDate checkOut, boolean confirmed) {
        long room = jdbc.sql("""
                INSERT INTO lodging.room_type(lodging_id,code,name,capacity,base_rate)
                VALUES(:property,:id,'트윈',2,100000) RETURNING id
                """).param("property", property).param("id", id).query(Long.class).single();
        jdbc.sql("""
                INSERT INTO lodging.reservation(id,account_id,lodging_id,room_type_id,check_in,check_out,guests,amount,
                    status,hold_expires_at,payment_key,paid_at,created_at,updated_at)
                VALUES(:id,:account,:property,:room,:arrival,:departure,2,100000,:status,
                    '2026-11-27T03:10:00Z',:payment,:paid,'2026-11-27T03:00:00Z','2026-11-27T03:00:00Z')
                """).param("id", id).param("account", account).param("property", property).param("room", room)
                .param("arrival", checkOut.minusDays(1)).param("departure", checkOut)
                .param("status", confirmed ? "CONFIRMED" : "EXPIRED")
                .param("payment", confirmed ? "test-payment-" + id : null)
                .param("paid", confirmed ? java.time.OffsetDateTime.parse("2026-11-27T03:01:00Z") : null).update();
    }
}
