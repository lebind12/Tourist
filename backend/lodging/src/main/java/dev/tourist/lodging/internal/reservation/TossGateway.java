package dev.tourist.lodging.internal.reservation;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Component
class TossGateway {
    private static final Set<String> DEFINITE_DECLINES = Set.of("REJECT_CARD_PAYMENT", "REJECT_CARD_COMPANY",
            "PAY_PROCESS_CANCELED", "INVALID_CARD_NUMBER", "INVALID_CARD_EXPIRATION", "EXCEED_MAX_DAILY_PAYMENT_COUNT",
            "EXCEED_MAX_PAYMENT_AMOUNT", "BELOW_MINIMUM_AMOUNT", "INVALID_STOPPED_CARD", "INVALID_REJECT_CARD");
    private static final Set<String> PROVIDER_STATUSES = Set.of("READY", "IN_PROGRESS", "WAITING_FOR_DEPOSIT",
            "DONE", "CANCELED", "PARTIAL_CANCELED", "ABORTED", "EXPIRED");

    private final JsonMapper json;
    private final HttpClient client;
    private final URI origin;
    private final String authorization;
    private final Duration timeout;

    TossGateway(JsonMapper json,
                @Value("${tourist.lodging.toss.base-url:https://api.tosspayments.com}") URI origin,
                @Value("${tourist.lodging.toss.secret-key:${TOSS_SECRET_KEY:}}") String secret,
                @Value("${tourist.lodging.toss.timeout-ms:5000}") long timeoutMs) {
        this.json = json;
        this.origin = origin;
        this.authorization = secret.isBlank() ? null : "Basic " + Base64.getEncoder()
                .encodeToString((secret + ":").getBytes(StandardCharsets.UTF_8));
        this.timeout = Duration.ofMillis(timeoutMs);
        this.client = HttpClient.newBuilder().connectTimeout(timeout).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    boolean configured() { return authorization != null; }

    long approvalLeaseSeconds(int delay) {
        return Math.max(1, timeout.toSeconds() * 2 + delay + 5);
    }

    Result approve(String key, String order, long amount, String idempotency, int delay, boolean drop) {
        if (delay > 0) {
            try { TimeUnit.SECONDS.sleep(delay); }
            catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return new Unavailable();
            }
        }
        var result = send(uri("v1", "payments", "confirm"), Map.of("paymentKey", key, "orderId", order, "amount", amount), idempotency);
        return drop ? new Unavailable() : result;
    }

    Result lookup(String order) {
        return send(uri("v1", "payments", "orders", order), null, null);
    }

    Result cancel(String key, long amount, String idempotency) {
        return send(uri("v1", "payments", key, "cancel"), Map.of("cancelReason", "고객의 숙소 예약 취소",
                "cancelAmount", amount), idempotency);
    }

    private URI uri(String... segments) {
        return UriComponentsBuilder.fromUri(origin).pathSegment(segments).build().encode().toUri();
    }

    private Result send(URI uri, Map<String, ?> payload, String idempotency) {
        if (!configured()) return new Unavailable();
        var request = HttpRequest.newBuilder(uri).header("Authorization", authorization).timeout(timeout);
        try {
            if (payload != null) {
                request.header("Content-Type", "application/json").header("Idempotency-Key", idempotency)
                        .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload)));
            }
            var response = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
            int status = response.statusCode();
            if (status >= 500 || status < 200) return new Unavailable();
            var body = json.readTree(response.body());
            if (body == null || !body.isObject()) return new Unavailable();
            if (status == 200) return payment(body);
            String code = body.path("code").asString("");
            if (status == 404 && "NOT_FOUND_PAYMENT".equals(code)) return new Missing();
            if (status >= 400 && status < 500 && DEFINITE_DECLINES.contains(code)) return new Declined();
            return new Unavailable();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return new Unavailable();
        } catch (IOException | JacksonException unavailable) {
            return new Unavailable();
        }
    }

    private static Result payment(JsonNode body) {
        String status = body.path("status").asString("");
        String key = body.path("paymentKey").asString("");
        String order = body.path("orderId").asString("");
        long total = body.path("totalAmount").asLong(-1);
        if (!PROVIDER_STATUSES.contains(status) || key.isBlank() || order.isBlank() || total < 0) {
            return new Unavailable();
        }
        return new Payment(key, order, status, total, body.path("balanceAmount").asLong(-1));
    }

    sealed interface Result permits Payment, Declined, Missing, Unavailable { }
    record Payment(String key, String order, String status, long amount, long balance) implements Result { }
    record Declined() implements Result { }
    record Missing() implements Result { }
    record Unavailable() implements Result { }
}
