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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.util.JSONObjectUtils;
import dev.tourist.shared.api.auth.JwksSource;

public class HttpJwksSource implements JwksSource {

    private static final int MAX_BODY_BYTES = 64 * 1024;
    private static final Duration FETCH_TIMEOUT = Duration.ofSeconds(5);
    private static final Duration ADMIN_FETCH_TIMEOUT = Duration.ofSeconds(3);
    private static final Duration ADMIN_CACHE_TTL = Duration.ofMinutes(10);
    private static final Duration ADMIN_UNKNOWN_COOLDOWN = Duration.ofSeconds(30);
    private static final Duration ADMIN_FAILURE_BACKOFF = Duration.ofSeconds(5);
    private static final System.Logger LOGGER = System.getLogger(HttpJwksSource.class.getName());

    private final HttpRequest request;
    private final Clock clock;
    private final Duration refreshInterval;
    private final Duration unknownKidCooldown;
    private final HttpClient client;
    private final Duration fetchTimeout;
    private final AtomicBoolean refreshing = new AtomicBoolean();
    private volatile AdminSnapshot adminSnapshot = new AdminSnapshot(new JWKSet(), Instant.MIN, Instant.MIN, Instant.MIN);
    private volatile Snapshot snapshot = new Snapshot(new JWKSet(), Instant.MIN, Instant.MIN);

    /** The client must be configured with a connect timeout. */
    public HttpJwksSource(URI uri, Clock clock, HttpClient client) {
        this(uri, clock, Duration.ofMinutes(10), Duration.ofSeconds(60), client);
    }

    /** The client must be configured with a connect timeout. */
    public HttpJwksSource(URI uri, Clock clock, Duration refreshInterval, Duration unknownKidCooldown,
            HttpClient client) {
        this(uri, clock, refreshInterval, unknownKidCooldown, client, FETCH_TIMEOUT);
        reload(snapshot, clock.instant(), false);
    }

    public static JwksSource withAvailabilityCheck(URI uri, Clock clock, HttpClient client) {
        var source = new HttpJwksSource(uri, clock, ADMIN_CACHE_TTL, ADMIN_UNKNOWN_COOLDOWN, client, ADMIN_FETCH_TIMEOUT);
        return source::findAvailable;
    }

    private HttpJwksSource(URI uri, Clock clock, Duration refreshInterval, Duration unknownKidCooldown,
            HttpClient client, Duration fetchTimeout) {
        if (refreshInterval.isZero() || refreshInterval.isNegative()
                || unknownKidCooldown.isZero() || unknownKidCooldown.isNegative()) {
            throw new IllegalArgumentException("JWKS refresh intervals must be positive");
        }
        this.request = HttpRequest.newBuilder(uri)
                .timeout(fetchTimeout).header("Accept", "application/json").GET().build();
        this.clock = clock;
        this.refreshInterval = refreshInterval;
        this.unknownKidCooldown = unknownKidCooldown;
        this.client = client;
        this.fetchTimeout = fetchTimeout;
    }

    private Optional<JWK> findAvailable(String kid) {
        AdminSnapshot current = adminSnapshot;
        var key = current.freshKey(kid, clock.instant());
        return key.isPresent() ? key : refreshAdminKeys(kid);
    }

