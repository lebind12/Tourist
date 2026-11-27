package dev.tourist.member.internal.session;

import java.sql.Types;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
@DependsOn("schemaMigrations")
class RefreshTokenStore {

    private final JdbcClient jdbc;

    RefreshTokenStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void insert(UUID id, UUID familyId, Instant startedAt, UUID accountId, byte[] hash, Instant now, Instant expiresAt) {
        jdbc.sql("""
                INSERT INTO member.refresh_token
                (id, family_id, family_started_at, account_id, token_hash, issued_at, expires_at)
                VALUES (:id, :familyId, :startedAt, :accountId, :hash, :now, :expiresAt)
                """)
                .param("id", id)
                .param("familyId", familyId)
                .param("startedAt", utc(startedAt))
                .param("accountId", accountId)
                .param("hash", hash, Types.BINARY)
                .param("now", utc(now))
                .param("expiresAt", utc(expiresAt))
                .update();
    }

    Optional<StoredToken> lock(byte[] hash) {
        // The first token is also the family lock. Every rotation or revocation locks it first.
        var family = jdbc.sql("""
                SELECT id FROM member.refresh_token
                WHERE id = (SELECT family_id FROM member.refresh_token WHERE token_hash = :hash)
                FOR UPDATE
                """).param("hash", hash, Types.BINARY).query(UUID.class).optional();
        if (family.isEmpty()) {
            return Optional.empty();
        }
        return jdbc.sql("""
                SELECT id, family_id, family_started_at, account_id, expires_at, used_at, revoked_at
                FROM member.refresh_token WHERE token_hash = :hash FOR UPDATE
                """).param("hash", hash, Types.BINARY)
                .query((row, number) -> new StoredToken(
                        row.getObject("id", UUID.class),
                        row.getObject("family_id", UUID.class),
                        instant(row.getObject("family_started_at", OffsetDateTime.class)),
                        row.getObject("account_id", UUID.class),
                        instant(row.getObject("expires_at", OffsetDateTime.class)),
                        instant(row.getObject("used_at", OffsetDateTime.class)),
                        instant(row.getObject("revoked_at", OffsetDateTime.class))))
                .optional();
    }

    void markUsed(UUID id, Instant now) {
        jdbc.sql("UPDATE member.refresh_token SET used_at = :now WHERE id = :id")
                .param("now", utc(now)).param("id", id).update();
    }

    void revokeFamily(UUID familyId, Instant now) {
        jdbc.sql("""
                UPDATE member.refresh_token SET revoked_at = :now
                WHERE family_id = :familyId AND revoked_at IS NULL
                """).param("now", utc(now)).param("familyId", familyId).update();
    }

    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    private static Instant instant(OffsetDateTime timestamp) {
        return timestamp == null ? null : timestamp.toInstant();
    }

    record StoredToken(UUID id, UUID familyId, Instant startedAt, UUID accountId, Instant expiresAt,
                       Instant usedAt, Instant revokedAt) {
    }
}
