package dev.tourist.booking.transport;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import io.swagger.v3.parser.OpenAPIV3Parser;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.HandlerMapping;

import static com.atlassian.oai.validator.mockmvc.OpenApiValidationMatchers.openApi;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.endsWith;
import static org.hamcrest.Matchers.greaterThan;
import static org.hamcrest.Matchers.lessThan;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(classes = BookingApplication.class, properties = "spring.datasource.hikari.minimum-idle=0")
@Import(TransportContractTest.TestClock.class)
class TransportContractTest extends PostgresIntegrationTest {
    private static final String CONTRACT = Path.of(
            System.getProperty("tourist.contracts.dir"), "transport.yaml").toUri().toString();
    private static final OpenApiInteractionValidator VALIDATOR =
            OpenApiInteractionValidator.createForSpecificationUrl(CONTRACT).build();
    private static final String MONDAY = "2026-11-30";
    private static final Set<ResponseCase> EXERCISED = ConcurrentHashMap.newKeySet();

    @Autowired private WebApplicationContext context;
    @Autowired private JdbcClient jdbc;
    private MockMvc mvc;

    @AfterAll
    static void coversTransportContract() {
        var missing = new OpenAPIV3Parser().read(CONTRACT).getPaths().entrySet().stream()
                .flatMap(path -> path.getValue().readOperationsMap().entrySet().stream()
                        .flatMap(operation -> operation.getValue().getResponses().keySet().stream()
                                .map(status -> new ResponseCase(path.getKey(), operation.getKey().name(), status))))
                .filter(response -> !EXERCISED.contains(response))
                .toList();
        assertThat(missing).as("Declared transport responses without a validated MockMvc exchange").isEmpty();
    }

