package dev.tourist.member.internal.session;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

import dev.tourist.member.internal.token.AccessTokenIssuer;
import dev.tourist.member.internal.token.AccessTokenIssuer.IssuedAccessToken;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static dev.tourist.member.internal.session.RefreshException.Code.INVALID_REFRESH;
import static dev.tourist.member.internal.session.RefreshException.Code.REFRESH_REUSED;

@Service
public class SessionService {

    private static final Duration TOKEN_LIFETIME = Duration.ofDays(14);
    private static final Duration FAMILY_LIFETIME = Duration.ofDays(30);
    private static final Duration GRACE = Duration.ofSeconds(10);
    private static final Pattern REFRESH_TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
    private final SecureRandom random = new SecureRandom();
    private final RefreshTokenStore store;
    private final AccessTokenIssuer issuer;
    private final Clock clock;

    SessionService(RefreshTokenStore store, AccessTokenIssuer issuer, Clock clock) {
        this.store = store;
        this.issuer = issuer;
        this.clock = clock;
    }

    @Transactional
    public IssuedSession open(UUID accountId) {
        UUID root = UUID.randomUUID();
        Instant now = now();
        var refresh = insert(root, root, now, accountId, now);
        return new IssuedSession(accountId, issuer.issue(accountId), refresh);
    }

    @Transactional(noRollbackFor = RefreshException.class)
    public RefreshResult refresh(String rawToken) {
        var token = lock(rawToken).orElseThrow(() -> new RefreshException(INVALID_REFRESH));
        Instant now = now();
        if (!active(token, now)) {
            throw new RefreshException(INVALID_REFRESH);
        }
        if (token.usedAt() != null) {
            if (now.isAfter(token.usedAt().plus(GRACE))) {
                store.revokeFamily(token.familyId(), now);
                throw new RefreshException(REFRESH_REUSED);
            }
            return new RefreshResult(token.accountId(), issuer.issue(token.accountId()), Optional.empty());
        }

        store.markUsed(token.id(), now);
        var rotated = insert(UUID.randomUUID(), token.familyId(), token.startedAt(), token.accountId(), now);
        return new RefreshResult(token.accountId(), issuer.issue(token.accountId()), Optional.of(rotated));
    }

    @Transactional
    public void logOut(String rawToken) {
        lock(rawToken).ifPresent(token -> {
            Instant now = now();
            if (active(token, now)) {
                store.revokeFamily(token.familyId(), now);
            }
        });
    }

    private Optional<RefreshTokenStore.StoredToken> lock(String raw) {
        return raw != null && REFRESH_TOKEN.matcher(raw).matches() ? store.lock(hash(raw)) : Optional.empty();
    }

    private static boolean active(RefreshTokenStore.StoredToken token, Instant now) {
        return token.revokedAt() == null && now.isBefore(token.expiresAt());
    }

    private RefreshCredential insert(UUID id, UUID family, Instant startedAt, UUID accountId, Instant now) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String raw = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant limit = startedAt.plus(FAMILY_LIFETIME);
        Instant expiresAt = now.plus(TOKEN_LIFETIME);
        if (expiresAt.isAfter(limit)) {
            expiresAt = limit;
        }
        store.insert(id, family, startedAt, accountId, hash(raw), now, expiresAt);
        return new RefreshCredential(raw, Duration.between(now, expiresAt).toSeconds());
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    private static byte[] hash(String raw) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(raw.getBytes(StandardCharsets.US_ASCII));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 is unavailable", error);
        }
    }

    public record RefreshCredential(String value, long maxAgeSeconds) {
        @Override
        public String toString() {
            return "RefreshCredential[maxAgeSeconds=" + maxAgeSeconds + "]";
        }
    }

    public record IssuedSession(UUID accountId, IssuedAccessToken access, RefreshCredential refresh) {
    }

    public record RefreshResult(UUID accountId, IssuedAccessToken access, Optional<RefreshCredential> rotated) {
    }
}
