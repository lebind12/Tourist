package dev.tourist.queue.internal;

import org.junit.jupiter.api.Test;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class QueueContractTest extends QueueRedisTest {

    @Test
    void joinsWithIncreasingSequenceAndPollsItsPosition() throws Exception {
        var first = request(POST, TICKETS);
        var second = request(POST, TICKETS);
        assertContract(HOLIDAY, POST, TICKETS, first, 201);
        assertContract(HOLIDAY, POST, TICKETS, second, 201);
        var firstTicket = JSON.readTree(first.body());
        assertEquals(firstTicket.get("sequence").asLong() + 1, JSON.readTree(second.body()).get("sequence").asLong());
        var path = TICKETS + "/" + firstTicket.get("id").asText();
        var position = request(GET, path);
        assertContract(HOLIDAY, GET, path, position, 200);
        assertTrue(JSON.readTree(position.body()).get("pollAfterMs").asInt() > 0);
    }

    @Test
    void rejectsJoiningAnUnopenedOrUnknownEvent() throws Exception {
        var unopened = TICKETS.replace("/demo/", "/future/");
        var unknown = TICKETS.replace("/demo/", "/unknown/");
        var conflict = request(POST, unopened);
        assertContract(HOLIDAY, POST, unopened, conflict, 409);
        assertEquals("EVENT_NOT_OPEN", JSON.readTree(conflict.body()).get("code").asText());
        assertContract(HOLIDAY, POST, unknown, request(POST, unknown), 404);
    }

    @Test
    void rejectsForgedAndCrossEventTickets() throws Exception {
        var joined = request(POST, TICKETS);
        assertEquals(201, joined.statusCode(), joined.body());
        var ticket = JSON.readTree(joined.body()).get("id").asText();
        int signature = ticket.lastIndexOf('.') + 1;
        String forged = (ticket.charAt(signature) == 'A' ? "B" : "A") + ticket.substring(signature + 1);
        var tamperedPath = TICKETS + "/" + ticket.substring(0, signature) + forged;
        var wrongEvent = TICKETS.replace("/demo/", "/future/") + "/" + ticket;
        assertContract(HOLIDAY, GET, tamperedPath, request(GET, tamperedPath), 404);
        assertContract(HOLIDAY, GET, wrongEvent, request(GET, wrongEvent), 404);
    }

    @Test
    void pollsFromMemoryWhileRedisCannotRespond() throws Exception {
        var joined = request(POST, TICKETS);
        assertEquals(201, joined.statusCode(), joined.body());
        String path = TICKETS + "/" + JSON.readTree(joined.body()).get("id").asString();
        var docker = REDIS.getDockerClient();
        docker.pauseContainerCmd(REDIS.getContainerId()).exec();
        try {
            assertContract(HOLIDAY, GET, path, request(GET, path), 200);
        } finally {
            docker.unpauseContainerCmd(REDIS.getContainerId()).exec();
        }
    }
}