    @BeforeAll
    static void loadSample(@Autowired JdbcClient jdbc) throws Exception {
        Path sample = Path.of(System.getProperty("tourist.sample.dir"));
        jdbc.sql("""
                INSERT INTO transport.station (source, kind, source_id, name, city_code, lat, lng)
                SELECT source, kind, source_id, name, city_code, lat, lng
                FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS s
                    (source text, kind text, source_id text, name text, city_code text, lat numeric, lng numeric)
                """).param("rows", jsonRows(sample.resolve("stations.jsonl"))).update();
        jdbc.sql("""
                INSERT INTO transport.timetable
                    (kind, service_type, number, from_station_id, to_station_id, depart_time, arrive_time,
                     base_fare, operating_days)
                SELECT t.kind, t.train_or_bus_type, t.number, f.id, d.id, t.depart_time, t.arrive_time,
                       t.base_fare, t.operating_days
                FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS t
                    (kind text, train_or_bus_type text, number text, from_station text, to_station text,
                     depart_time time, arrive_time time, base_fare int, operating_days smallint[])
                JOIN transport.station f ON f.kind = t.kind AND f.source_id = t.from_station
                JOIN transport.station d ON d.kind = t.kind AND d.source_id = t.to_station
                """).param("rows", jsonRows(sample.resolve("timetables.jsonl"))).update();
        jdbc.sql("""
                INSERT INTO transport.route_shape
                    (kind, from_station_id, to_station_id, geojson, approximate, length_km)
                SELECT f.kind, f.id, d.id, feature->'geometry', (p->>'approximate')::boolean,
                       (p->>'length_km')::numeric
                FROM jsonb_array_elements(CAST(:geojson AS jsonb)->'features') AS feature
                CROSS JOIN LATERAL (SELECT feature->'properties' AS p) AS props
                JOIN transport.station f ON f.kind = p->>'kind' AND f.source_id = p->>'from_station'
                JOIN transport.station d ON d.kind = p->>'kind' AND d.source_id = p->>'to_station'
                """).param("geojson", Files.readString(sample.resolve("route_shapes.geojson"))).update();
        jdbc.sql("""
                INSERT INTO transport.seat_layout VALUES ('TEST_STANDARD', '{}'), ('TEST_FIRST', '{}');
                INSERT INTO transport.car VALUES ('TEST_STANDARD', 1, 'standard'),
                    ('TEST_FIRST', 1, 'standard'), ('TEST_FIRST', 2, 'first');
                INSERT INTO transport.trip (timetable_id, service_date, layout_code)
                SELECT t.id, day, CASE WHEN t.service_type = 'KTX' THEN 'TEST_FIRST' ELSE 'TEST_STANDARD' END
                FROM transport.timetable t CROSS JOIN (VALUES (DATE '2026-11-30'), (DATE '2026-12-01')) AS dates(day)
                WHERE extract(isodow FROM day) = ANY(t.operating_days)
                    AND EXISTS (SELECT 1 FROM transport.station f WHERE f.id=t.from_station_id
                                AND f.source IN ('tago_rail','tago_bus'));
                INSERT INTO transport.seat_inventory (trip_id, car_no, seat_no, class, status)
                SELECT trip.id, car.car_no, seat.number || 'A', car.class,
                       CASE WHEN seat.number = 1 THEN 'held' WHEN seat.number = 2 THEN 'sold' ELSE 'available' END
                FROM transport.trip trip JOIN transport.car car USING (layout_code)
                CROSS JOIN generate_series(1, 4) AS seat(number)
                WHERE trip.layout_code IN ('TEST_STANDARD','TEST_FIRST');
                """).update();
        try (var input = TransportContractTest.class.getResourceAsStream("/transport/t04-seat-layouts.json")) {
            assertThat(input).as("T04 generated seat layouts").isNotNull();
            jdbc.sql("""
                    INSERT INTO transport.seat_layout (code, layout)
                    SELECT key, value FROM jsonb_each(CAST(:layouts AS jsonb))
                    """).param("layouts", new String(input.readAllBytes(), StandardCharsets.UTF_8)).update();
        }
        jdbc.sql("""
                INSERT INTO transport.car (layout_code, car_no, class)
                SELECT layout.code, (car->>'number')::smallint, car->>'class'
                FROM transport.seat_layout layout
                CROSS JOIN LATERAL jsonb_array_elements(layout.layout->'cars') AS car
                WHERE layout.code IN ('KTX8_V1', 'BUS_DELUXE28_V1')
                """).update();
    }

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    @Transactional
    void findsStopsByNameModeAndSourceIdAndCapsResults() throws Exception {
        check(get("/transport/stops").param("q", "서울역").param("mode", "RAIL"), 200)
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(stopId("NAT010000")))
                .andExpect(jsonPath("$.items[0].point[0]").value(126.969468));
        check(get("/transport/stops").param("q", "NAT014445"), 200)
                .andExpect(jsonPath("$.items[0].name").value("부산"));
        check(get("/transport/stops").param("q", "부산").param("mode", "BUS"), 200)
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].mode").value("BUS"));
        check(get("/transport/stops").param("q", "%_"), 200).andExpect(jsonPath("$.items").isEmpty());
        assertProblem(get("/transport/stops").param("q", "서울\u0085"), "INVALID_SEARCH");
        assertProblem(get("/transport/stops").param("mode", "RAIL\t"), "INVALID_SEARCH");
        assertProblem(get("/transport/stops").param("q", "한".repeat(101)), "INVALID_SEARCH");
        jdbc.sql("""
                INSERT INTO transport.station (source, kind, source_id, name, lat, lng)
                SELECT 'contract-test', 'rail', 'limit-' || n, '상한' || n, 37, 127 FROM generate_series(1, 10) n
                """).update();
        check(get("/transport/stops").param("q", "상한"), 200).andExpect(jsonPath("$.items.length()").value(8));
    }

    @Test
    @Transactional
    void usesServiceDayAndKoreanTimeAndReturnsFaresEvenWhenASingleGradeIsSoldOut() throws Exception {
        String trip = tripId("00001", MONDAY);
        jdbc.sql("UPDATE transport.seat_inventory SET status = 'sold' WHERE trip_id = :id AND class = 'first'")
                .param("id", Long.parseLong(trip)).update();
        jdbc.sql("""
                INSERT INTO transport.trip (timetable_id, service_date, layout_code)
                SELECT timetable_id, DATE '2026-12-02', layout_code FROM transport.trip WHERE id = :id
                """).param("id", Long.parseLong(trip)).update();

        check(trips(MONDAY, "2"), 200)
                .andExpect(jsonPath("$.items.length()").value(8))
                .andExpect(jsonPath("$.items[0].id").value(trip))
                .andExpect(jsonPath("$.items[0].departureAt").value("2026-11-30T05:13:00+09:00"))
                .andExpect(jsonPath("$.items[0].arrivalAt").value("2026-11-30T07:50:00+09:00"))
                .andExpect(jsonPath("$.items[0].minutes").value(157))
                .andExpect(jsonPath("$.items[0].grades[0].code").value("STANDARD"))
                .andExpect(jsonPath("$.items[0].grades[0].fare").value(54400))
                .andExpect(jsonPath("$.items[0].grades[0].remaining").value(2))
                .andExpect(jsonPath("$.items[0].grades[1].code").value("FIRST"))
                .andExpect(jsonPath("$.items[0].grades[1].fare").value(70800))
                .andExpect(jsonPath("$.items[0].grades[1].remaining").value(0))
                .andExpect(jsonPath("$.items[2].grades.length()").value(1));
        check(trips("2026-12-02", "2"), 200).andExpect(jsonPath("$.items").isEmpty());
        check(trips(MONDAY, "8"), 200).andExpect(jsonPath("$.items[0].grades[0].remaining").value(2));
        assertProblem(trips("2026-11-29", "2"), "INVALID_SEARCH");
        assertProblem(trips("2027-01-29", "2"), "INVALID_SEARCH");
        assertProblem(trips(MONDAY, "9"), "INVALID_SEARCH");
        assertProblem(trips("2026-02-30", "2"), "INVALID_SEARCH");
        assertProblem(get("/transport/trips").param("from", "-1").param("to", "1")
                .param("date", MONDAY).param("passengers", "2"), "INVALID_SEARCH");
        check(trips("2027-01-28", "1"), 200).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    @Transactional
    void capsTripsBeforeLoadingGrades() throws Exception {
        jdbc.sql("""
                WITH added AS (
                    INSERT INTO transport.timetable
                        (kind, service_type, number, from_station_id, to_station_id, depart_time, arrive_time,
                         base_fare, operating_days)
                    SELECT t.kind, t.service_type, 'cap-' || n, t.from_station_id, t.to_station_id,
                           TIME '06:00', TIME '09:00', t.base_fare, t.operating_days
                    FROM transport.trip trip JOIN transport.timetable t ON t.id = trip.timetable_id
                    CROSS JOIN generate_series(1, 102) AS fixture(n)
                    WHERE trip.id = :id
                    RETURNING id
                )
                INSERT INTO transport.trip (timetable_id, service_date, layout_code)
                SELECT id, DATE '2026-11-30', 'TEST_FIRST' FROM added
                """).param("id", Long.parseLong(tripId("00001", MONDAY))).update();
        check(trips(MONDAY, "1"), 200)
                .andExpect(jsonPath("$.items.length()").value(100))
                .andExpect(jsonPath("$.items[99].grades.length()").value(2))
                .andExpect(jsonPath("$.items[99].grades[1].remaining").value(0));
    }

    @Test
    @Transactional
    void rollsAnOvernightArrivalIntoTheNextDayAndExcludesDepartedTrips() throws Exception {
        String first = tripId("00001", MONDAY);
        String last = tripId("00071", MONDAY);
        jdbc.sql("""
                UPDATE transport.timetable t SET depart_time = TIME '03:59'
                FROM transport.trip trip WHERE trip.timetable_id = t.id AND trip.id = :id
                """).param("id", Long.parseLong(first)).update();
        jdbc.sql("""
                UPDATE transport.timetable t SET depart_time = TIME '23:30', arrive_time = TIME '02:05'
                FROM transport.trip trip WHERE trip.timetable_id = t.id AND trip.id = :id
                """).param("id", Long.parseLong(last)).update();
        check(trips(MONDAY, "2"), 200)
                .andExpect(jsonPath("$.items.length()").value(7))
                .andExpect(jsonPath("$.items[6].id").value(last))
                .andExpect(jsonPath("$.items[6].arrivalAt").value("2026-12-01T02:05:00+09:00"))
                .andExpect(jsonPath("$.items[6].minutes").value(155));
    }

    @Test
    void looksUpSavedTripGeometryInBothDirections() throws Exception {
        String seoul = stopId("NAT010000");
        String busan = stopId("NAT014445");
        String express = stopId("NAEK010");
        String nopo = stopId("NAEK700");
        check(trips(MONDAY, "1"), 200)
                .andExpect(jsonPath("$.items[0].routeId").value(routeId(seoul, busan)));
        for (String[] pair : new String[][] {{seoul, busan}, {busan, seoul}, {express, nopo}, {nopo, express}}) {
            String id = routeId(pair[0], pair[1]);
            boolean southbound = pair[0].equals(seoul) || pair[0].equals(express);
            check(get("/transport/routes/{routeId}", id), 200)
                    .andExpect(jsonPath("$.id").value(id))
                    .andExpect(jsonPath("$.approximate").value(false))
                    .andExpect(jsonPath("$.geometry.type").value("LineString"))
                    .andExpect(jsonPath("$.geometry.coordinates.length()").value(greaterThan(2)))
                    .andExpect(jsonPath("$.geometry.coordinates[0][1]").value(southbound ? greaterThan(37.0) : lessThan(36.0)));
        }
        check(get("/transport/routes/unknown"), 404).andExpect(jsonPath("$.code").value("ROUTE_NOT_FOUND"));
    }

    @Test
    @Transactional
    void skipsAnOldStraightPlaceholderAndUsesAReverseShapeWhenAvailable() throws Exception {
        String seoul = stopId("NAT010000");
        String busan = stopId("NAT014445");
        jdbc.sql("""
                UPDATE transport.route_shape
                SET approximate = true,
                    geojson = '{"type":"LineString","coordinates":[[126.969468,37.557863],[129.042895,35.115242]]}'::jsonb
                WHERE from_station_id = :from AND to_station_id = :to
                """).param("from", Long.parseLong(seoul)).param("to", Long.parseLong(busan)).update();
        check(get("/transport/routes/{routeId}", routeId(seoul, busan)), 200)
                .andExpect(jsonPath("$.approximate").value(false))
                .andExpect(jsonPath("$.geometry.coordinates[0][0]").value(lessThan(127.0)));
        jdbc.sql("DELETE FROM transport.route_shape WHERE from_station_id = :from AND to_station_id = :to")
                .param("from", Long.parseLong(busan)).param("to", Long.parseLong(seoul)).update();
        check(get("/transport/routes/{routeId}", routeId(seoul, busan)), 404)
                .andExpect(jsonPath("$.code").value("ROUTE_NOT_FOUND"));
    }

    @Test
    @Transactional
    void requiresAnIndependentlyRoutedRoadPathForTheReverseDirection() throws Exception {
        String express = stopId("NAEK010");
        String nopo = stopId("NAEK700");
        jdbc.sql("DELETE FROM transport.route_shape WHERE from_station_id = :from AND to_station_id = :to")
                .param("from", Long.parseLong(nopo)).param("to", Long.parseLong(express)).update();
        check(get("/transport/routes/{routeId}", routeId(express, nopo)), 200);
        check(get("/transport/routes/{routeId}", routeId(nopo, express)), 404)
                .andExpect(jsonPath("$.code").value("ROUTE_NOT_FOUND"));
    }

    @Test
    void usesBusServiceTypeForTheStandardGradeLabel() throws Exception {
        check(get("/transport/trips").param("from", stopId("NAEK010")).param("to", stopId("NAEK700"))
                .param("date", MONDAY).param("passengers", "1"), 200)
                .andExpect(jsonPath("$.items[0].vehicle").value("우등"))
                .andExpect(jsonPath("$.items[0].grades[0].code").value("STANDARD"))
                .andExpect(jsonPath("$.items[0].grades[0].name").value("우등"));
    }

    @Test
    void rejectsAlternativeBodiesWithUnsupportedContentTypes() throws Exception {
        var request = post("/transport/alternatives").content("not json");
        assertProblem(request, "INVALID_SELECTION");
        assertProblem(post("/transport/alternatives").contentType(MediaType.TEXT_PLAIN).content("not json"),
                "INVALID_SELECTION");
    }

    @Test
    @Transactional
    void offersOneEligibleAlternativePerStepInPriorityOrder() throws Exception {
        String original = tripId("00001", MONDAY);
        jdbc.sql("UPDATE transport.seat_inventory SET status = 'sold' WHERE trip_id = :id")
                .param("id", Long.parseLong(original)).update();
        check(alternatives(original, MONDAY, "FIRST", 2), 200)
                .andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.items[0].step").value("NEARBY_TIME"))
                .andExpect(jsonPath("$.items[0].selection.tripId").value(tripId("00011", MONDAY)))
                .andExpect(jsonPath("$.items[0].selection.grade").value("FIRST"))
                .andExpect(jsonPath("$.items[0].totalPrice").value(141600))
                .andExpect(jsonPath("$.items[1].step").value("OTHER_ROUTE"))
                .andExpect(jsonPath("$.items[1].routeId").value(routeId(stopId("NAEK010"), stopId("NAEK700"))))
                .andExpect(jsonPath("$.items[1].selection.grade").value("STANDARD"))
                .andExpect(jsonPath("$.items[1].detail").value(endsWith(" · 우등")))
                .andExpect(jsonPath("$.items[2].step").value("OTHER_DATE"))
                .andExpect(jsonPath("$.items[2].selection.tripId").value(tripId("00001", "2026-12-01")))
                .andExpect(jsonPath("$.items[2].selection.date").value("2026-12-01"))
                .andExpect(jsonPath("$.items[2].selection.passengers").value(2));
        check(alternatives(original, MONDAY, "FIRST", 3), 200).andExpect(jsonPath("$.items").isEmpty());
        assertProblem(alternatives(original, "2026-12-01", "FIRST", 2), "INVALID_SELECTION");
        assertProblem(alternatives(original, MONDAY, "PREMIUM", 2), "INVALID_SELECTION");
        assertProblem(alternatives(original, MONDAY, "STANDARD", 0), "INVALID_SELECTION");
        assertProblem(alternatives("42".repeat(30), MONDAY, "STANDARD", 1), "INVALID_SELECTION");
        assertProblem(post("/transport/alternatives").contentType(MediaType.APPLICATION_JSON).content("""
                {"tripId":"%s","date":"%s","grade":"STANDARD","passengers":"2"}
                """.formatted(original, MONDAY)), "INVALID_SELECTION");
    }

    @Test
    @Transactional
    void returnsTrainLayoutAndCurrentStatusesForEachCar() throws Exception {
        String trip = tripId("00001", MONDAY);
        seedGeneratedLayout(trip, "KTX8_V1");
        jdbc.sql("""
                UPDATE transport.seat_inventory SET status = CASE WHEN seat_no = '1A' THEN 'held' ELSE 'sold' END
                WHERE trip_id = :trip AND car_no IN (1, 2) AND seat_no IN ('1A', '2A')
                """).param("trip", Long.parseLong(trip)).update();
        check(trips(MONDAY, "2"), 200)
                .andExpect(jsonPath("$.items[0].id").value(trip))
                .andExpect(jsonPath("$.items[0].grades[0].remaining").value(390))
                .andExpect(jsonPath("$.items[0].grades[1].remaining").value(34));
        var request = get("/transport/trips/{tripId}/seats", trip);
        check(request, 200)
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.tripId").value(trip))
                .andExpect(jsonPath("$.layout.direction").value("forward"))
                .andExpect(jsonPath("$.layout.cars.length()").value(8))
                .andExpect(jsonPath("$.layout.cars[0].class").value("standard"))
                .andExpect(jsonPath("$.layout.cars[1].class").value("first"))
                .andExpect(jsonPath("$.layout.cars[1].number").value(2))
                .andExpect(jsonPath("$.layout.cars[1].rows[0].number").value(1))
                .andExpect(jsonPath("$.layout.cars[1].rows[0].aisle_after").value("B"))
                .andExpect(jsonPath("$.layout.cars[1].rows[0].seats[0].column").value("A"))
                .andExpect(jsonPath("$.layout.cars[1].rows[0].seats[0].window").value(true))
                .andExpect(jsonPath("$.states.length()").value(428))
                .andExpect(jsonPath("$.states[?(@.carNumber == 1 && @.seatNumber == '1A')].status")
                        .value(contains("held")))
                .andExpect(jsonPath("$.states[?(@.carNumber == 1 && @.seatNumber == '2A')].status")
                        .value(contains("sold")))
                .andExpect(jsonPath("$.states[?(@.carNumber == 1 && @.seatNumber == '3A')].status")
                        .value(contains("available")));

        jdbc.sql("""
                UPDATE transport.seat_inventory SET status = 'sold'
                WHERE trip_id = :trip AND car_no = 2 AND seat_no = '1A'
                """).param("trip", Long.parseLong(trip)).update();
        check(request, 200)
                .andExpect(jsonPath("$.states[?(@.carNumber == 1 && @.seatNumber == '1A')].status")
                        .value(contains("held")))
                .andExpect(jsonPath("$.states[?(@.carNumber == 2 && @.seatNumber == '1A')].status")
                        .value(contains("sold")));
    }

    @Test
    @Transactional
    void keepsBusLayoutWhenInventoryIsAbsentAndRejectsUnknownTripIds() throws Exception {
        String trip = jdbc.sql("""
                SELECT trip.id FROM transport.trip trip JOIN transport.timetable t ON t.id = trip.timetable_id
                WHERE t.kind = 'bus' AND trip.service_date = :day ORDER BY trip.id LIMIT 1
                """).param("day", LocalDate.parse(MONDAY)).query(Long.class).single().toString();
        seedGeneratedLayout(trip, "BUS_DELUXE28_V1");
        check(get("/transport/trips/{tripId}/seats", trip), 200)
                .andExpect(jsonPath("$.states.length()").value(28))
                .andExpect(jsonPath("$.states[?(@.carNumber == 1 && @.seatNumber == '10B')].status")
                        .value(contains("available")));
        jdbc.sql("DELETE FROM transport.seat_inventory WHERE trip_id = :id")
                .param("id", Long.parseLong(trip)).update();
        check(get("/transport/trips/{tripId}/seats", trip), 200)
                .andExpect(jsonPath("$.layout.cars.length()").value(1))
                .andExpect(jsonPath("$.layout.cars[0].rows[9].aisle_after").value(nullValue()))
                .andExpect(jsonPath("$.layout.cars[0].rows[9].seats[0].window").value(false))
                .andExpect(jsonPath("$.states").isEmpty());
        for (String unknown : new String[]{"9223372036854775807", "9223372036854775808", "bad-id"}) {
            check(get("/transport/trips/{tripId}/seats", unknown), 404)
                    .andExpect(jsonPath("$.code").value("TRIP_NOT_FOUND"));
        }
    }

    private void seedGeneratedLayout(String trip, String layoutCode) {
        long id = Long.parseLong(trip);
        jdbc.sql("DELETE FROM transport.seat_inventory WHERE trip_id = :trip").param("trip", id).update();
        jdbc.sql("UPDATE transport.trip SET layout_code = :code WHERE id = :trip")
                .param("trip", id).param("code", layoutCode).update();
        jdbc.sql("""
                INSERT INTO transport.seat_inventory (trip_id, car_no, seat_no, class)
                SELECT trip.id, (car->>'number')::smallint, seat->>'number', car->>'class'
                FROM transport.trip trip JOIN transport.seat_layout layout ON layout.code = trip.layout_code
                CROSS JOIN LATERAL jsonb_array_elements(layout.layout->'cars') AS car
                CROSS JOIN LATERAL jsonb_array_elements(car->'rows') AS row
                CROSS JOIN LATERAL jsonb_array_elements(row->'seats') AS seat
                WHERE trip.id = :trip
                """).param("trip", id).update();
    }

    private MockHttpServletRequestBuilder trips(String date, String passengers) {
        return get("/transport/trips").param("from", stopId("NAT010000")).param("to", stopId("NAT014445"))
                .param("date", date).param("passengers", passengers);
    }

    private static MockHttpServletRequestBuilder alternatives(String id, String date, String grade, int passengers) {
        return post("/transport/alternatives").contentType(MediaType.APPLICATION_JSON).content("""
                {"tripId":"%s","date":"%s","grade":"%s","passengers":%d}
                """.formatted(id, date, grade, passengers));
    }

    private String stopId(String sourceId) {
        return jdbc.sql("SELECT id FROM transport.station WHERE source_id = :source")
                .param("source", sourceId).query(Long.class).single().toString();
    }

    private String tripId(String number, String day) {
        return jdbc.sql("""
                SELECT trip.id FROM transport.trip trip JOIN transport.timetable t ON t.id = trip.timetable_id
                WHERE t.number = :number AND trip.service_date = :day AND t.from_station_id = :from
                """).param("number", number).param("day", LocalDate.parse(day))
                .param("from", Long.parseLong(stopId("NAT010000"))).query(Long.class).single().toString();
    }

    private static String routeId(String from, String to) {
        return from + "-" + to;
    }

    private static String jsonRows(Path file) throws Exception {
        return "[" + String.join(",", Files.readAllLines(file)) + "]";
    }

    private ResultActions check(MockHttpServletRequestBuilder request, int statusCode) throws Exception {
        return mvc.perform(request).andExpect(status().is(statusCode)).andExpect(openApi().isValid(CONTRACT))
                .andExpect(TransportContractTest::recordResponse);
    }

    private void assertProblem(MockHttpServletRequestBuilder request, String code) throws Exception {
        mvc.perform(request).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value(code))
                .andExpect(exchange -> {
                    var response = exchange.getResponse();
                    var body = SimpleResponse.Builder.status(400).withContentType(response.getContentType())
                            .withBody(response.getContentAsByteArray()).build();
                    var report = VALIDATOR.validateResponse(exchange.getRequest().getRequestURI(),
                            Request.Method.valueOf(exchange.getRequest().getMethod()), body);
                    assertThat(report.getMessages()).isEmpty();
                }).andExpect(TransportContractTest::recordResponse);
    }

    private static void recordResponse(MvcResult result) {
        var request = result.getRequest();
        String route = (String) request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        EXERCISED.add(new ResponseCase(route, request.getMethod(), Integer.toString(result.getResponse().getStatus())));
    }

    private record ResponseCase(String path, String method, String status) {}

    @TestConfiguration
    static class TestClock {
        @Bean
        @Primary
        Clock transportClock() {
            return Clock.fixed(Instant.parse("2026-11-29T19:00:00Z"), ZoneOffset.UTC);
        }
    }
}
