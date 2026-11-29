package dev.tourist.booking.lodging;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.lodging.api.LodgingFaultControls;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

@SpringBootTest(classes = BookingApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"tourist.lodging.concurrency-limit=10", "tourist.lodging.retry-after-seconds=3",
                "tourist.lodging.fault-controls-enabled=true",
                "management.endpoints.web.exposure.include=health,lodgingfaults"})
@Import(LodgingAdmissionTest.Work.class)
class LodgingAdmissionTest extends PostgresIntegrationTest {
    private static final String BROWSE = "/lodging/properties/_admission_probe";
    private static final String CHECKOUT = "/lodging/reservations/_admission_probe/payment";
    private static final String START = "/cart/items/fixture/start";
    private static final OpenApiInteractionValidator LODGING_CONTRACT = contract("lodging");
    private static final OpenApiInteractionValidator CART_CONTRACT = contract("cart");

    @LocalServerPort int port;
    @Autowired Work probe;
    @Autowired MeterRegistry meters;
    @Autowired JsonMapper json;
    private HttpClient http;

    @BeforeEach
    void setup() throws Exception {
        http = HttpClient.newHttpClient();
        probe.entered.set(0);
        probe.exit = new CountDownLatch(1);
        var response = request("POST", "/actuator/lodgingfaults", false, "{\"disableAdmissionLimit\":false}").get(15, TimeUnit.SECONDS);
        assertThat(response.statusCode()).isEqualTo(200);
    }

    @AfterEach
    void tearDown() {
        probe.exit.countDown();
        http.close();
    }

    @Test
    void declinesBotsBeforeHumanSearchAndReservesTheLastSlotsForCheckout() throws Exception {
        var active = new java.util.ArrayList<CompletableFuture<HttpResponse<String>>>();
        for (int i = 1; i <= 5; i++) {
            active.add(request("GET", BROWSE, false, null));
            awaitEntry(i);
        }
        rejected(request("POST", "/lodging/payments/confirm", true, null));
        active.add(request("GET", BROWSE, false, null));
        awaitEntry(6);
        rejected(request("GET", "/lodging/properties", false, null));
        for (int i = 7; i <= 8; i++) {
            active.add(request("POST", START, false, null));
            awaitEntry(i);
        }
        rejected(request("POST", START, false, null));
        for (int i = 9; i <= 10; i++) {
            active.add(request("POST", CHECKOUT, false, null));
            awaitEntry(i);
        }
        rejected(request("POST", "/lodging/payments/confirm", false, null));
        assertThat(meters.get("tourist.lodging.requests.rejected").tag("lane", "bot").counter().count())
                .isGreaterThanOrEqualTo(1);
        release(active);
    }

    @Test
    void countsWorkStartedWithTheLimitDisabledWhenItIsReenabled() throws Exception {
        admissionDisabled(true);
        var active = new java.util.ArrayList<CompletableFuture<HttpResponse<String>>>();
        for (int i = 1; i <= 11; i++) {
            active.add(request("GET", BROWSE, true, null));
            awaitEntry(i);
        }
        assertThat(meters.get("tourist.lodging.requests.inflight").gauge().value()).isEqualTo(11);
        admissionDisabled(false);
        rejected(request("POST", "/lodging/payments/confirm", false, null));
        release(active);
    }

    @Test
    void reservesTheOnlySlotForPeopleWhenTheLimitIsOne() throws Exception {
        var registry = new SimpleMeterRegistry();
        var filter = new LodgingAdmissionFilter(new LodgingFaultControls(0, false, false), registry, 1, 3);
        var bot = new MockHttpServletRequest("POST", "/lodging/payments/confirm");
        bot.setServletPath("/lodging/payments/confirm");
        bot.addHeader("X-Tourist-Actor", "bot");
        var rejected = new MockHttpServletResponse();
        filter.doFilter(bot, rejected, (req, res) -> { throw new AssertionError("Unexpected bot admission"); });
        assertThat(rejected.getStatus()).isEqualTo(429);

        var visitor = new MockHttpServletRequest("GET", "/lodging/properties");
        visitor.setServletPath("/lodging/properties");
        var admitted = new MockHttpServletResponse();
        filter.doFilter(visitor, admitted, (req, res) -> admitted.setStatus(204));
        assertThat(admitted.getStatus()).isEqualTo(204);
    }

    private void admissionDisabled(boolean disabled) throws Exception {
        var response = request("POST", "/actuator/lodgingfaults", false,
                "{\"disableAdmissionLimit\":" + disabled + "}").get(15, TimeUnit.SECONDS);
        assertThat(response.statusCode()).isEqualTo(200);
    }

    private void release(java.util.List<CompletableFuture<HttpResponse<String>>> active) throws Exception {
        probe.exit.countDown();
        for (var future : active) assertThat(future.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
        await().atMost(Duration.ofSeconds(5)).until(() -> meters.get("tourist.lodging.requests.inflight").gauge().value() == 0);
    }

    private void awaitEntry(int expected) {
        await().atMost(Duration.ofSeconds(15)).until(() -> probe.entered.get() == expected);
    }

    private void rejected(CompletableFuture<HttpResponse<String>> pending) throws Exception {
        var response = pending.get(15, TimeUnit.SECONDS);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(429);
        assertThat(response.headers().firstValue("Retry-After")).contains("3");
        assertThat(response.headers().firstValue("Content-Type").orElseThrow()).startsWith("application/problem+json");
        var body = json.readTree(response.body());
        assertThat(body.path("code").asString()).isEqualTo("TOO_MANY_REQUESTS");
        assertThat(body.path("status").asInt()).isEqualTo(429);
        String path = response.request().uri().getPath();
        var validator = path.startsWith("/cart/") ? CART_CONTRACT : LODGING_CONTRACT;
        var message = SimpleResponse.Builder.status(429).withHeader("Retry-After", "3")
                .withContentType(response.headers().firstValue("Content-Type").orElseThrow()).withBody(response.body()).build();
        assertThat(validator.validateResponse(path, Request.Method.valueOf(response.request().method()), message).getMessages())
                .isEmpty();
    }

    private static OpenApiInteractionValidator contract(String name) {
        String url = Path.of(System.getProperty("tourist.contracts.dir"), name + ".yaml").toUri().toString();
        return OpenApiInteractionValidator.createForSpecificationUrl(url).build();
    }

    private CompletableFuture<HttpResponse<String>> request(String method, String path, boolean bot, String body) {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(30));
        if (bot) request.header("X-Tourist-Actor", "bot");
        if (body != null) request.header("Content-Type", "application/json");
        request.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    @TestConfiguration(proxyBeanMethods = false)
    @RestController
    static class Work {
        final AtomicInteger entered = new AtomicInteger();
        volatile CountDownLatch exit = new CountDownLatch(0);

        @GetMapping(BROWSE)
        String browse() throws InterruptedException { return blocked(); }

        @PostMapping(START)
        String hold() throws InterruptedException { return blocked(); }

        @PostMapping(CHECKOUT)
        String checkout() throws InterruptedException { return blocked(); }

        private String blocked() throws InterruptedException {
            entered.incrementAndGet();
            if (!exit.await(25, TimeUnit.SECONDS)) throw new IllegalStateException("Probe was not released");
            return "ok";
        }
    }

}
