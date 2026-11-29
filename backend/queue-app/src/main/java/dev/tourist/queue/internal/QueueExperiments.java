package dev.tourist.queue.internal;

import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.springframework.stereotype.Component;

@Component
final class QueueExperiments {

    private final QueueSettings.Faults faults;
    private final Counter polls;
    private final Timer processorDelay;
    private final AtomicLong lastTick = new AtomicLong();

    QueueExperiments(QueueSettings settings, MeterRegistry meters) {
        this.faults = settings.faults();
        polls = meters.counter("tourist.queue.poll.requests");
        processorDelay = meters.timer("tourist.queue.processor.delay");
    }

    int pollAfterMs(int normalInterval) {
        return faults.fixedPollAfterMs() > 0 ? faults.fixedPollAfterMs() : normalInterval;
    }

    void onPoll() {
        polls.increment();
        if (faults.blockingPollMs() > 0) {
            try {
                Thread.sleep(faults.blockingPollMs());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Injected poll delay interrupted", interrupted);
            }
        }
    }

    void onTick() {
        long now = System.nanoTime();
        long previous = lastTick.getAndSet(now);
        if (previous != 0) {
            processorDelay.record(Math.max(0, now - previous - TimeUnit.SECONDS.toNanos(1)), TimeUnit.NANOSECONDS);
        }
    }
}
