package dev.tourist.booking.auth;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.member.api.MemberDirectory;
import dev.tourist.member.internal.account.AccountService;
import dev.tourist.member.internal.account.EmailTakenException;
import dev.tourist.member.internal.account.InvalidCredentialsException;
import dev.tourist.member.internal.account.ValidationFailedException;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.boot.test.context.SpringBootTest.WebEnvironment.RANDOM_PORT;

@SpringBootTest(classes = BookingApplication.class, webEnvironment = RANDOM_PORT)
@Import(AccountServiceTest.FixedTime.class)
class AccountServiceTest extends PostgresIntegrationTest {

    private static final String PASSWORD = "tourist-test-password";
    private static final Instant NOW = Instant.parse("2026-11-28T00:00:00Z");

    @TestConfiguration(proxyBeanMethods = false)
    static class FixedTime {
        @Bean
        @Primary
        Clock fixedClock() {
            return Clock.fixed(NOW, ZoneOffset.UTC);
        }
    }

    @Autowired
    private AccountService accounts;

    @Autowired
    private MemberDirectory directory;

    @Autowired
    private JdbcClient jdbc;

    @Test
    void signUpNormalizesEmail() {
        var account = accounts.signUp(" Demo@Tourist.dev ", PASSWORD, "  Traveler  ");

        assertEquals("demo@tourist.dev", account.email());
        assertEquals("Traveler", account.displayName());
        assertEquals(account.id(), accounts.authenticate(" DEMO@TOURIST.DEV ", PASSWORD).id());
    }

    @Test
    void duplicateEmailIgnoringCaseIsRejected() {
        accounts.signUp("duplicate@tourist.dev", PASSWORD, "Original");

        var error = assertThrows(EmailTakenException.class,
                () -> accounts.signUp("DUPLICATE@TOURIST.DEV", PASSWORD, "Duplicate"));
        assertNull(error.getCause());
    }

    @Test
    void concurrentSignUpsCreateOneAccount() throws Exception {
        var gate = new CyclicBarrier(2);
        Callable<Boolean> signUp = () -> {
            gate.await(10, TimeUnit.SECONDS);
            try {
                accounts.signUp("race@tourist.dev", PASSWORD, "Traveler");
                return true;
            } catch (EmailTakenException expected) {
                return false;
            }
        };
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(signUp);
            var second = executor.submit(signUp);

            assertNotEquals(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
        }
        assertEquals(1, jdbc.sql("select count(*) from member.account where email = 'race@tourist.dev'")
                .query(Integer.class).single());
    }

    @Test
    void passwordLengthIsValidated() {
        assertThrows(ValidationFailedException.class,
                () -> accounts.signUp("short@tourist.dev", "x".repeat(7), "Traveler"));
        assertThrows(ValidationFailedException.class,
                () -> accounts.signUp("long@tourist.dev", "x".repeat(65), "Traveler"));
    }

    @Test
    void trialAccountHasNoEmail() {
        var trial = accounts.startTrial();
        var profile = directory.find(trial.id()).orElseThrow();

        assertEquals("trial", profile.kind());
        assertTrue(profile.displayName().matches("체험 사용자 [0-9]{4}"));
        assertNull(profile.email());
        assertTrue(jdbc.sql("select password_hash is null from member.account where id = :id")
                .param("id", trial.id()).query(Boolean.class).single());
    }

    @Test
    void authenticateRejectsUnknownAndWrongPasswordAlike() {
        accounts.signUp("existing@tourist.dev", PASSWORD, "Traveler");

        var unknown = assertThrows(InvalidCredentialsException.class,
                () -> accounts.authenticate("unknown@tourist.dev", PASSWORD));
        var wrongPassword = assertThrows(InvalidCredentialsException.class,
                () -> accounts.authenticate("existing@tourist.dev", "wrong-password"));
        var overlongPassword = assertThrows(InvalidCredentialsException.class,
                () -> accounts.authenticate("existing@tourist.dev", "😀".repeat(64)));

        assertEquals(unknown.getMessage(), wrongPassword.getMessage());
        assertEquals(unknown.getMessage(), overlongPassword.getMessage());
    }

    @Test
    void passwordIsNotStoredInPlain() {
        var account = accounts.signUp("hash@tourist.dev", PASSWORD, "Traveler");

        var hash = jdbc.sql("select password_hash from member.account where id = :id")
                .param("id", account.id()).query(String.class).single();
        assertNotEquals(PASSWORD, hash);
        assertTrue(hash.startsWith("$2"));
        assertEquals("10", hash.split("\\$")[2]);
    }

    @Test
    void passwordAtMaximumCodePointsStillCannotExceed72Utf8Bytes() {
        var overlong = "x".repeat(61) + "😀".repeat(3);

        assertThrows(ValidationFailedException.class,
                () -> accounts.signUp("bytes@tourist.dev", overlong, "Traveler"));

        var atLimit = "x".repeat(60) + "한".repeat(4);
        var account = accounts.signUp("bytes@tourist.dev", atLimit, "Traveler");
        assertEquals(account.id(), accounts.authenticate(account.email(), atLimit).id());
    }

    @Test
    void displayNameCannotBeOnlyWhitespace() {
        assertThrows(ValidationFailedException.class,
                () -> accounts.signUp("blank-name@tourist.dev", PASSWORD, " \t\u00a0 "));
    }

    @Test
    void displayNameAccepts20EmojiAfterTrimming() {
        var name = "😀".repeat(20);
        var account = accounts.signUp("emoji@tourist.dev", PASSWORD, " " + name + " ");

        assertEquals(name, account.displayName());
        assertThrows(ValidationFailedException.class,
                () -> accounts.signUp("long-name@tourist.dev", PASSWORD, name + "😀"));
    }

    @Test
    void displayNameRejectsControls() {
        for (var name : new String[] {"Alice\tBob", "\tAlice", "Alice\u200E", "Alice\u202E", "Alice\u2069"}) {
            assertThrows(ValidationFailedException.class,
                    () -> accounts.signUp("control@tourist.dev", PASSWORD, name));
        }
    }

    @Test
    void createdAtUsesInjectedClock() {
        var account = accounts.startTrial();

        assertEquals(NOW, account.createdAt());
        assertEquals(NOW, jdbc.sql("select created_at from member.account where id = :id")
                .param("id", account.id())
                .query((row, number) -> row.getObject(1, java.time.OffsetDateTime.class).toInstant()).single());
    }

    @Test
    void databaseRejectsInvalidKind() {
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.sql("""
                insert into member.account (id, display_name, kind, created_at)
                values (:id, 'Traveler', 'unknown', now())
                """).param("id", UUID.randomUUID()).update());
    }

    @Test
    void emailFormatAndLengthAreValidatedAfterTrimming() {
        var atLimit = "x".repeat(64) + "@" + "a".repeat(63) + "." + "b".repeat(63) + "." + "c".repeat(61);
        var tooLong = atLimit + "c";

        assertThrows(ValidationFailedException.class,
                () -> accounts.signUp("not-an-email", PASSWORD, "Traveler"));
        assertThrows(ValidationFailedException.class,
                () -> accounts.signUp(tooLong, PASSWORD, "Traveler"));
        assertEquals(atLimit, accounts.signUp(" " + atLimit + " ", PASSWORD, "Traveler").email());
    }

    @Test
    void directoryReturnsEmptyForMissingAccount() {
        assertTrue(directory.find(UUID.randomUUID()).isEmpty());
    }
}
