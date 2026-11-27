package dev.tourist.shared.internal.auth;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.text.ParseException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;

import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import dev.tourist.shared.api.auth.JwksSource;

public class HttpJwksSource implements JwksSource {

    private final HttpRequest request;
    private final Clock clock;
    private final Duration refreshInterval;
    private final Duration unknownKidCooldown;
    private final HttpClient client;

    private JWKSet keys = new JWKSet();
    private Instant refreshAfter;
    private Instant unknownKidAfter = Instant.MIN;

    public HttpJwksSource(URI uri, Clock clock, HttpClient client) {
        this(uri, clock, Duration.ofMinutes(10), Duration.ofSeconds(60), client);
    }

    public HttpJwksSource(URI uri, Clock clock, Duration refreshInterval, Duration unknownKidCooldown,
            HttpClient client) {
        if (refreshInterval.isZero() || refreshInterval.isNegative()
                || unknownKidCooldown.isZero() || unknownKidCooldown.isNegative()) {
            throw new IllegalArgumentException("JWKS refresh intervals must be positive");
        }
        this.request = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofSeconds(5)).header("Accept", "application/json").GET().build();
        this.clock = clock;
        this.refreshInterval = refreshInterval;
        this.unknownKidCooldown = unknownKidCooldown;
        this.client = client;
        reload(clock.instant());
    }

    @Override
    public synchronized Optional<JWK> find(String kid) {
        Instant now = clock.instant();
        boolean unknown = keys.getKeyByKeyId(kid) == null;
        boolean periodic = !now.isBefore(refreshAfter);
        if (periodic || (unknown && !now.isBefore(unknownKidAfter))) {
            if (unknown) {
                unknownKidAfter = now.plus(unknownKidCooldown);
            }
            reload(now);
        }
        return Optional.ofNullable(keys.getKeyByKeyId(kid));
    }

    private void reload(Instant now) {
        refreshAfter = now.plus(refreshInterval);
        try {
            var response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 200) {
                keys = JWKSet.parse(response.body());
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } catch (IOException | ParseException error) {
            // Keep the last usable set when the configured endpoint cannot provide a new one.
        }
    }
}
