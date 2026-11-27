package dev.tourist.member.internal.account;

import java.sql.Types;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

import org.postgresql.util.PSQLException;
import org.springframework.context.annotation.DependsOn;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
@DependsOn("schemaMigrations")
class AccountRepository {

    private static final RowMapper<Account> ACCOUNT_ROW = (row, number) -> new Account(
            row.getObject("id", UUID.class),
            row.getString("email"),
            row.getString("password_hash"),
            row.getString("display_name"),
            Account.Kind.valueOf(row.getString("kind").toUpperCase(Locale.ROOT)),
            row.getObject("created_at", OffsetDateTime.class).toInstant());

    private final JdbcClient jdbc;

    AccountRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void insert(Account account) {
        try {
            jdbc.sql("""
                    INSERT INTO member.account (id, email, password_hash, display_name, kind, created_at)
                    VALUES (:id, :email, :passwordHash, :displayName, :kind, :createdAt)
                    """)
                    .param("id", account.id())
                    .param("email", account.email(), Types.VARCHAR)
                    .param("passwordHash", account.passwordHash(), Types.VARCHAR)
                    .param("displayName", account.displayName())
                    .param("kind", account.kind().value())
                    .param("createdAt", account.createdAt().atOffset(ZoneOffset.UTC))
                    .update();
        } catch (DuplicateKeyException error) {
            if (error.getMostSpecificCause() instanceof PSQLException postgres
                    && postgres.getServerErrorMessage() != null
                    && "account_lower_email_unique".equals(postgres.getServerErrorMessage().getConstraint())) {
                throw new EmailTakenException();
            }
            throw error;
        }
    }

    Optional<Account> findById(UUID id) {
        return jdbc.sql("""
                SELECT id, email, password_hash, display_name, kind, created_at
                FROM member.account
                WHERE id = :id
                """)
                .param("id", id)
                .query(ACCOUNT_ROW)
                .optional();
    }

    Optional<Account> findByEmail(String email) {
        return jdbc.sql("""
                SELECT id, email, password_hash, display_name, kind, created_at
                FROM member.account
                WHERE email IS NOT NULL AND lower(email) = :email
                """)
                .param("email", email)
                .query(ACCOUNT_ROW)
                .optional();
    }
}
