package dev.tourist.booking.auth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.member.internal.account.AccountService;
import dev.tourist.member.internal.session.RefreshException;
import dev.tourist.member.internal.session.SessionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;

import static dev.tourist.member.internal.session.RefreshException.Code.INVALID_REFRESH;
import static dev.tourist.member.internal.session.RefreshException.Code.REFRESH_REUSED;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

@SpringBootTest(classes = BookingApplication.class)
@Import(SessionServiceTest.TestClock.class)
class SessionServiceTest extends PostgresIntegrationTest {

    @Autowired private SessionService sessions;
    @Autowired private AccountService accounts;
    @Autowired private AdjustableClock clock;
    @Autowired private JdbcClient jdbc;
    private UUID accountId;

    @BeforeEach
    void setup() {
        clock.reset();
        accountId = accounts.startTrial().id();
    }

    @Test
    void rotatesARefreshToken() {
        var issued = sessions.open(accountId);
        var newToken = sessions.refresh(issued.refresh().value());

        assertThat(issued.refresh().value()).matches("[A-Za-z0-9_-]{43}");
        assertThat(newToken.rotated().orElseThrow().value()).isNotEqualTo(issued.refresh().value());
        assertThat(newToken.accountId()).isEqualTo(accountId);
        assertThat(countTokens()).isEqualTo(2);
        assertThat(jdbc.sql("select octet_length(token_hash) from member.refresh_token where account_id = :id")
                .param("id", accountId).query(Integer.class).list()).containsExactly(32, 32);
    }

    @Test
    void reuseWithinTenSecondsIssuesOnlyAnAccessToken() {
        String initial = sessions.open(accountId).refresh().value();
        var rotated = sessions.refresh(initial);
        clock.advance(Duration.ofSeconds(10));

        var grace = sessions.refresh(initial);
        assertThat(grace.rotated()).isEmpty();
        assertThat(grace.access().token()).isNotEqualTo(rotated.access().token());
        assertThat(countTokens()).isEqualTo(2);
    }

    @Test
    void lateReuseRevokesTheWholeFamily() {
        String initial = sessions.open(accountId).refresh().value();
        String current = sessions.refresh(initial).rotated().orElseThrow().value();
        clock.advance(Duration.ofSeconds(11));

        rejects(initial, REFRESH_REUSED);
        rejects(current, INVALID_REFRESH);
        assertThat(jdbc.sql("select count(*) from member.refresh_token where account_id = :id and revoked_at is not null")
                .param("id", accountId).query(Long.class).single()).isEqualTo(2);
    }

    @Test
    void expiresAtFourteenDays() {
        var opened = sessions.open(accountId);
        assertThat(opened.refresh().maxAgeSeconds()).isEqualTo(Duration.ofDays(14).toSeconds());
        clock.advance(Duration.ofDays(14));
        rejects(opened.refresh().value(), INVALID_REFRESH);
    }

    @Test
    void expiresAtThirtyDaysEvenAfterRotation() {
        String token = sessions.open(accountId).refresh().value();
        clock.advance(Duration.ofDays(13));
        token = sessions.refresh(token).rotated().orElseThrow().value();
        clock.advance(Duration.ofDays(13));
        var rotated = sessions.refresh(token).rotated().orElseThrow();

        assertThat(rotated.maxAgeSeconds()).isEqualTo(Duration.ofDays(4).toSeconds());
        clock.advance(Duration.ofDays(4));
        rejects(rotated.value(), INVALID_REFRESH);
    }

    @Test
    void logoutRevokesTheFamily() {
        String start = sessions.open(accountId).refresh().value();
        String current = sessions.refresh(start).rotated().orElseThrow().value();
        sessions.logOut(current);
        rejects(current, INVALID_REFRESH);
        rejects(start, INVALID_REFRESH);
    }

    @Test
    void concurrentRefreshesBothSucceedAndRotateOnce() throws Exception {
        String token = sessions.open(accountId).refresh().value();
        var gate = new CyclicBarrier(2);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = workers.submit(() -> {
                gate.await(5, TimeUnit.SECONDS);
                return sessions.refresh(token);
            });
            var second = workers.submit(() -> {
                gate.await(5, TimeUnit.SECONDS);
                return sessions.refresh(token);
            });
            var firstResult = first.get(10, TimeUnit.SECONDS);
            var secondResult = second.get(10, TimeUnit.SECONDS);
            assertThat(firstResult.rotated().isPresent()).isNotEqualTo(secondResult.rotated().isPresent());
            assertThat(firstResult.access().token()).isNotEqualTo(secondResult.access().token());
            assertThat(countTokens()).isEqualTo(2);
            var current = firstResult.rotated().or(secondResult::rotated).orElseThrow();
            assertThat(sessions.refresh(current.value()).rotated()).isPresent();
        }
    }

    private long countTokens() {
        return jdbc.sql("select count(*) from member.refresh_token where account_id = :id")
                .param("id", accountId).query(Long.class).single();
    }

    private void rejects(String token, RefreshException.Code reason) {
        assertThat(assertThrows(RefreshException.class, () -> sessions.refresh(token)).code()).isEqualTo(reason);
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TestClock {
        @Bean
        @Primary
        AdjustableClock sessionClock() {
            return new AdjustableClock();
        }
    }

    static final class AdjustableClock extends Clock {
        private volatile Instant instant;

        void reset() {
            instant = Instant.parse("2026-11-28T00:00:00Z");
        }

        void advance(Duration duration) {
            instant = instant.plus(duration);
        }

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(instant, zone); }
        @Override public Instant instant() { return instant; }
    }
}
