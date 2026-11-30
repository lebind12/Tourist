package dev.tourist.booking.tour;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;

import static com.atlassian.oai.validator.mockmvc.OpenApiValidationMatchers.openApi;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(classes = BookingApplication.class)
@Import(TourContractTest.TestClock.class)
class TourContractTest extends PostgresIntegrationTest {
    private static final String CONTRACT = Path.of(
            System.getProperty("tourist.contracts.dir", "../contracts"), "tour.yaml").toUri().toString();
    private static final OpenApiInteractionValidator VALIDATOR =
            OpenApiInteractionValidator.createForSpecificationUrl(CONTRACT).build();
    private static final String ATTRACTIONS = "/tour/attractions";

    @Autowired private WebApplicationContext context;
    @Autowired private JdbcClient jdbc;
    private MockMvc mvc;

    @BeforeAll
    static void seed(@Autowired JdbcClient jdbc) {
        jdbc.sql("""
                INSERT INTO member.attraction
                    (id, source, source_id, content_type, name, area_code, sigungu_code, lat, lng, overview)
                VALUES (94001, 'tourapi', 'test-beach', '12', '해운대해수욕장', '26', '350', 35.1587, 129.1604,
                        '<b>해변.</b><br /> &lt;em&gt;다음 문장.&lt;/em&gt;'),
                       (94002, 'tourapi', 'test-village', '12', '감천문화마을', '26', '380', 35.0975, 129.0106, '마을'),
                       (94003, 'tourapi', 'test-park', '12', '해운대 동백섬', '26', '350', 35.1520, 129.1510, '바다를 보는 산책로.'),
                       (94004, 'tourapi', 'test-far', '14', '해운대 문화시설', '26', '350', 35.5110, 129.1510, NULL);
                INSERT INTO member.attraction_theme VALUES (94001, '바다'), (94003, '자연');
                INSERT INTO member.attraction_station (attraction_id, kind, station_source_id, distance_m, station_name)
                VALUES (94001, 'rail', 'NAT014445', 8260, '부산');
                INSERT INTO member.crowd_forecast VALUES
                    (94001, '2026-11-28', 99), (94001, '2026-11-29', 82), (94001, '2026-12-10', 5),
                    (94001, '2026-12-29', 99), (94003, '2026-11-29', 55), (94003, '2026-12-10', 30)
                """).update();
    }

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    void listsNameMatchesWithFiltersAndPagination() throws Exception {
        check(get(ATTRACTIONS).param("q", "해운대").param("area", "26").param("sigungu", "350")
                .param("theme", "바다").param("size", "1"), 200)
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value(94001));
        check(get(ATTRACTIONS).param("q", "%"), 200).andExpect(jsonPath("$.total").value(0));
        check(get(ATTRACTIONS).param("size", "0"), 400);
    }

    @Test
    void rejectsControlCharactersAndOversizedSearchStrings() throws Exception {
        for (String name : new String[]{"q", "area", "sigungu", "theme"}) {
            check(get(ATTRACTIONS).param(name, "a\u0000b"), 400);
            check(get(ATTRACTIONS).param(name, "a\u0085b"), 400);
        }
        check(get(ATTRACTIONS).param("q", "한".repeat(101)), 400);
        check(get(ATTRACTIONS).param("area", "2".repeat(21)), 400);
        check(get(ATTRACTIONS).param("sigungu", "3".repeat(21)), 400);
        check(get(ATTRACTIONS).param("theme", "산".repeat(51)), 400);
        check(get("/tour/recommendations").param("kind", "rising\t"), 400);
    }

    @Test
    void readsDetailsWithNearbyPinsForecastAndStationAndOmitsUnavailableForecast() throws Exception {
        check(get(ATTRACTIONS + "/94001"), 200)
                .andExpect(jsonPath("$.overview").value("해변. 다음 문장."))
                .andExpect(jsonPath("$.crowdForecast.length()").value(2))
                .andExpect(jsonPath("$.crowdForecast[0].date").value("2026-11-29"))
                .andExpect(jsonPath("$.crowdForecast[0].level").value("높음"))
                .andExpect(jsonPath("$.nearbyAttractions.length()").value(1))
                .andExpect(jsonPath("$.nearbyAttractions[0].name").value("해운대 동백섬"))
                .andExpect(jsonPath("$.nearbyAttractions[0].description").value("바다를 보는 산책로."))
                .andExpect(jsonPath("$.nearestStations[0].sourceId").value("NAT014445"))
                .andExpect(jsonPath("$.nearestStations[0].name").value("부산"));
        check(get(ATTRACTIONS + "/94002"), 200).andExpect(jsonPath("$.crowdForecast").doesNotHaveJsonPath());
        check(get(ATTRACTIONS + "/94099"), 404);
    }

    @Test
    void boundsAndRecommendationsUseTheirTimeWindows() throws Exception {
        check(get(ATTRACTIONS + "/in-bounds").param("minLat", "35.14").param("maxLat", "35.17")
                .param("minLng", "129.14").param("maxLng", "129.18").param("limit", "3"), 200)
                .andExpect(jsonPath("$.items.length()").value(2));
        check(get(ATTRACTIONS + "/in-bounds").param("minLat", "35.17").param("maxLat", "35.14")
                .param("minLng", "129.14").param("maxLng", "129.18"), 400);
        check(get(ATTRACTIONS + "/in-bounds").param("minLat", "35.14").param("maxLat", "35.165")
                .param("minLng", "129.135").param("maxLng", "129.167").param("limit", "1"), 200)
                .andExpect(jsonPath("$.items[0].id").value(94003));
        check(get("/tour/recommendations").param("kind", "rising"), 200)
                .andExpect(jsonPath("$.items[0].id").value(94001))
                .andExpect(jsonPath("$.items[0].averageRate").value(82.0));
        check(get("/tour/recommendations").param("kind", "quiet"), 200)
                .andExpect(jsonPath("$.items[0].id").value(94003))
                .andExpect(jsonPath("$.items.length()").value(2));
        check(get("/tour/recommendations").param("kind", "popular"), 400);
    }

    @Test
    @Transactional
    void samplesOccupiedCellsBeforeReturningExtraPinsFromDenseCells() throws Exception {
        jdbc.sql("""
                INSERT INTO member.attraction (id, source, source_id, content_type, name, lat, lng)
                VALUES (94005, 'tourapi', 'test-seoul', '12', '서울', 37.55, 126.98),
                       (94006, 'tourapi', 'test-jeonju', '12', '전주', 35.82, 127.15),
                       (94007, 'tourapi', 'test-center-duplicate', '12', '전주 같은 좌표', 35.82, 127.15),
                       (94008, 'tourapi', 'test-center-neighbor', '12', '전주 인근', 35.84, 127.16)
                """).update();

        check(nationalBounds(), 200).andExpect(jsonPath("$.items[0].id").value(94006))
                .andExpect(jsonPath("$.items[1].id").value(94007));

        var distributed = check(nationalBounds().param("selection", "distributed"), 200)
                .andExpect(jsonPath("$.items[*].id").value(containsInAnyOrder(
                        94001, 94004, 94005, 94006)))
                .andExpect(jsonPath("$.items[?(@.id == 94005)].lat").value(contains(37.55)))
                .andExpect(jsonPath("$.items[?(@.id == 94006)].lng").value(contains(127.15)))
                .andReturn().getResponse().getContentAsString();
        check(nationalBounds().param("selection", "distributed"), 200).andExpect(content().string(distributed));
        check(nationalBounds(8).param("selection", "distributed"), 200)
                .andExpect(jsonPath("$.items[*].id").value(containsInAnyOrder(
                        94001, 94002, 94003, 94004, 94005, 94006, 94007, 94008)))
                .andExpect(jsonPath("$.items[?(@.id == 94006 || @.id == 94007 || @.id == 94008)].id")
                        .value(contains(94006, 94008, 94007)));
        check(nationalBounds().param("selection", "random"), 400);
    }

    @Test
    @Transactional
    void samplesDifferentPartsOfARegionalViewportBeforeRepeatingItsCenter() throws Exception {
        jdbc.sql("""
                INSERT INTO member.attraction (id, source, source_id, content_type, name, lat, lng)
                VALUES (94009, 'tourapi', 'test-west', '12', '서쪽 끝', 35.21, 129.008),
                       (94010, 'tourapi', 'test-east', '12', '동쪽 끝', 35.21, 129.209),
                       (94011, 'tourapi', 'test-center-one', '12', '중앙', 35.21, 129.108),
                       (94012, 'tourapi', 'test-center-two', '12', '중앙 같은 좌표', 35.21, 129.108),
                       (94013, 'tourapi', 'test-outside', '12', '범위 밖', 35.21, 129.218)
                """).update();

        check(get(ATTRACTIONS + "/in-bounds").param("minLat", "35.20").param("maxLat", "35.22")
                .param("minLng", "129.008").param("maxLng", "129.209")
                .param("limit", "3").param("selection", "viewport"), 200)
                .andExpect(jsonPath("$.items[*].id").value(containsInAnyOrder(94009, 94010, 94011)))
                .andExpect(jsonPath("$.items[?(@.id == 94009)].lng").value(contains(129.008)))
                .andExpect(jsonPath("$.items[?(@.id == 94010)].lng").value(contains(129.209)));

        check(get(ATTRACTIONS + "/in-bounds").param("minLat", "34.1").param("maxLat", "34.2")
                .param("minLng", "130.1").param("maxLng", "130.2").param("selection", "viewport"), 200)
                .andExpect(jsonPath("$.items").isEmpty());
    }

    private MockHttpServletRequestBuilder nationalBounds() {
        return nationalBounds(4);
    }

    private MockHttpServletRequestBuilder nationalBounds(int limit) {
        return get(ATTRACTIONS + "/in-bounds").param("minLat", "33").param("maxLat", "38.64")
                .param("minLng", "124").param("maxLng", "130.3").param("limit", Integer.toString(limit));
    }

    @Test
    @Transactional
    void servesThePackagedTourSnapshotFromPostgres() throws Exception {
        Path sample = Path.of(System.getProperty("tourist.sample.dir"));
        jdbc.sql("DELETE FROM member.attraction WHERE id BETWEEN 94001 AND 94004").update();
        jdbc.sql("""
                INSERT INTO member.attraction
                    (source, source_id, name, content_type, lat, lng, area_code, sigungu_code, address, image_url, overview)
                SELECT source, source_id, name, content_type, lat, lng, area_code, sigungu_code, address, image_url, overview
                FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS a
                    (source text, source_id text, name text, content_type text, lat numeric, lng numeric,
                     area_code text, sigungu_code text, address text, image_url text, overview text)
                """).param("rows", jsonRows(sample.resolve("attractions.jsonl"))).update();
        jdbc.sql("""
                INSERT INTO member.crowd_forecast (attraction_id, date, rate)
                SELECT a.id, f.date, f.rate
                FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS f (source_id text, date date, rate numeric)
                JOIN member.attraction a ON a.source = 'tourapi' AND a.source_id = f.source_id
                """).param("rows", jsonRows(sample.resolve("crowd_forecast.jsonl"))).update();
        long beach = jdbc.sql("SELECT id FROM member.attraction WHERE source_id = '126081'")
                .query(Long.class).single();
        long village = jdbc.sql("SELECT id FROM member.attraction WHERE source_id = '1997221'")
                .query(Long.class).single();
        check(get(ATTRACTIONS + "/" + beach), 200)
                .andExpect(jsonPath("$.name").value("해운대해수욕장"))
                .andExpect(jsonPath("$.crowdForecast.length()").value(29))
                .andExpect(jsonPath("$.nearbyAttractions[0].name").value("씨라이프부산아쿠아리움"));
        check(get(ATTRACTIONS + "/" + village), 200)
                .andExpect(jsonPath("$.name").value("부산 감천문화마을"))
                .andExpect(jsonPath("$.crowdForecast").doesNotHaveJsonPath());
    }

    private static String jsonRows(Path file) throws Exception {
        return "[" + String.join(",", Files.readAllLines(file)) + "]";
    }

    private ResultActions check(MockHttpServletRequestBuilder request, int statusCode) throws Exception {
        ResultActions result = mvc.perform(request).andExpect(status().is(statusCode));
        if (statusCode == 200 || statusCode == 404) {
            result.andExpect(openApi().isValid(CONTRACT));
        } else {
            // Requests that violate parameter constraints still have a valid Problem response.
            result.andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(exchange -> {
                        var response = exchange.getResponse();
                        var body = SimpleResponse.Builder.status(statusCode)
                                .withContentType(response.getContentType())
                                .withBody(response.getContentAsByteArray()).build();
                        var report = VALIDATOR.validateResponse(exchange.getRequest().getRequestURI(),
                                Request.Method.GET, body);
                        assertThat(report.getMessages()).isEmpty();
                    });
        }
        return result;
    }

    @TestConfiguration
    static class TestClock {
        @Bean
        @Primary
        Clock tourClock() {
            return Clock.fixed(Instant.parse("2026-11-28T16:00:00Z"), ZoneOffset.UTC);
        }
    }
}
