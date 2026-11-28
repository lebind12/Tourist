package dev.tourist.queue.internal;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

@Component
final class QueueStore {

    private static final RedisScript<List> SNAPSHOT = RedisScript.of("""
            return {tonumber(redis.call('GET', KEYS[1]) or 0), tonumber(redis.call('GET', KEYS[2]) or 0),
                    redis.call('ZRANGE', KEYS[3], 0, -1, 'WITHSCORES'),
                    redis.call('ZRANGE', KEYS[4], 0, -1, 'WITHSCORES')}
            """, List.class);
    private static final RedisScript<Long> ADVANCE = load("advance.lua", Long.class);
    private static final RedisScript<Long> ADMIT = load("admit.lua", Long.class);
    private static final RedisScript<Long> JOIN = load("join.lua", Long.class);
    private static final RedisScript<Long> REMEMBER_PRESENCE = load("remember_presence.lua", Long.class);
    private static final RedisScript<List> MONITOR = load("monitor.lua", List.class);
    private final ReactiveStringRedisTemplate redis;

    QueueStore(ReactiveStringRedisTemplate redis) {
        this.redis = redis;
    }

    Mono<Long> join(String eventId, boolean simulated) {
        return execute(JOIN, eventId, List.of("last_seq", "waiting_bot", "actors", "stats"),
                List.of(simulated ? "bot" : "actual"));
    }

    Mono<Long> rememberPresence(String eventId, long sequence, String fingerprint) {
        return execute(REMEMBER_PRESENCE, eventId, List.of("pointer", "pending", "active", "waiting_actual", "actors"),
                List.of(Long.toString(sequence), fingerprint));
    }

    Mono<Snapshot> snapshot(String eventId, Instant sampledAt) {
        return execute(SNAPSHOT, eventId, List.of("last_seq", "pointer", "pending", "active"), List.of())
                .map(values -> new Snapshot((Long) values.get(0), (Long) values.get(1),
                        deadlines((List<?>) values.get(2)), deadlines((List<?>) values.get(3)), sampledAt));
    }

    Mono<Long> advance(QueueSettings.Event event, String owner, Instant now) {
        return execute(ADVANCE, event.id(), List.of("last_seq", "pointer", "pending", "active", "lease", "tick",
                        "waiting_bot", "waiting_actual", "actors", "stats", "recent_expired"),
                List.of(owner, Long.toString(now.toEpochMilli()), Integer.toString(event.capacity()),
                        Integer.toString(event.isOpen(now) ? event.maxPerSecond() : 0)));
    }

    Mono<Long> admit(String eventId, long sequence, Instant now) {
        return execute(ADMIT, eventId, List.of("pointer", "pending", "active", "stats"),
                List.of(Long.toString(sequence), Long.toString(now.toEpochMilli())));
    }

    Mono<QueueMonitor.Readings> monitor(String eventId, Instant now) {
        return execute(MONITOR, eventId, List.of("last_seq", "pointer", "pending", "active",
                        "waiting_bot", "waiting_actual", "actors", "stats", "recent_expired"),
                List.of(Long.toString(now.toEpochMilli())))
                .map(QueueMonitor.Readings::fromRedis);
    }

    private <T> Mono<T> execute(RedisScript<T> script, String eventId, List<String> suffixes, List<String> arguments) {
        var keys = suffixes.stream().map(suffix -> key(eventId, suffix)).toList();
        return redis.execute(script, keys, arguments)
                .subscribeOn(Schedulers.boundedElastic())
                .single();
    }

    private static <T> RedisScript<T> load(String name, Class<T> resultType) {
        try {
            return RedisScript.of(new ClassPathResource("redis/" + name)
                    .getContentAsString(StandardCharsets.UTF_8), resultType);
        } catch (IOException error) {
            throw new UncheckedIOException("Could not load Redis script " + name, error);
        }
    }

    private static Map<Long, Long> deadlines(List<?> values) {
        var deadlines = new HashMap<Long, Long>();
        for (int index = 0; index < values.size(); index += 2) {
            deadlines.put(Long.parseLong(values.get(index).toString()), Long.parseLong(values.get(index + 1).toString()));
        }
        return Map.copyOf(deadlines);
    }

    static String key(String eventId, String suffix) {
        String slot = Base64.getUrlEncoder().withoutPadding().encodeToString(eventId.getBytes(StandardCharsets.UTF_8));
        return "holiday:{" + slot + "}:" + suffix;
    }

    record Snapshot(long lastSequence, long pointer, Map<Long, Long> pending, Map<Long, Long> active, Instant sampledAt) {
    }
}
