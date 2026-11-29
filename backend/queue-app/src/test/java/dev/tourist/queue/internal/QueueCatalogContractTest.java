package dev.tourist.queue.internal;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request.Method;
import com.sun.net.httpserver.HttpServer;
import dev.tourist.queue.QueueApplication;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@ActiveProfiles("local")
@DirtiesContext
@SpringBootTest(classes = {QueueApplication.class, QueueCatalogContractTest.TestClock.class},
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "tourist.queue.processor-enabled=false",
                "tourist.queue.admin-token=catalog-test",
                "tourist.queue.monitor-event-id=catalog"
        })
class QueueCatalogContractTest extends QueueRedisTest {

    private static final String EVENT = "catalog";
    private static final String PATH = TICKETS.replace("/demo/", "/catalog/");
    private static final String MONITOR = "/admin/queue";
    private static final Map<String, String> ADMIN_AUTH = Map.of("Authorization", "Bearer catalog-test");
    private static final Duration TIMEOUT = Duration.ofSeconds(3);
    private static final QueueSettings.Event OPEN =
            new QueueSettings.Event(EVENT, Instant.parse("2026-01-01T00:00:00Z"), 2, 2, QueueSettings.Status.OPEN);
    private static final AtomicReference<QueueSettings.Status> UPSTREAM = new AtomicReference<>();
    private static final HttpServer TRANSPORT = transport();
    private static final OpenApiInteractionValidator ADMIN = OpenApiInteractionValidator.createForSpecificationUrl(
            Path.of(System.getProperty("tourist.contracts.dir", "../contracts"), "admin.yaml").toUri().toString()).build();

    @Autowired Clock clock;
    @Autowired QueueEventCatalog catalog;
    @Autowired QueueStore store;
    @Autowired QueueService queue;
    @Autowired QueueTicketCodec codec;
    @Autowired AdmissionIssuer issuer;
    @Autowired QueueExperiments experiments;

    @DynamicPropertySource
    static void transportAddress(DynamicPropertyRegistry registry) {
        registry.add("tourist.queue.transport-base-url", QueueCatalogContractTest::transportUrl);
    }

    private static String transportUrl() {
        return "http://127.0.0.1:" + TRANSPORT.getAddress().getPort();
    }

    @AfterAll
    static void stopTransport() {
        TRANSPORT.stop(0);
    }

    @Test
    void existingTicketsSurviveCatalogStartupAndUnadmittedTicketsExpireAtClose() throws Exception {
        var settings = new QueueSettings(TEST_SECRET, List.of(OPEN), null, EVENT, null, "http://127.0.0.1", false, null);
        var previousInstance = new QueueService(store, codec, clock, new QueueEventCatalog(settings, clock, store),
                issuer, experiments);
        var firstTicket = previousInstance.join(EVENT, false).block(TIMEOUT);
        String first = PATH + "/" + firstTicket.id();
        String second = PATH + "/" + previousInstance.join(EVENT, false).block(TIMEOUT).id();
        previousInstance.join(EVENT, true).block(TIMEOUT);
        String waiting = PATH + "/" + previousInstance.join(EVENT, false).block(TIMEOUT).id();
        assertEquals(2, store.advance(OPEN, "catalog-test", clock.instant()).block(TIMEOUT));

        assertAll(
                () -> assertAll(
                        () -> assertUnavailable(HOLIDAY, POST, PATH, Map.of()),
                        () -> assertUnavailable(HOLIDAY, GET, first, Map.of()),
                        () -> assertUnavailable(HOLIDAY, POST, first + "/admission", Map.of()),
                        () -> assertUnavailable(ADMIN, GET, MONITOR, ADMIN_AUTH)),
                () -> verifyAfterCatalogLoads(first, second, waiting, firstTicket.id()));
    }

    private void assertUnavailable(OpenApiInteractionValidator validator, Method method,
                                   String path, Map<String, String> headers) throws Exception {
        var response = request(method, path, headers);
        assertContract(validator, method, path, response, 503);
        assertEquals("QUEUE_CATALOG_UNAVAILABLE", JSON.readTree(response.body()).get("code").asString());
    }

