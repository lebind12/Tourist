package dev.tourist.shared.api.events;

import java.sql.Connection;
import java.sql.SQLException;

public final class JdbcOutbox {
    private final String insert;

    public JdbcOutbox(String schema) {
        insert = """
                INSERT INTO %s (event_id, aggregate_id, envelope, traceparent, tracestate)
                VALUES (?, ?, CAST(? AS jsonb), ?, ?)
                """.formatted(JdbcEvents.table(schema, "outbox"));
    }

    /** Use the same connection that changed the aggregate. The caller owns commit and rollback. */
    public void append(Connection transaction, EventEnvelope event, EventTrace trace) throws SQLException {
        if (transaction.getAutoCommit()) {
            throw new IllegalStateException("Outbox writes require the aggregate's transaction");
        }
        try (var statement = transaction.prepareStatement(insert)) {
            statement.setObject(1, event.eventId());
            statement.setString(2, event.aggregateId());
            statement.setString(3, EventJson.write(event));
            statement.setString(4, trace.traceparent());
            statement.setString(5, trace.tracestate());
            statement.executeUpdate();
        }
    }
}
