package dev.tourist.transport.internal.holiday;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Optional;
import javax.sql.DataSource;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import dev.tourist.shared.api.auth.AdminAccess;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

@SpringBootTest(classes = HolidayEventsTest.App.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class HolidayEventsTest {

    private static final PostgreSQLContainer DB = new PostgreSQLContainer("postgres:17-alpine");
    private static final OpenApiInteractionValidator HOLIDAY = OpenApiInteractionValidator.createForSpecificationUrl(
            Path.of(System.getProperty("tourist.contracts.dir", "../contracts"), "holiday.yaml").toUri().toString()).build();
    private static final JsonMapper JSON = new JsonMapper();

    static {
        DB.start();
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", DB::getJdbcUrl);
        registry.add("spring.datasource.username", DB::getUsername);
        registry.add("spring.datasource.password", DB::getPassword);
    }

    @LocalServerPort int port;
    @Autowired HolidayEventRepository events;
    @TestBean(name = "holidayEventClock", methodName = "fixedClock") Clock holidayEventClock;

    static Clock fixedClock() {
        return Clock.fixed(Instant.parse("2027-01-01T15:30:00Z"), ZoneOffset.UTC);
    }

    @Test
    void servesTheSeededAlwaysOpenEventAndItsQueueConfiguration() throws Exception {
        assertContract("/holiday/events", 200);
        var detail = JSON.readTree(assertContract("/holiday/events/seollal", 200).body());
        assertEquals("OPEN", detail.get("status").asString());
        assertEquals("2027-01-03", detail.get("travelFrom").asString());
        assertEquals("2027-01-09", detail.get("travelTo").asString());
        assertEquals("RAIL", detail.get("routes").get(0).get("mode").asString());
        assertEquals("EVENT_NOT_FOUND",
                JSON.readTree(assertContract("/holiday/events/unknown", 404).body()).get("code").asString());

        var queue = get("/internal/holiday/queue-events");
        assertEquals(200, queue.statusCode(), queue.body());
        var catalog = JSON.readTree(queue.body());
        assertEquals(holidayEventClock.instant(), Instant.parse(catalog.get("sampledAt").asString()));
        var configuration = catalog.get("items").get(0);
        assertEquals("seollal", configuration.get("id").asString());
        assertEquals(120, configuration.get("capacity").asInt());
        assertEquals(25, configuration.get("maxPerSecond").asInt());

        LocalDate next = LocalDate.parse("2027-01-04");
        assertEquals(1, events.rollAlwaysOpenTo(next));
        assertEquals(0, events.rollAlwaysOpenTo(next));
        assertEquals(0, events.rollAlwaysOpenTo(next.minusDays(1)));
        var advanced = JSON.readTree(assertContract("/holiday/events/seollal", 200).body());
        assertEquals("2027-01-04", advanced.get("travelFrom").asString());
        assertEquals("2027-01-10", advanced.get("travelTo").asString());
    }

    private HttpResponse<String> assertContract(String path, int status) throws Exception {
        var response = get(path);
        assertEquals(status, response.statusCode(), response.body());
        var report = HOLIDAY.validateResponse(path, Request.Method.GET, SimpleResponse.Builder.status(status)
                .withContentType(response.headers().firstValue("content-type").orElseThrow())
                .withBody(response.body()).build());
        assertFalse(report.hasErrors(), report::toString);
        return response;
    }

    private HttpResponse<String> get(String path) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .timeout(Duration.ofSeconds(5)).build();
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request, HttpResponse.BodyHandlers.ofString());
        }
    }

    @SpringBootConfiguration
    @EnableAutoConfiguration
    @ComponentScan(basePackages = "dev.tourist.transport.internal.holiday")
    static class App {

        @Bean
        AdminAccess adminAccess() {
            return authorization -> Optional.empty();
        }

        @Bean
        InitializingBean schemaMigrations(DataSource source) {
            return () -> Flyway.configure().dataSource(source).schemas("transport")
                    .locations("classpath:db/migration/transport").load().migrate();
        }
    }
}
