package dev.tourist.booking.lodging;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.lodging.api.ReviewReservations;
import dev.tourist.lodging.api.ReviewReservations.Stay;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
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
@Import({LodgingContractTest.TestClock.class, LodgingReviewContractTest.ReservationFixture.class})
@Transactional
class LodgingReviewContractTest extends PostgresIntegrationTest {
    @Autowired private WebApplicationContext context;
    @Autowired private JdbcClient jdbc;
    @Autowired private JsonMapper json;
    @Autowired private TestReservations reservations;
    private MockMvc mvc;
    private long lodging;
    private String reviews;

    @AfterAll
    static void coversReviewContract() {
        expectContractCoverage("/lodging/properties/{lodgingId}/reviews");
    }

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        reservations.stays.clear();
        lodging = jdbc.sql("""
                INSERT INTO lodging.lodging (source, source_id, name, type, lat, lng)
                VALUES ('test', 'reviews', '리뷰 숙소', '호텔', 35.159, 129.16) RETURNING id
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
                        {"reservationId":"R-1","rating":5,"comment":"위치가 좋았어요."}
                        """), 401).andExpect(jsonPath("$.code").value("INVALID_TOKEN"));
    }

    @Test
    void rejectsReviewCreationForAnUnknownProperty() throws Exception {
        Member member = trial();
        checkResponse(mvc, post("/lodging/properties/" + Long.MAX_VALUE + "/reviews")
                .header("Authorization", "Bearer " + member.token())
                .contentType("application/json")
                .content("""
                        {"reservationId":"R-1","rating":5,"comment":"위치가 좋았어요."}
                        """), 404)
                .andExpect(jsonPath("$.code").value("LODGING_NOT_FOUND"));
    }

    @Test
    void requiresACompletedConfirmedStayForTheAuthenticatedAccountAndProperty() throws Exception {
        Member member = trial();
        Member someoneElse = trial();
        LocalDate yesterday = LocalDate.of(2026, 11, 29);
        reservations.stays.put("R-WRONG-ACCOUNT", new Stay(someoneElse.id(), lodging, yesterday, true));
        reservations.stays.put("R-WRONG-PROPERTY", new Stay(member.id(), lodging + 1, yesterday, true));
        reservations.stays.put("R-TODAY", new Stay(member.id(), lodging, yesterday.plusDays(1), true));
        reservations.stays.put("R-FUTURE", new Stay(member.id(), lodging, yesterday.plusDays(2), true));
        reservations.stays.put("R-UNCONFIRMED", new Stay(member.id(), lodging, yesterday, false));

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
        reservations.stays.put("R-1", new Stay(member.id(), lodging, yesterday, true));
        reservations.stays.put("R-2", new Stay(member.id(), lodging, yesterday, true));
        jdbc.sql("""
                INSERT INTO lodging.review (id, lodging_id, author, body, generated, created_at, rating)
                VALUES (:id, :lodging, 'Tourist 데모', '공개 지도에 표시된 숙소입니다.', true, '2026-11-25T00:00Z', 1)
                """).param("id", UUID.randomUUID()).param("lodging", lodging).update();
        checkResponse(mvc, get(reviews), 200)
                .andExpect(jsonPath("$.items[0].source").value("GENERATED"))
                .andExpect(jsonPath("$.summary.count").value(0))
                .andExpect(jsonPath("$.summary.average").isEmpty());

        checkResponse(mvc, draft(member, "R-1", 5, "다시 가고 싶어요."), 201)
                .andExpect(jsonPath("$.source").value("MEMBER"))
                .andExpect(jsonPath("$.author").value(member.name()))
                .andExpect(jsonPath("$.rating").value(5))
                .andExpect(jsonPath("$.comment").value("다시 가고 싶어요."))
                .andExpect(jsonPath("$.createdAt").value("2026-11-30T10:00:00Z"));
        checkResponse(mvc, draft(member, "R-1", 3, "중복 예약"), 409)
                .andExpect(jsonPath("$.code").value("REVIEW_EXISTS"));
        checkResponse(mvc, draft(member, "R-2", 4, "다른 예약"), 409)
                .andExpect(jsonPath("$.code").value("REVIEW_EXISTS"));

        Member other = trial();
        reservations.stays.put("R-3", new Stay(other.id(), lodging, yesterday, true));
        checkResponse(mvc, draft(other, "R-3", 3, "편리한 위치였어요."), 201);

        checkResponse(mvc, get(reviews), 200)
                .andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.items[0].source").value("MEMBER"))
                .andExpect(jsonPath("$.items[2].source").value("GENERATED"))
                .andExpect(jsonPath("$.summary.count").value(2))
                .andExpect(jsonPath("$.summary.average").value(4.0));
    }

    @Test
    void rejectsMalformedReviewBodies() throws Exception {
        Member member = trial();
        for (String body : new String[]{"{}", """
                {"reservationId":"R-1","rating":4.0,"comment":"감상"}
                """, """
                {"reservationId":"R-1","rating":4,"comment":"감상","author":"가짜"}
                """, "{"}) {
            checkResponse(mvc, post(reviews).header("Authorization", "Bearer " + member.token())
                    .contentType("application/json").content(body), 400)
                    .andExpect(jsonPath("$.code").value("INVALID_REVIEW"));
        }
        checkResponse(mvc, draft(member, "R-1", 6, "평점은 1에서 5까지"), 400);
        checkResponse(mvc, draft(member, "R-1", 4, "한".repeat(1001)), 400);
        checkResponse(mvc, draft(member, "R-1", 4, "a\u0000b"), 400);
        checkResponse(mvc, draft(member, "R-1", 4, " "), 400);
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

    @TestConfiguration
    static class ReservationFixture {
        @Bean
        TestReservations testReservations() {
            return new TestReservations();
        }
    }

    static final class TestReservations implements ReviewReservations {
        private final Map<String, Stay> stays = new HashMap<>();

        @Override
        public Optional<Stay> findForReview(String reservationId) {
            return Optional.ofNullable(stays.get(reservationId));
        }
    }
}
