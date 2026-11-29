package dev.tourist.queue.internal;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AdminQueueCancellationTest {

    @Test
    void disconnectedBrowserDoesNotInterruptJwksLookup() throws Exception {
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var finished = new CountDownLatch(1);
        var interrupted = new AtomicBoolean();
        var tokens = mock(AdminQueueTokens.class);
        when(tokens.allows("test")).thenAnswer(call -> {
            started.countDown();
            try {
                release.await(3, TimeUnit.SECONDS);
            } catch (InterruptedException cancellation) {
                interrupted.set(true);
                Thread.currentThread().interrupt();
            } finally {
                finished.countDown();
            }
            return false;
        });
        var settings = new QueueSettings(null, null, null, "event", null, null, false, null);
        var controller = new AdminQueueController(null, tokens, new MockEnvironment(), settings);
        var request = controller.read("Bearer test").subscribe();
        try {
            assertTrue(started.await(3, TimeUnit.SECONDS));
            request.dispose();
        } finally {
            release.countDown();
        }
        assertTrue(finished.await(3, TimeUnit.SECONDS));
        assertFalse(interrupted.get());
    }
}
