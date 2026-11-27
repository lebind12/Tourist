package dev.tourist.shared.internal.auth;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;

import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import dev.tourist.shared.api.auth.JwksSource;

public class HttpJwksSource implements JwksSource {

    private static final int MAX_BODY_BYTES = 64 * 1024;
    private static final Duration FETCH_TIMEOUT = Duration.ofSeconds(5);
    private static final System.Logger LOGGER = System.getLogger(HttpJwksSource.class.getName());

    private final HttpRequest request;
    private final Clock clock;
    private final Duration refreshInterval;
    private final Duration unknownKidCooldown;
    private final HttpClient client;
    private final AtomicBoolean refreshing = new AtomicBoolean();
    private volatile Snapshot snapshot = new Snapshot(new JWKSet(), Instant.MIN, Instant.MIN);

    /** The client must be configured with a connect timeout. */
    public HttpJwksSource(URI uri, Clock clock, HttpClient client) {
        this(uri, clock, Duration.ofMinutes(10), Duration.ofSeconds(60), client);
    }

    /** The client must be configured with a connect timeout. */
    public HttpJwksSource(URI uri, Clock clock, Duration refreshInterval, Duration unknownKidCooldown,
            HttpClient client) {
        if (refreshInterval.isZero() || refreshInterval.isNegative()
                || unknownKidCooldown.isZero() || unknownKidCooldown.isNegative()) {
            throw new IllegalArgumentException("JWKS refresh intervals must be positive");
        }
        this.request = HttpRequest.newBuilder(uri)
                .timeout(FETCH_TIMEOUT).header("Accept", "application/json").GET().build();
        this.clock = clock;
        this.refreshInterval = refreshInterval;
        this.unknownKidCooldown = unknownKidCooldown;
        this.client = client;
        reload(snapshot, clock.instant(), false);
    }

    @Override
    public Optional<JWK> find(String kid) {
        Snapshot current = snapshot;
        Instant now = clock.instant();
        if (!current.needsRefresh(kid, now) || !refreshing.compareAndSet(false, true)) {
            return current.find(kid);
        }
        try {
            current = snapshot;
            now = clock.instant();
            if (current.needsRefresh(kid, now)) {
                reload(current, now, current.find(kid).isEmpty());
            }
            return snapshot.find(kid);
        } finally {
            refreshing.set(false);
        }
    }

    private void reload(Snapshot current, Instant now, boolean unknownKid) {
        var task = new FutureTask<>(this::fetch);
        Thread.startVirtualThread(task);

        JWKSet keys = current.keys();
        try {
            var result = task.get(FETCH_TIMEOUT.toNanos(), TimeUnit.NANOSECONDS);
            if (result.statusCode() == 200) {
                keys = result.keys();
            } else {
                logFailure("HTTP " + result.statusCode());
            }
        } catch (InterruptedException error) {
            task.cancel(true);
            Thread.currentThread().interrupt();
            logFailure(error.getClass().getSimpleName());
        } catch (TimeoutException error) {
            task.cancel(true);
            logFailure(error.getClass().getSimpleName());
        } catch (ExecutionException error) {
            logFailure(error.getCause().getClass().getSimpleName());
        }

        Instant unknownAfter = unknownKid ? now.plus(unknownKidCooldown) : current.unknownKidAfter();
        snapshot = new Snapshot(keys, now.plus(refreshInterval), unknownAfter);
    }

    private FetchResult fetch() throws IOException, InterruptedException, ParseException {
        var response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
        try (var body = response.body()) {
            if (response.statusCode() != 200) {
                return new FetchResult(response.statusCode(), null);
            }
            byte[] bytes = body.readNBytes(MAX_BODY_BYTES);
            if (bytes.length == MAX_BODY_BYTES && body.read() != -1) {
                throw new IOException("JWKS response exceeds the size limit");
            }
            return new FetchResult(200, JWKSet.parse(new String(bytes, StandardCharsets.UTF_8)));
        }
    }

    private static void logFailure(String detail) {
        LOGGER.log(System.Logger.Level.WARNING, "JWKS refresh failed: " + detail);
    }

    private record FetchResult(int statusCode, JWKSet keys) {
    }

    private record Snapshot(JWKSet keys, Instant refreshAfter, Instant unknownKidAfter) {

        Optional<JWK> find(String kid) {
            return Optional.ofNullable(keys.getKeyByKeyId(kid));
        }

        boolean needsRefresh(String kid, Instant now) {
            return !now.isBefore(refreshAfter) || (!now.isBefore(unknownKidAfter) && find(kid).isEmpty());
        }
    }
}
