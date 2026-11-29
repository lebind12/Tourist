package dev.tourist.queue.internal;

import java.time.Clock;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import reactor.core.publisher.Flux;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.junit.jupiter.api.Assertions.assertEquals;

class QueueContractTest extends QueueRedisTest {

    @Autowired QueueService queue;
    @Autowired QueueStore store;
    @Autowired QueueEventCatalog catalog;
    @Autowired Clock clock;

    @Test
    void joinsWithIncreasingSequenceAndPollsItsPosition() throws Exception {
        var timeout = Duration.ofSeconds(5);
        var path = TICKETS.replace("/demo/", "/rank/");
        var first = request(POST, path);
        var second = request(POST, path);
        assertContract(HOLIDAY, POST, path, first, 201);
        assertContract(HOLIDAY, POST, path, second, 201);
        assertEquals(JSON.readTree(first.body()).get("sequence").asLong() + 1,
                JSON.readTree(second.body()).get("sequence").asLong());

        var tickets = Flux.range(3, 104).concatMap(index -> queue.join("rank", true)).collectList().block(timeout);
        assertEquals(2, store.advance(catalog.event("rank"), "rank-test", clock.instant()).block(timeout));
        queue.refresh().block(timeout);

        assertRank(path, tickets.get(9).id(), 10, 94, 1000);
        assertRank(path, tickets.get(10).id(), 11, 93, 2000);
        assertRank(path, tickets.get(99).id(), 100, 4, 2000);
        assertRank(path, tickets.get(100).id(), 101, 3, 5000);
    }

    private void assertRank(String path, String ticket, int rank, int behind, int interval) throws Exception {
        String ticketPath = path + "/" + ticket;
        var response = request(GET, ticketPath);
        assertContract(HOLIDAY, GET, ticketPath, response, 200);
        var body = JSON.readTree(response.body());
        assertEquals("WAITING", body.get("status").asString());
        assertEquals(rank, body.get("position").asInt());
        assertEquals(behind, body.get("behind").asInt());
        assertEquals(interval, body.get("pollAfterMs").asInt());
    }

    @Test
    void rejectsJoiningAnUnopenedOrUnknownEvent() throws Exception {
        var unopened = TICKETS.replace("/demo/", "/future/");
        var unknown = TICKETS.replace("/demo/", "/unknown/");
        var conflict = request(POST, unopened);
        assertContract(HOLIDAY, POST, unopened, conflict, 409);
        assertEquals("EVENT_NOT_OPEN", JSON.readTree(conflict.body()).get("code").asString());
        assertContract(HOLIDAY, POST, unknown, request(POST, unknown), 404);
    }

    @Test
    void rejectsForgedAndCrossEventTickets() throws Exception {
        var joined = request(POST, TICKETS);
        assertEquals(201, joined.statusCode(), joined.body());
        var ticket = JSON.readTree(joined.body()).get("id").asString();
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
