package dev.tourist.member.internal.admin;

import java.time.Clock;
import java.time.Instant;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AdminLoginLimitTest {
    @Test
    void fullTableAdmitsANewPeerAndRetainsOtherActiveLimits() {
        Clock clock = mock(Clock.class);
        when(clock.instant()).thenReturn(Instant.EPOCH);
        var limit = new AdminLoginLimit(clock);
        for (int peer = 0; peer < 4096; peer++) {
            assertThat(limit.retryAfter("peer-" + peer)).isZero();
        }
        for (int attempt = 1; attempt < 8; attempt++) {
            assertThat(limit.retryAfter("peer-0")).isZero();
            assertThat(limit.retryAfter("peer-1")).isZero();
        }
        assertThat(limit.retryAfter("peer-0")).isEqualTo(60);
        assertThat(limit.retryAfter("peer-1")).isEqualTo(60);
        assertThat(limit.retryAfter("new-peer")).isZero();
        assertThat(limit.retryAfter("peer-1")).isEqualTo(60);
        assertThat(limit.retryAfter("peer-0")).isZero();
        assertThat(limit.retryAfter("peer-1")).isZero();
    }

    @Test
    void discardsExpiredEntriesBeforeEvictingAnActiveWindow() {
        Clock clock = mock(Clock.class);
        when(clock.instant()).thenReturn(Instant.EPOCH);
        var limit = new AdminLoginLimit(clock);
        for (int peer = 0; peer < 4095; peer++) {
            assertThat(limit.retryAfter("peer-" + peer)).isZero();
        }
        when(clock.instant()).thenReturn(Instant.EPOCH.plusSeconds(59));
        for (int attempt = 0; attempt < 8; attempt++) {
            assertThat(limit.retryAfter("active")).isZero();
        }
        when(clock.instant()).thenReturn(Instant.EPOCH.plusSeconds(60));
        assertThat(limit.retryAfter("new-peer")).isZero();
        assertThat(limit.retryAfter("active")).isEqualTo(59);
    }
}
