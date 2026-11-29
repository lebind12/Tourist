package dev.tourist.shared.api.events;

import java.sql.Connection;
import java.sql.SQLException;
import javax.sql.DataSource;

public final class JdbcEventConsumer {
    private final DataSource dataSource;
    private final Handler handler;
    private final String claim;

    public JdbcEventConsumer(DataSource dataSource, String schema, Handler handler) {
        this.dataSource = dataSource;
        this.handler = handler;
        claim = "INSERT INTO " + JdbcEvents.table(schema, "processed_event") + " (event_id) VALUES (?) "
                + "ON CONFLICT (event_id) DO NOTHING";
    }

    /** Returns false when another transaction has already processed this UUID. */
    public boolean consume(EventEnvelope event) throws SQLException {
        return JdbcEvents.transaction(dataSource, connection -> {
            try (var statement = connection.prepareStatement(claim)) {
                statement.setObject(1, event.eventId());
                if (statement.executeUpdate() == 0) return false;
            }
            handler.apply(connection, event);
            return true;
        });
    }

    @FunctionalInterface
    public interface Handler {
        void apply(Connection transaction, EventEnvelope event) throws SQLException;
    }
}
