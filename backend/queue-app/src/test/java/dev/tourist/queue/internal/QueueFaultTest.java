package dev.tourist.queue.internal;

import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;

@TestPropertySource(properties = "tourist.queue.faults.fixed-poll-after-ms=250")
class QueueFaultTest extends QueueRedisTest {

    @Test
    void overridesPollIntervalAndExposesTheHttpLoopAndPollMeasurements() throws Exception {
        var joined = request(POST, TICKETS);
        assertEquals(201, joined.statusCode(), joined.body());
        var ticket = JSON.readTree(joined.body());
        assertEquals(250, ticket.get("pollAfterMs").asInt());
        var poll = request(GET, TICKETS + "/" + ticket.get("id").asString());
        assertEquals(200, poll.statusCode(), poll.body());
        assertEquals(250, JSON.readTree(poll.body()).get("pollAfterMs").asInt());
        assertMeasurement("tourist.queue.poll.requests");
        await().atMost(Duration.ofSeconds(3)).untilAsserted(() -> assertMeasurement("tourist.queue.event.loop.delay"));
    }

    private void assertMeasurement(String name) throws Exception {
        var response = request(GET, "/actuator/metrics/" + name);
        assertEquals(200, response.statusCode(), response.body());
        var count = JSON.readTree(response.body()).get("measurements").get(0);
        org.junit.jupiter.api.Assertions.assertTrue(count.get("value").asDouble() >= 1);
    }
}
