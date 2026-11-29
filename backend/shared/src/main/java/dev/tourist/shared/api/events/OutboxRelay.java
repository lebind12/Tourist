package dev.tourist.shared.api.events;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import javax.sql.DataSource;

public final class OutboxRelay {
    private final DataSource dataSource;
    private final Publisher publisher;
    private final Clock clock;
    private final long initialDelayMillis;
    private final long maxDelayMillis;
    private final String select;
    private final String markSent;
    private final String scheduleRetry;

    public OutboxRelay(DataSource dataSource, String schema, Publisher publisher, Clock clock,
                       Duration initialDelay, Duration maxDelay) {
        this.dataSource = dataSource;
        this.publisher = publisher;
        this.clock = clock;
        initialDelayMillis = initialDelay.toMillis();
        maxDelayMillis = maxDelay.toMillis();
        if (initialDelayMillis < 1 || maxDelayMillis < initialDelayMillis) {
            throw new IllegalArgumentException("Expected 1ms <= initial delay <= maximum delay");
        }

        String table = JdbcEvents.table(schema, "outbox");
        select = """
                SELECT candidate.event_id, candidate.envelope, candidate.traceparent, candidate.tracestate,
                       candidate.attempts
                FROM %1$s candidate
                WHERE candidate.sent_at IS NULL AND candidate.next_attempt_at <= ?
                    AND NOT EXISTS (
                        SELECT 1 FROM %1$s prior
                        WHERE prior.aggregate_id = candidate.aggregate_id AND prior.sequence < candidate.sequence
                            AND prior.sent_at IS NULL
                    )
                ORDER BY candidate.sequence
                LIMIT 1 FOR UPDATE OF candidate SKIP LOCKED
                """.formatted(table);
        markSent = "UPDATE " + table + " SET sent_at = ? WHERE event_id = ?";
        scheduleRetry = "UPDATE " + table + " SET next_attempt_at = ?, attempts = ? WHERE event_id = ?";
    }

    /** Each poll owns its transaction until Kafka acknowledges or the retry time is recorded. */
    public Result relayOne() throws SQLException, InterruptedException {
        return JdbcEvents.transaction(dataSource, this::publishHead);
    }

    public ScheduledFuture<?> schedule(ScheduledExecutorService executor, Duration interval, int batchSize,
                                       Consumer<Exception> onFailure) {
        long delay = interval.toMillis();
        if (delay < 1 || batchSize < 1) throw new IllegalArgumentException("Expected a positive interval and batch size");
        return executor.scheduleWithFixedDelay(() -> {
            try {
                for (int index = 0; index < batchSize && !Thread.currentThread().isInterrupted(); index++) {
                    if (relayOne() != Result.PUBLISHED) break;
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (SQLException | RuntimeException failure) {
                onFailure.accept(failure);
            }
        }, 0, delay, TimeUnit.MILLISECONDS);
    }

    private Result publishHead(Connection connection) throws SQLException, InterruptedException {
        var row = next(connection);
        if (row == null) return Result.EMPTY;
        try {
            publisher.publish(row.event(), row.trace());
        } catch (PublishFailed failure) {
            try (var update = connection.prepareStatement(scheduleRetry)) {
                update.setObject(1, JdbcEvents.timestamp(clock.instant().plusMillis(delay(row.attempts()))));
                update.setInt(2, row.attempts() == Integer.MAX_VALUE ? row.attempts() : row.attempts() + 1);
                update.setObject(3, row.id());
                update.executeUpdate();
            }
            return Result.RETRY_SCHEDULED;
        }
        try (var update = connection.prepareStatement(markSent)) {
            update.setObject(1, JdbcEvents.timestamp(clock.instant()));
            update.setObject(2, row.id());
            update.executeUpdate();
        }
        return Result.PUBLISHED;
    }

    private Pending next(Connection connection) throws SQLException {
        try (var query = connection.prepareStatement(select)) {
            query.setObject(1, JdbcEvents.timestamp(clock.instant()));
            try (var rows = query.executeQuery()) {
                return rows.next() ? new Pending(rows.getObject("event_id", UUID.class),
                        EventJson.read(rows.getString("envelope")),
                        new EventTrace(rows.getString("traceparent"), rows.getString("tracestate")),
                        rows.getInt("attempts")) : null;
            }
        }
    }

    private long delay(int attempts) {
        long multiplier = 1L << Math.min(attempts, 62);
        return initialDelayMillis > maxDelayMillis / multiplier
                ? maxDelayMillis : initialDelayMillis * multiplier;
    }

    public enum Result { EMPTY, PUBLISHED, RETRY_SCHEDULED }

    @FunctionalInterface
    public interface Publisher {
        void publish(EventEnvelope event, EventTrace trace) throws InterruptedException;
    }

    public static final class PublishFailed extends RuntimeException {
        public PublishFailed(Throwable cause) {
            super(cause);
        }
    }

    private record Pending(UUID id, EventEnvelope event, EventTrace trace, int attempts) {
    }
}
