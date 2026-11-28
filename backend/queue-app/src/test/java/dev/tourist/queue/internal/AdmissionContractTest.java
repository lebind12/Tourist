package dev.tourist.queue.internal;

import java.time.Clock;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.junit.jupiter.api.Assertions.assertEquals;

class AdmissionContractTest extends QueueRedisTest {

    @Autowired ReactiveStringRedisTemplate redis;
    @Autowired Clock clock;

    @Test
    void admitsOnlyDuringPendingWindowAndRejectsTicketReuse() throws Exception {
        var ticket = request(POST, TICKETS);
        assertEquals(201, ticket.statusCode(), ticket.body());
        var body = JSON.readTree(ticket.body());
        long sequence = body.get("sequence").asLong();
        String ticketPath = TICKETS + "/" + body.get("id").asString();
        String path = ticketPath + "/admission";
        var tooEarly = request(POST, path);
        assertContract(HOLIDAY, POST, path, tooEarly, 409);
        assertEquals("NOT_YOUR_TURN", JSON.readTree(tooEarly.body()).get("code").asString());

        redis.opsForValue().set(QueueStore.key("demo", "pointer"), Long.toString(sequence)).block(Duration.ofSeconds(2));
        redis.opsForZSet().add(QueueStore.key("demo", "pending"), Long.toString(sequence),
                clock.instant().plusSeconds(10).toEpochMilli()).block(Duration.ofSeconds(2));
        var admission = request(POST, path);
        assertContract(HOLIDAY, POST, path, admission, 200);
        assertContract(HOLIDAY, POST, path, request(POST, path), 410);

        var invalid = TICKETS + "/forged/admission";
        assertContract(HOLIDAY, POST, invalid, request(POST, invalid), 404);
    }

    @Test
    void rejectsPendingAtItsDeadlineEvenBeforeCleanup() throws Exception {
        var ticket = JSON.readTree(request(POST, TICKETS).body());
        String sequence = ticket.get("sequence").asString();
        String ticketPath = TICKETS + "/" + ticket.get("id").asString();
        redis.opsForValue().set(QueueStore.key("demo", "pointer"), sequence).block(Duration.ofSeconds(2));
        redis.opsForZSet().add(QueueStore.key("demo", "pending"), sequence,
                clock.instant().toEpochMilli()).block(Duration.ofSeconds(2));

        String path = ticketPath + "/admission";
        var admission = request(POST, path);
        assertContract(HOLIDAY, POST, path, admission, 410);
        assertEquals("QUEUE_TICKET_EXPIRED", JSON.readTree(admission.body()).get("code").asString());
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(3)).untilAsserted(
                () -> assertContract(HOLIDAY, GET, ticketPath, request(GET, ticketPath), 410));
    }
}