    private synchronized Optional<JWK> refreshAdminKeys(String kid) {
        AdminSnapshot current = adminSnapshot;
        Instant now = clock.instant();
        boolean fresh = now.isBefore(current.expiresAt());
        var key = current.freshKey(kid, now);
        if (key.isPresent()) return key;
        if (now.isBefore(current.retryAt())) throw new Unavailable();
        if (fresh && now.isBefore(current.unknownKidAfter())) return Optional.empty();

        JWKSet keys = load(true);
        Instant finished = clock.instant();
        if (keys == null) {
            adminSnapshot = new AdminSnapshot(current.keys(), current.expiresAt(), current.unknownKidAfter(),
                    finished.plus(ADMIN_FAILURE_BACKOFF));
            throw new Unavailable();
        }

        var found = Optional.ofNullable(keys.getKeyByKeyId(kid));
        Instant unknownAfter = fresh || found.isEmpty() ? finished.plus(unknownKidCooldown) : Instant.MIN;
        adminSnapshot = new AdminSnapshot(keys, finished.plus(refreshInterval), unknownAfter, Instant.MIN);
        return found;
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
        JWKSet keys = load(false);
        boolean firstSuccessfulLoad = current.refreshAfter().equals(Instant.MIN) && keys != null;
        Instant unknownAfter = unknownKid && !firstSuccessfulLoad
                ? now.plus(unknownKidCooldown) : current.unknownKidAfter();
        snapshot = new Snapshot(Objects.requireNonNullElse(keys, current.keys()), now.plus(refreshInterval), unknownAfter);
    }

    private JWKSet load(boolean admin) {
        var task = new FutureTask<>(() -> fetch(admin));
        Thread.startVirtualThread(task);
        try {
            var result = task.get(fetchTimeout.toNanos(), TimeUnit.NANOSECONDS);
            if (result.statusCode() == 200) return result.keys();
            logFailure("HTTP " + result.statusCode());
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
        return null;
    }

    private FetchResult fetch(boolean admin) throws IOException, InterruptedException, ParseException, JOSEException {
        var response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
        try (var body = response.body()) {
            if (response.statusCode() != 200) {
                return new FetchResult(response.statusCode(), null);
            }
            byte[] bytes = body.readNBytes(MAX_BODY_BYTES);
            if (bytes.length == MAX_BODY_BYTES && body.read() != -1) {
                throw new IOException("JWKS response exceeds the size limit");
            }
            String json = new String(bytes, StandardCharsets.UTF_8);
            return new FetchResult(200, admin ? parseAdminKeys(json) : JWKSet.parse(json));
        }
    }

    private static JWKSet parseAdminKeys(String json) throws ParseException, JOSEException {
        var rows = JSONObjectUtils.getJSONArray(JSONObjectUtils.parse(json), "keys");
        if (rows == null) throw new ParseException("Missing JWKS keys", 0);
        var keys = new ArrayList<JWK>();
        var ids = new HashSet<String>();
        for (var row : rows) {
            if (!(row instanceof Map<?, ?> fields) || !"EC".equals(fields.get("kty"))
                    || !"P-256".equals(fields.get("crv"))
                    || (fields.get("alg") != null && !"ES256".equals(fields.get("alg")))
                    || (fields.get("use") != null && !"sig".equals(fields.get("use")))
                    || fields.containsKey("d")) continue;
            if (!(fields.get("kid") instanceof String id) || id.isBlank() || !ids.add(id)
                    || !(fields.get("x") instanceof String x) || !(fields.get("y") instanceof String y)) {
                throw new ParseException("Invalid JWKS key", 0);
            }
            var key = ECKey.parse(Map.of("kty", "EC", "crv", "P-256", "kid", id, "x", x, "y", y));
            key.toECPublicKey();
            keys.add(key);
        }
        if (keys.isEmpty()) throw new ParseException("No ES256 verification keys", 0);
        return new JWKSet(keys);
    }

    private static void logFailure(String detail) {
        LOGGER.log(System.Logger.Level.WARNING, "JWKS refresh failed: " + detail);
    }

    private record FetchResult(int statusCode, JWKSet keys) {
    }

    public static final class Unavailable extends RuntimeException {
        private Unavailable() {
            super("JWKS lookup unavailable");
        }
    }

    private record AdminSnapshot(JWKSet keys, Instant expiresAt, Instant unknownKidAfter, Instant retryAt) {
        Optional<JWK> freshKey(String kid, Instant now) {
            return now.isBefore(expiresAt) ? Optional.ofNullable(keys.getKeyByKeyId(kid)) : Optional.empty();
        }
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
