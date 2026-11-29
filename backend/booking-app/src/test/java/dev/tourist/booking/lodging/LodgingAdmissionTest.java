package dev.tourist.booking.lodging;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import io.micrometer.core.instrument.MeterRegistry;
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
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

@SpringBootTest(classes = BookingApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"tourist.lodging.concurrency-limit=2", "tourist.lodging.retry-after-seconds=3",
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
    void keepsTheSecondSlotForCheckoutWithOneSearchInFlight() throws Exception {
        var browse = request("GET", BROWSE, false, null);
        awaitEntry(1);
        rejected(request("GET", "/lodging/properties", false, null));
        rejected(request("POST", START, false, null));
        var checkout = request("POST", CHECKOUT, false, null);
        awaitEntry(2);
        assertThat(meters.get("tourist.lodging.requests.inflight").gauge().value()).isEqualTo(2);
        rejected(request("POST", "/lodging/payments/confirm", false, null));
        probe.exit.countDown();
        assertThat(browse.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
        assertThat(checkout.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
        await().atMost(Duration.ofSeconds(5)).until(() -> meters.get("tourist.lodging.requests.inflight").gauge().value() == 0);
    }

    @Test
    void rejectsBotBeforeTheSecondHumanCheckoutAndCanDisableTheLimit() throws Exception {
        var first = request("POST", CHECKOUT, false, null);
        awaitEntry(1);
        rejected(request("POST", "/lodging/payments/confirm", true, null));
        var second = request("POST", CHECKOUT, false, null);
        awaitEntry(2);
        assertThat(meters.get("tourist.lodging.requests.rejected").tag("lane", "bot").counter().count())
                .isGreaterThanOrEqualTo(1);
        var disabled = request("POST", "/actuator/lodgingfaults", false,
                "{\"disableAdmissionLimit\":true}").get(15, TimeUnit.SECONDS);
        assertThat(disabled.statusCode()).isEqualTo(200);
        var extra = request("GET", BROWSE, true, null);
        awaitEntry(3);
        probe.exit.countDown();
        for (var future : java.util.List.of(first, second, extra)) {
            assertThat(future.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
        }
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

        @PostMapping(CHECKOUT)
        String checkout() throws InterruptedException { return blocked(); }

        private String blocked() throws InterruptedException {
            entered.incrementAndGet();
            if (!exit.await(25, TimeUnit.SECONDS)) throw new IllegalStateException("Probe was not released");
            return "ok";
        }
    }

}
