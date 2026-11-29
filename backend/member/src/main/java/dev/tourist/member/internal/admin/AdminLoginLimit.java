package dev.tourist.member.internal.admin;

import java.time.Clock;
import java.util.HashMap;
import java.util.Map;

final class AdminLoginLimit {

    private static final int ATTEMPTS_PER_WINDOW = 8;
    private static final long WINDOW_SECONDS = 60;
    private static final int MAX_PEERS = 4096;

    private final Clock clock;
    private final Map<String, Window> peers = new HashMap<>();

    AdminLoginLimit(Clock clock) {
        this.clock = clock;
    }

    synchronized long retryAfter(String peer) {
        long now = clock.instant().getEpochSecond();
        var window = peers.get(peer);
        if (window == null || window.expiresAt() <= now) {
            if (peers.size() >= MAX_PEERS) {
                peers.values().removeIf(old -> old.expiresAt() <= now);
                if (peers.size() >= MAX_PEERS) return WINDOW_SECONDS;
            }
            peers.put(peer, new Window(now + WINDOW_SECONDS, 1));
            return 0;
        }
        if (window.attempts() >= ATTEMPTS_PER_WINDOW) {
            return window.expiresAt() - now;
        }
        peers.put(peer, new Window(window.expiresAt(), window.attempts() + 1));
        return 0;
    }

    private record Window(long expiresAt, int attempts) {}
}
