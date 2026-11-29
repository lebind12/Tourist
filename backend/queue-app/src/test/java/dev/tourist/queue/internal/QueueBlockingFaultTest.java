package dev.tourist.queue.internal;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.context.TestPropertySource;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

@ExtendWith(OutputCaptureExtension.class)
@TestPropertySource(properties = "tourist.queue.faults.blocking-poll-ms=20")
class QueueBlockingFaultTest extends QueueRedisTest {

    @Test
    void blockHoundDetectsIntentionalSleepingOnTheHttpLoop(CapturedOutput output) throws Exception {
        var joined = request(POST, TICKETS);
        assertEquals(201, joined.statusCode(), joined.body());
        var ticket = JSON.readTree(joined.body());
        var poll = request(GET, TICKETS + "/" + ticket.get("id").asString());
        assertEquals(500, poll.statusCode(), poll.body());
        assertTrue(output.getAll().contains("Blocking call! java.lang.Thread.sleep"), output::getAll);
    }
}
