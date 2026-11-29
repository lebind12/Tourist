package dev.tourist.booking.lodging;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import io.swagger.v3.parser.OpenAPIV3Parser;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.HandlerMapping;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(classes = BookingApplication.class)
@Import(LodgingContractTest.TestClock.class)
@Transactional
class LodgingContractTest extends PostgresIntegrationTest {
    private static final String PROPERTIES = "/lodging/properties";
    private static final String BOUNDS = "129.13,35.14,129.18,35.18";
    private static final String CONTRACT = Path.of(System.getProperty("tourist.contracts.dir"), "lodging.yaml")
            .toUri().toString();
    private static final OpenApiInteractionValidator VALIDATOR =
            OpenApiInteractionValidator.createForSpecificationUrl(CONTRACT).build();
    private static final Set<ResponseCase> EXERCISED = ConcurrentHashMap.newKeySet();

    @Autowired private WebApplicationContext context;
    @Autowired private JdbcClient jdbc;
    private MockMvc mvc;
    private long petHotel;
    private long grandHotel;
    private long nearbyRoom;
    private long beach;
    private long soldOutRoom;
    private long twinRoom;

    @AfterAll
    static void coversCatalogContract() {
        expectContractCoverage(PROPERTIES, PROPERTIES + "/{lodgingId}", "/lodging/alternatives");
    }

    @BeforeEach
    void seedSample() throws Exception {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        jdbc.sql("""
                INSERT INTO member.attraction
                    (source, source_id, name, content_type, lat, lng, area_code, sigungu_code)
                SELECT source, source_id, name, content_type, lat, lng, area_code, sigungu_code
                FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS a
                    (source text, source_id text, name text, content_type text, lat numeric, lng numeric,
                     area_code text, sigungu_code text)
                WHERE source_id = '126081'
                """).param("rows", sample("attractions")).update();
        beach = id("SELECT id FROM member.attraction WHERE source_id = '126081' AND source = 'tourapi'");
        jdbc.sql("""
                INSERT INTO lodging.lodging
                    (source, source_id, name, type, address, lat, lng, image_url, area_code, sigungu_code)
                SELECT source, source_id, name, type, address, lat, lng, image_url, area_code, sigungu_code
                FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS a
                    (source text, source_id text, name text, type text, address text, lat numeric, lng numeric,
                     image_url text, area_code text, sigungu_code text)
                """).param("rows", sample("lodgings")).update();
        jdbc.sql("""
                UPDATE lodging.lodging l
                SET checkin_time = d.checkin_time, checkout_time = d.checkout_time,
                    facilities = d.facilities, parking = d.parking, overview = d.overview, image_urls = d.image_urls
                FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS d
                    (source text, source_id text, checkin_time time, checkout_time time, facilities text[],
                     parking text, overview text, image_urls text[])
                WHERE l.source = d.source AND l.source_id = d.source_id
                """).param("rows", sample("lodging_details")).update();
        petHotel = id("SELECT id FROM lodging.lodging WHERE source_id = '2754601'");
        grandHotel = id("SELECT id FROM lodging.lodging WHERE source_id = '2818890'");
        soldOutRoom = addRoom(petHotel, "basic", 2, 90_000);
        twinRoom = addRoom(petHotel, "twin", 3, 95_000);
        nearbyRoom = addRoom(grandHotel, "basic", 3, 110_000);
        jdbc.sql("""
                INSERT INTO lodging.room_rate (room_type_id, date, rate) VALUES
                    (:sold, '2026-12-01', 90000), (:sold, '2026-12-02', 90000), (:sold, '2026-12-03', 90000),
                    (:twin, '2026-12-01', 96000), (:twin, '2026-12-02', 100000),
                    (:near, '2026-12-01', 100000), (:near, '2026-12-02', 110000);
                INSERT INTO lodging.room_inventory (room_type_id, date, total, held, sold)
                SELECT room_type_id, date, 1, 0,
                    CASE WHEN room_type_id = :sold AND date = '2026-12-01' THEN 1 ELSE 0 END
                FROM lodging.room_rate WHERE room_type_id IN (:sold, :twin, :near)
                """).param("sold", soldOutRoom).param("twin", twinRoom).param("near", nearbyRoom).update();
    }