    private void verifyAfterCatalogLoads(String first, String second, String waiting, String firstId) throws Exception {
        updateCatalog(QueueSettings.Status.OPEN);
        assertEquals("ADMITTABLE", JSON.readTree(request(GET, first).body()).get("status").asString());
        var issued = request(POST, first + "/admission");
        assertContract(HOLIDAY, POST, first + "/admission", issued, 200);
        assertContract(HOLIDAY, GET, PATH + "/missing", request(GET, PATH + "/missing"), 404);
        assertEquals("WAITING", JSON.readTree(request(GET, waiting).body()).get("status").asString());

        updateCatalog(QueueSettings.Status.CLOSED);
        assertAll(
                () -> assertContract(HOLIDAY, GET, waiting, request(GET, waiting), 410),
                () -> assertContract(HOLIDAY, GET, second, request(GET, second), 410),
                () -> assertContract(HOLIDAY, POST, second + "/admission", request(POST, second + "/admission"), 410),
                () -> {
                    var response = request(GET, MONITOR, ADMIN_AUTH);
                    assertContract(ADMIN, GET, MONITOR, response, 200);
                    var monitor = JSON.readTree(response.body());
                    assertEquals(0, monitor.get("waiting").get("actual").asInt());
                    assertEquals(0, monitor.get("waiting").get("simulated").asInt());
                    assertEquals(0, monitor.get("pendingAdmissions").asInt());
                    assertEquals(1, monitor.get("activeAdmissions").asInt());
                    assertTrue(monitor.get("flows").valueStream().noneMatch(flow ->
                            List.of("WAITING", "PENDING").contains(flow.get("stage").asString())));
                },
                () -> {
                    var restarted = new QueueService(store, codec, clock, catalog, issuer, experiments);
                    assertEquals(QueueFailure.QUEUE_CATALOG_UNAVAILABLE, assertThrows(QueueFailure.Rejection.class,
                            () -> restarted.poll(EVENT, firstId)).failure);
                    restarted.refresh().block(TIMEOUT);
                    assertEquals(QueueService.Status.ADMITTED, restarted.poll(EVENT, firstId).status());
                    var retry = request(POST, first + "/admission");
                    assertContract(HOLIDAY, POST, first + "/admission", retry, 200);
                    assertEquals(JSON.readTree(issued.body()), JSON.readTree(retry.body()));
                },
                () -> verifyReopening(first, second, waiting));
    }

    private void verifyReopening(String first, String second, String waiting) throws Exception {
        var settings = new QueueSettings(TEST_SECRET, List.of(), null, EVENT, null, transportUrl(), true, null);
        var staleCatalog = new QueueEventCatalog(settings, clock, store);
        try {
            staleCatalog.refresh().block(TIMEOUT);
            var closedEvent = staleCatalog.event(EVENT);
            assertNotNull(closedEvent);
            assertEquals(QueueSettings.Status.CLOSED, closedEvent.status());
            var stale = new QueueService(store, codec, clock, staleCatalog, issuer, experiments);
            stale.refresh().block(TIMEOUT);

            var closed = store.snapshot(EVENT, clock.instant()).block(TIMEOUT);
            assertEquals(closed.lastSequence(), closed.pointer());
            assertTrue(closed.pending().isEmpty());
            updateCatalog(QueueSettings.Status.OPEN);
            assertContract(HOLIDAY, GET, waiting, request(GET, waiting), 410);
            assertContract(HOLIDAY, GET, second, request(GET, second), 410);
            assertEquals("ADMITTED", JSON.readTree(request(GET, first).body()).get("status").asString());
            var joined = request(POST, PATH);
            assertContract(HOLIDAY, POST, PATH, joined, 201);
            String freshId = JSON.readTree(joined.body()).get("id").asString();
            String waitingId = waiting.substring(PATH.length() + 1);
            assertEquals(QueueFailure.QUEUE_TICKET_EXPIRED, assertThrows(QueueFailure.Rejection.class,
                    () -> stale.poll(EVENT, waitingId)).failure);
            assertEquals(QueueFailure.QUEUE_TICKET_NOT_FOUND, assertThrows(QueueFailure.Rejection.class,
                    () -> stale.poll(EVENT, "invalid")).failure);
            assertEquals(QueueFailure.QUEUE_CATALOG_UNAVAILABLE, assertThrows(QueueFailure.Rejection.class,
                    () -> stale.poll(EVENT, freshId)).failure);

            assertEquals(-1, store.observe(closedEvent, Instant.EPOCH.plusSeconds(1)).block(TIMEOUT));
            stale.refresh().block(TIMEOUT);
            assertEquals(QueueService.Status.WAITING, stale.poll(EVENT, freshId).status());
            assertEquals(QueueFailure.QUEUE_TICKET_EXPIRED, assertThrows(QueueFailure.Rejection.class,
                    () -> stale.poll(EVENT, waitingId)).failure);
        } finally {
            staleCatalog.close();
        }
    }

    private void updateCatalog(QueueSettings.Status status) {
        UPSTREAM.set(status);
        catalog.refresh().block(TIMEOUT);
        var configured = catalog.event(EVENT);
        assertNotNull(configured, "No holiday event published by the catalog refresh");
        assertEquals(status, configured.status());
        queue.refresh().block(TIMEOUT);
    }

    private static HttpServer transport() {
        try {
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/internal/holiday/queue-events", exchange -> {
                try (exchange) {
                    var status = UPSTREAM.get();
                    if (status == null) {
                        exchange.sendResponseHeaders(503, -1);
                        return;
                    }
                    byte[] body = """
                            {"sampledAt":"%s","items":[{"id":"catalog","opensAt":"2026-01-01T00:00:00Z",
                                "capacity":2,"maxPerSecond":2,"status":"%s"}]}
                            """.formatted(Instant.now(), status).getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                }
            });
            server.start();
            return server;
        } catch (IOException error) {
            throw new UncheckedIOException(error);
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TestClock {
        @Bean
        Clock clock() {
            return Clock.fixed(Instant.parse("2026-11-29T00:00:00Z"), ZoneOffset.UTC);
        }
    }
}
