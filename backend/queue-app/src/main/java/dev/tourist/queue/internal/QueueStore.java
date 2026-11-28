package dev.tourist.queue.internal;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;

import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

@Component
final class QueueStore {

    private static final RedisScript<List> SNAPSHOT = RedisScript.of("""
            return {tonumber(redis.call('GET', KEYS[1]) or 0), tonumber(redis.call('GET', KEYS[2]) or 0)}
            """, List.class);
    private final ReactiveStringRedisTemplate redis;

    QueueStore(ReactiveStringRedisTemplate redis) {
        this.redis = redis;
    }

    Mono<Long> join(String eventId) {
        return redis.opsForValue().increment(key(eventId, "last_seq"))
                .subscribeOn(Schedulers.boundedElastic());
    }

    Mono<Snapshot> snapshot(String eventId, Instant sampledAt) {
        return redis.execute(SNAPSHOT, List.of(key(eventId, "last_seq"), key(eventId, "pointer")), List.of())
                .subscribeOn(Schedulers.boundedElastic())
                .single()
                .map(values -> new Snapshot((Long) values.get(0), (Long) values.get(1), sampledAt));
    }

    static String key(String eventId, String suffix) {
        String slot = Base64.getUrlEncoder().withoutPadding().encodeToString(eventId.getBytes(StandardCharsets.UTF_8));
        return "holiday:{" + slot + "}:" + suffix;
    }

    record Snapshot(long lastSequence, long pointer, Instant sampledAt) {
    }
}
