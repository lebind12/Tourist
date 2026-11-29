package dev.tourist.queue.internal;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

@Service
final class QueueMonitor {

    private final QueueEventCatalog catalog;
    private final QueueStore store;
    private final QueueSettings settings;
    private final Clock clock;

    QueueMonitor(QueueEventCatalog catalog, QueueStore store, QueueSettings settings, Clock clock) {
        this.catalog = catalog;
        this.store = store;
        this.settings = settings;
        this.clock = clock;
    }

    Mono<Monitor> read() {
        Instant now = clock.instant();
        var event = catalog.availableEvent(settings.monitorEventId());
        var counts = catalog.bookingStages(settings.monitorEventId());
        return event == null ? Mono.just(monitor(now, 0, Readings.empty(), counts))
                : store.monitor(event, now).map(reading -> monitor(now, event.capacity(), reading, counts));
    }

    private static Monitor monitor(Instant now, int capacity, Readings reading, QueueEventCatalog.BookingStages counts) {
        long totalWaiting = Math.max(0, reading.tail() - reading.pointer());
        var waiting = new Count(Math.max(0, totalWaiting - reading.waitingBot()), reading.waitingBot());
        var flows = new ArrayList<Flow>();
        for (var sample : reading.waitingSamples()) {
            double progress = 1 - (double) (sample.sequence() - reading.pointer()) / Math.max(1, totalWaiting);
            flows.add(sample.flow(Stage.WAITING, progress));
        }
        appendBots(flows, Stage.WAITING, waiting.simulated(), 150);
        appendSamples(flows, Stage.PENDING, reading.pendingSamples(), now, 10000);
        appendSamples(flows, Stage.ADMITTED, reading.activeSamples(), now, 600000);
        appendSamples(flows, Stage.EXPIRED, reading.expiredSamples(), now, 0);

        Instant bucketStart = now.truncatedTo(ChronoUnit.MINUTES).minus(9, ChronoUnit.MINUTES);
        var trend = new ArrayList<Trend>();
        for (var count : reading.minuteCounts()) {
            trend.add(new Trend(bucketStart, count.issued(), count.expired()));
            bucketStart = bucketStart.plus(1, ChronoUnit.MINUTES);
        }
        var stages = new Stages(new Count(counts.seatSelection(), 0), new Count(counts.hold(), 0),
                new Count(counts.paymentComplete(), 0));
        return new Monitor(now, 2000, waiting, reading.active(), reading.pending(), reading.issuedLastSecond(),
                reading.expired(), Math.max(0, capacity - reading.pending() - reading.active()),
                new Totals(reading.issued(), reading.simulatedArrivals()), stages, flows, trend);
    }

    private static void appendSamples(List<Flow> flows, Stage stage, List<Sample> samples, Instant now, long lifespan) {
        int botCount = 0;
        for (var sample : samples) {
            if ("bot".equals(sample.marker())) {
                botCount++;
            } else {
                double progress = lifespan == 0 ? 1 : 1 - (double) (sample.deadline() - now.toEpochMilli()) / lifespan;
                flows.add(sample.flow(stage, progress));
            }
        }
        appendBots(flows, stage, botCount, Integer.MAX_VALUE);
    }

    private static void appendBots(List<Flow> flows, Stage stage, long count, int limit) {
        long groups = Math.min(limit, Math.ceilDiv(count, 10));
        for (int index = 0; index < groups; index++) {
            flows.add(new Flow("simulated-" + stage + "-" + index, Actor.SIMULATED, stage,
                    (double) (index + 1) / groups, Math.min(10, count - index * 10L)));
        }
    }

    enum Actor { ACTUAL, SIMULATED }

    enum Stage { WAITING, PENDING, ADMITTED, EXPIRED }

    record Count(long actual, long simulated) {
    }

    record Totals(long admissionsIssued, long simulatedArrivals) {
    }

    record Stages(Count seatSelection, Count hold, Count paymentComplete) {
    }

    record Flow(String id, Actor actor, Stage stage, double progress, long count) {
    }

    record Trend(Instant at, long issued, long expired) {
    }

    record Monitor(Instant sampledAt, int pollAfterMs, Count waiting, long activeAdmissions, long pendingAdmissions,
                   long admissionsPerSecond, long expiredAdmissions, long remainingSeats, Totals totals, Stages stages,
                   List<Flow> flows, List<Trend> trend) {
    }

    record Sample(long sequence, long deadline, String marker) {

        Flow flow(Stage stage, double progress) {
            String id = "actual".equals(marker) ? "actual-" + sequence : marker;
            return new Flow(id, Actor.ACTUAL, stage, Math.clamp(progress, 0, 1), 1);
        }
    }

    record Minute(long issued, long expired) {
    }

    record Readings(long tail, long pointer, long waitingBot, long pending, long active, long simulatedArrivals,
                    long issued, long expired, long issuedLastSecond, List<Sample> waitingSamples,
                    List<Sample> pendingSamples, List<Sample> activeSamples, List<Sample> expiredSamples,
                    List<Minute> minuteCounts) {

        static Readings empty() {
            return new Readings(0, 0, 0, 0, 0, 0, 0, 0, 0, List.of(), List.of(), List.of(), List.of(),
                    java.util.Collections.nCopies(10, new Minute(0, 0)));
        }

        static Readings fromRedis(List<?> raw) {
            return new Readings(number(raw.get(0)), number(raw.get(1)), number(raw.get(2)), number(raw.get(3)),
                    number(raw.get(4)), number(raw.get(5)), number(raw.get(6)), number(raw.get(7)), number(raw.get(8)),
                    samples(raw.get(9)), samples(raw.get(10)), samples(raw.get(11)), samples(raw.get(12)),
                    ((List<?>) raw.get(13)).stream().map(List.class::cast)
                            .map(pair -> new Minute(number(pair.get(0)), number(pair.get(1)))).toList());
        }

        private static List<Sample> samples(Object raw) {
            return ((List<?>) raw).stream().map(List.class::cast)
                    .map(row -> new Sample(number(row.get(0)), number(row.get(1)), row.get(2).toString()))
                    .toList();
        }

        private static long number(Object raw) {
            return Long.parseLong(raw.toString());
        }
    }
}