    @Test
    void searchesTheSampleByAttractionOrViewportWithStablePages() throws Exception {
        check(get(PROPERTIES).param("attractionId", String.valueOf(beach))
                .param("sort", "PRICE_ASC").param("limit", "1"), 200)
                .andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.items[0].id").value(String.valueOf(petHotel)))
                .andExpect(jsonPath("$.items[0].distanceMeters").isNumber())
                .andExpect(jsonPath("$.items[0].nightlyPrice").value(90000))
                .andExpect(jsonPath("$.items[0].totalPrice").isEmpty());
        check(get(PROPERTIES).param("bounds", BOUNDS).param("type", "HOTEL"), 200)
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value(String.valueOf(grandHotel)));
        check(get(PROPERTIES).param("bounds", BOUNDS).param("page", "2").param("limit", "1")
                .param("sort", "PRICE_DESC"), 200)
                .andExpect(jsonPath("$.items[0].id").value(String.valueOf(petHotel)));
        check(get(PROPERTIES).param("bounds", BOUNDS).param("page", "3").param("limit", "1"), 200)
                .andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.items").isEmpty());
        check(get(PROPERTIES).param("bounds", BOUNDS).param("maxDistanceMeters", "1"), 200)
                .andExpect(jsonPath("$.total").value(0));
    }

    @Test
    void requiresAvailableInventoryAndRatesForEveryNightAndFiltersNightlyPrice() throws Exception {
        check(dates(get(PROPERTIES).param("bounds", BOUNDS).param("maxNightlyPrice", "100000")
                .param("minNightlyPrice", "97000")), 200)
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value(String.valueOf(petHotel)))
                .andExpect(jsonPath("$.items[0].nightlyPrice").value(98000))
                .andExpect(jsonPath("$.items[0].totalPrice").value(196000))
                .andExpect(jsonPath("$.items[0].nights").value(2));
        check(dates(get(PROPERTIES).param("bounds", BOUNDS).param("guests", "4")), 200)
                .andExpect(jsonPath("$.total").value(0));
        jdbc.sql("DELETE FROM lodging.room_inventory WHERE room_type_id = :id AND date = '2026-12-02'")
                .param("id", twinRoom).update();
        check(dates(get(PROPERTIES).param("bounds", BOUNDS)), 200)
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value(String.valueOf(grandHotel)));
    }

    @Test
    void detailIncludesDistanceOnlyWithAKnownAttraction() throws Exception {
        String path = PROPERTIES + "/" + petHotel;
        check(get(path).param("attractionId", String.valueOf(beach)), 200)
                .andExpect(jsonPath("$.distanceMeters").value(652));
        check(get(path), 200).andExpect(jsonPath("$.distanceMeters").doesNotHaveJsonPath());
        check(get(path).param("attractionId", "9999999"), 400)
                .andExpect(jsonPath("$.code").value("INVALID_SEARCH"));
        check(get(path).param("guests", "99"), 400)
                .andExpect(jsonPath("$.code").value("INVALID_SEARCH"));
    }

    @Test
    void normalizesWhitespaceInPublicDescriptions() throws Exception {
        jdbc.sql("UPDATE lodging.lodging SET overview = :overview WHERE id = :id")
                .param("overview", "<b>해변</b>\n\t 산책\u2003 코스")
                .param("id", petHotel).update();
        check(get(PROPERTIES + "/" + petHotel), 200)
                .andExpect(jsonPath("$.description").value("해변 산책 코스"));
    }

    @Test
    void acceptsExactlyTwoDegreesButRejectsWiderOrTallerViewports() throws Exception {
        check(get(PROPERTIES).param("bounds", "128.1,34.1,130.1,36.1"), 200);
        check(get(PROPERTIES).param("bounds", "128.1,34.1,130.100001,36.1"), 400)
                .andExpect(jsonPath("$.code").value("INVALID_SEARCH"));
        check(get(PROPERTIES).param("bounds", "128.1,34.1,130.1,36.100001"), 400)
                .andExpect(jsonPath("$.code").value("INVALID_SEARCH"));
    }

    @Test
    void attractionSearchRetainsPropertiesOnTheRoundedRadiusBoundary() throws Exception {
        String attractionId = String.valueOf(beach);
        check(get(PROPERTIES).param("attractionId", attractionId).param("type", "MOTEL")
                .param("maxDistanceMeters", "652"), 200)
                .andExpect(jsonPath("$.items[0].id").value(String.valueOf(petHotel)))
                .andExpect(jsonPath("$.items[0].distanceMeters").value(652));
        check(get(PROPERTIES).param("attractionId", attractionId).param("type", "MOTEL")
                .param("maxDistanceMeters", "651"), 200)
                .andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void readsSampleDetailsAndReturnsOnlyEligibleDatedRooms() throws Exception {
        check(dates(get(PROPERTIES + "/" + petHotel)), 200)
                .andExpect(jsonPath("$.name").value("더펫텔프리미엄스위트"))
                .andExpect(jsonPath("$.photos.length()").value(org.hamcrest.Matchers.greaterThan(1)))
                .andExpect(jsonPath("$.description").isNotEmpty())
                .andExpect(jsonPath("$.facilities[0]").value("카페 / 놀이터 / 수영장 등"))
                .andExpect(jsonPath("$.checkIn.from").value("15:00"))
                .andExpect(jsonPath("$.checkIn.checkOutBy").value("11:00"))
                .andExpect(jsonPath("$.checkIn.parking").value("가능"))
                .andExpect(jsonPath("$.rooms.length()").value(1))
                .andExpect(jsonPath("$.rooms[0].id").value(String.valueOf(twinRoom)))
                .andExpect(jsonPath("$.rooms[0].totalPrice").value(196000));
        check(get(PROPERTIES + "/9999999"), 404).andExpect(jsonPath("$.code").value("LODGING_NOT_FOUND"));
    }

    @Test
    void alternativesPreservePriorityCapacityAndStayLength() throws Exception {
        check(post("/lodging/alternatives").contentType("application/json").content("""
                {"lodgingId":"%s","roomId":"%s","checkIn":"2026-12-01","checkOut":"2026-12-03","guests":2}
                """.formatted(petHotel, soldOutRoom)), 200)
                .andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.items[0].step").value("SAME_PROPERTY"))
                .andExpect(jsonPath("$.items[0].selection.roomId").value(String.valueOf(twinRoom)))
                .andExpect(jsonPath("$.items[1].step").value("NEARBY_PROPERTY"))
                .andExpect(jsonPath("$.items[1].selection.lodgingId").value(String.valueOf(grandHotel)))
                .andExpect(jsonPath("$.items[2].step").value("OTHER_DATE"))
                .andExpect(jsonPath("$.items[2].selection.checkIn").value("2026-12-02"))
                .andExpect(jsonPath("$.items[2].selection.checkOut").value("2026-12-04"))
                .andExpect(jsonPath("$.items[2].totalPrice").value(180000));
    }

    @Test
    void nearbyAlternativeRequiresATotalWithinThirtyPercentOfTheOriginal() throws Exception {
        var request = post("/lodging/alternatives").contentType("application/json").content("""
                {"lodgingId":"%s","roomId":"%s","checkIn":"2026-12-01","checkOut":"2026-12-03","guests":2}
                """.formatted(petHotel, soldOutRoom));
        for (int rate : new int[]{63_000, 117_000}) {
            jdbc.sql("UPDATE lodging.room_rate SET rate = :rate WHERE room_type_id = :id")
                    .param("rate", rate).param("id", nearbyRoom).update();
            check(request, 200).andExpect(jsonPath("$.items[1].step").value("NEARBY_PROPERTY"))
                    .andExpect(jsonPath("$.items[1].totalPrice").value(2 * rate));
        }
        for (int rate : new int[]{62_999, 117_001}) {
            jdbc.sql("UPDATE lodging.room_rate SET rate = :rate WHERE room_type_id = :id")
                    .param("rate", rate).param("id", nearbyRoom).update();
            check(request, 200).andExpect(jsonPath("$.items.length()").value(2))
                    .andExpect(jsonPath("$.items[0].step").value("SAME_PROPERTY"))
                    .andExpect(jsonPath("$.items[1].step").value("OTHER_DATE"));
        }
    }

    @Test
    void filtersUnclassifiedPropertiesAndKeepsMissingPhotosNullable() throws Exception {
        long unclassified = jdbc.sql("""
                INSERT INTO lodging.lodging (source, source_id, name, type, lat, lng)
                VALUES ('test', 'unclassified', '미분류 숙소', '기타', 35.159, 129.16) RETURNING id
                """).query(Long.class).single();
        addRoom(unclassified, "basic", 2, 50_000);
        jdbc.sql("UPDATE lodging.lodging SET image_url = NULL, image_urls = NULL WHERE id = :id")
                .param("id", petHotel).update();
        check(get(PROPERTIES).param("bounds", BOUNDS), 200)
                .andExpect(jsonPath("$.total").value(2));
        check(get(PROPERTIES + "/" + unclassified), 404);
        check(get(PROPERTIES + "/" + petHotel), 200)
                .andExpect(jsonPath("$.photo").hasJsonPath())
                .andExpect(jsonPath("$.photo").isEmpty())
                .andExpect(jsonPath("$.photos").isEmpty());
    }

    @Test
    void validatesSearchScopeAndInputs() throws Exception {
        check(get(PROPERTIES), 400).andExpect(jsonPath("$.code").value("INVALID_SEARCH"));
        check(get(PROPERTIES).param("bounds", BOUNDS).param("attractionId", String.valueOf(beach)), 400);
        check(get(PROPERTIES).param("bounds", "180,-90,-180,90"), 400);
        check(get(PROPERTIES).param("bounds", ".".repeat(100)), 400);
        check(get(PROPERTIES).param("attractionId", "a\u0085b"), 400);
        check(get(PROPERTIES).param("attractionId", "9".repeat(101)), 400);
        check(get(PROPERTIES).param("bounds", BOUNDS).param("checkIn", "2026-12-01"), 400);
        check(get(PROPERTIES).param("bounds", BOUNDS).param("checkIn", "2026-12-01")
                .param("checkOut", "2027-12-01"), 400);
        check(get(PROPERTIES).param("bounds", BOUNDS).param("type", "HOTEL\t"), 400);
        check(get(PROPERTIES).param("bounds", BOUNDS).param("page", "0"), 400);
        check(get(PROPERTIES).param("bounds", BOUNDS).param("limit", "101"), 400);
        check(get(PROPERTIES).param("bounds", BOUNDS).param("minNightlyPrice", "3")
                .param("maxNightlyPrice", "2"), 400);
        check(post("/lodging/alternatives").contentType("application/json").content("{}"), 400)
                .andExpect(jsonPath("$.code").value("INVALID_SELECTION"));
    }

    private long addRoom(long lodging, String code, int capacity, int rate) {
        return jdbc.sql("""
                INSERT INTO lodging.room_type (lodging_id, code, name, capacity, base_rate)
                VALUES (:lodging, :code, :code, :capacity, :rate) RETURNING id
                """).param("lodging", lodging).param("code", code).param("capacity", capacity)
                .param("rate", rate).query(Long.class).single();
    }

    private long id(String sql) {
        return jdbc.sql(sql).query(Long.class).single();
    }

    private static String sample(String name) throws Exception {
        return "[" + String.join(",", Files.readAllLines(Path.of(System.getProperty("tourist.sample.dir"),
                name + ".jsonl"))) + "]";
    }

    private static MockHttpServletRequestBuilder dates(MockHttpServletRequestBuilder request) {
        return request.param("checkIn", "2026-12-01").param("checkOut", "2026-12-03");
    }

    private ResultActions check(MockHttpServletRequestBuilder request, int expected) throws Exception {
        return checkResponse(mvc, request, expected);
    }

    static ResultActions checkResponse(MockMvc mvc, MockHttpServletRequestBuilder request, int expected) throws Exception {
        return mvc.perform(request).andExpect(status().is(expected)).andExpect(exchange -> {
            var response = exchange.getResponse();
            var body = SimpleResponse.Builder.status(response.getStatus()).withContentType(response.getContentType())
                    .withBody(response.getContentAsByteArray()).build();
            var input = exchange.getRequest();
            var report = VALIDATOR.validateResponse(input.getRequestURI(), Request.Method.valueOf(input.getMethod()), body);
            assertThat(report.getMessages()).isEmpty();
            String route = (String) input.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
            EXERCISED.add(new ResponseCase(route, input.getMethod(), Integer.toString(response.getStatus())));
        });
    }

    static void expectContractCoverage(String... routes) {
        var paths = new OpenAPIV3Parser().read(CONTRACT).getPaths();
        var missing = Arrays.stream(routes).flatMap(route -> paths.get(route).readOperationsMap().entrySet()
                .stream().flatMap(operation -> operation.getValue().getResponses().keySet().stream()
                        .map(status -> new ResponseCase(route, operation.getKey().name(), status))))
                .filter(response -> !response.status().equals("429")) // The live servlet filter is tested in LodgingAdmissionTest.
                .filter(response -> !EXERCISED.contains(response))
                .toList();
        assertThat(missing).as("Declared lodging responses without a validated MockMvc exchange").isEmpty();
    }

    private record ResponseCase(String route, String method, String status) {
    }

    @TestConfiguration
    static class TestClock {
        @Bean
        @Primary
        Clock lodgingClock() {
            return Clock.fixed(Instant.parse("2026-11-30T10:00:00Z"), ZoneOffset.UTC);
        }
    }
}
