package dev.tourist.booking.lodging;

import dev.tourist.lodging.api.LodgingFaultControls;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.EnumMap;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20)
class LodgingAdmissionFilter extends OncePerRequestFilter {
    private static final Pattern CART_START = Pattern.compile("/cart/items/[^/]+/start");
    private static final Pattern CART_ENTRY = Pattern.compile("/cart/reservations/[^/]+(?:/cancellation-quote)?");
    private static final Pattern CART_CANCEL = Pattern.compile("/cart/reservations/[^/]+/cancellation");
    private static final Pattern LODGING_ENTRY = Pattern.compile("/lodging/reservations/[^/]+");
    private static final Pattern LODGING_PREPARE = Pattern.compile("/lodging/reservations/[^/]+/payment");
    private static final Pattern LODGING_QUOTE = Pattern.compile("/lodging/reservations/[^/]+/cancellation-quote");
    private static final Pattern LODGING_CANCEL = Pattern.compile("/lodging/reservations/[^/]+/cancellation");
    private static final String TOO_MANY = """
            {"type":"about:blank","title":"Too Many Requests","status":429,"code":"TOO_MANY_REQUESTS"}
            """;

    private final LodgingFaultControls faults;
    private final int retryAfter;
    private final int limit;
    private final AtomicInteger inFlight = new AtomicInteger();
    private final EnumMap<Lane, Counter> rejected = new EnumMap<>(Lane.class);

    LodgingAdmissionFilter(LodgingFaultControls faults, MeterRegistry registry,
            @Value("${tourist.lodging.concurrency-limit:10}") int limit,
            @Value("${tourist.lodging.retry-after-seconds:5}") int retryAfter) {
        if (limit < 1 || retryAfter < 1) throw new IllegalArgumentException("Lodging admission settings must be positive");
        this.faults = faults;
        this.limit = limit;
        this.retryAfter = retryAfter;
        Gauge.builder("tourist.lodging.requests.inflight", inFlight, AtomicInteger::get)
                .description("Lodging requests currently counted by the admission filter").register(registry);
        for (Lane lane : Lane.values()) {
            rejected.put(lane, Counter.builder("tourist.lodging.requests.rejected")
                    .description("Lodging requests rejected by the admission filter")
                    .tag("lane", lane.name().toLowerCase(Locale.ROOT)).register(registry));
        }
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Lane lane = classify(request.getMethod(), request.getServletPath());
        if (lane == null) {
            chain.doFilter(request, response);
            return;
        }

        if ("bot".equalsIgnoreCase(request.getHeader("X-Tourist-Actor"))) lane = Lane.BOT;
        // With one slot, a bot would take the only slot available to human browsing.
        int threshold = lane == Lane.BOT ? threshold(Lane.BROWSE) - 1 : threshold(lane);
        if (!acquire(threshold)) {
            rejected.get(lane).increment();
            response.setStatus(429);
            response.setHeader(HttpHeaders.RETRY_AFTER, Integer.toString(retryAfter));
            response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
            response.getWriter().write(TOO_MANY);
            return;
        }
        try {
            chain.doFilter(request, response);
        } finally {
            inFlight.decrementAndGet();
        }
    }

    private int threshold(Lane lane) {
        return Math.max(1, (int) ((long) limit * lane.percent / 100));
    }

    private boolean acquire(int threshold) {
        int current;
        do {
            current = inFlight.get();
            if (current >= threshold && !faults.current().disableAdmissionLimit()) return false;
        } while (!inFlight.compareAndSet(current, current + 1));
        return true;
    }

    private static Lane classify(String method, String path) {
        return switch (method) {
            case "GET" -> {
                if (LODGING_ENTRY.matcher(path).matches()) yield Lane.CHECKOUT;
                if (path.equals("/lodging/properties") || path.startsWith("/lodging/properties/")
                        || LODGING_QUOTE.matcher(path).matches() || path.equals("/cart/items")
                        || path.equals("/cart/reservations") || CART_ENTRY.matcher(path).matches()) yield Lane.BROWSE;
                yield null;
            }
            case "POST" -> {
                if (path.equals("/lodging/payments/confirm") || path.equals("/lodging/payments/webhook")
                        || LODGING_PREPARE.matcher(path).matches()) yield Lane.CHECKOUT;
                if (path.equals("/lodging/reservations") || CART_START.matcher(path).matches()
                        || LODGING_CANCEL.matcher(path).matches() || CART_CANCEL.matcher(path).matches()) yield Lane.HOLD;
                if (path.equals("/lodging/alternatives")
                        || path.startsWith("/lodging/properties/") && path.endsWith("/reviews")) yield Lane.BROWSE;
                yield null;
            }
            default -> null;
        };
    }

    private enum Lane {
        CHECKOUT(100), HOLD(80), BROWSE(60), BOT(0);

        final int percent;

        Lane(int percent) { this.percent = percent; }
    }
}
