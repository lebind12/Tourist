package dev.tourist.booking;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.boot.test.context.SpringBootTest.WebEnvironment.RANDOM_PORT;

@SpringBootTest(classes = BookingApplication.class, webEnvironment = RANDOM_PORT)
class SchemaIsolationTest extends PostgresIntegrationTest {

    private static final List<String> SCHEMAS = List.of("member", "lodging", "transport");

    @Autowired
    private ApplicationContext context;

    @Test
    void flywayMigratesEachSchemaSeparately() throws SQLException {
        try (var connection = connectAsMigrator(); var statement = connection.createStatement()) {
            for (String schema : SCHEMAS) {
                try (var history = statement.executeQuery("select installed_by from " + schema
                        + ".flyway_schema_history where version = '1' and success")) {
                    assertTrue(history.next(), schema);
                    assertEquals("tourist_migrator", history.getString("installed_by"), schema);
                    assertFalse(history.next(), schema);
                }
            }
        }
    }

    @Test
    void flywayInstallsExpectedMigrationsInEveryServerSchema() throws SQLException {
        var migrations = Map.of("member", List.of("5", "6", "20", "21", "22"),
                "lodging", List.of("6", "7", "8"), "transport", List.of("3"));
        try (var connection = connectAsMigrator(); var statement = connection.createStatement()) {
            for (var migration : migrations.entrySet()) {
                var installed = new java.util.HashSet<String>();
                try (var result = statement.executeQuery("select version, success from "
                        + migration.getKey() + ".flyway_schema_history")) {
                    while (result.next()) {
                        assertTrue(result.getBoolean("success"), migration.getKey() + " migration failures");
                        installed.add(result.getString("version"));
                    }
                }
                assertTrue(installed.containsAll(migration.getValue()), migration.getKey() + " " + installed);
            }
            for (String table : List.of("member.attraction", "lodging.room_inventory", "lodging.review",
                    "transport.seat_inventory")) {
                try (var result = statement.executeQuery("select count(*) from " + table)) {
                    assertTrue(result.next(), table);
                }
            }
        }
    }

    @Test
    void lodgingAppCannotReadMemberSchema() throws SQLException {
        try (var connection = connectAsLodgingApp(); var statement = connection.createStatement()) {
            var error = assertThrows(SQLException.class, () -> statement.executeQuery("select * from member.ping"));
            assertEquals("42501", error.getSQLState());
        }
    }

    @Test
    void lodgingAppCanWriteOwnSchema() throws SQLException {
        try (var connection = connectAsLodgingApp(); var statement = connection.createStatement()) {
            connection.setAutoCommit(false);
            assertEquals(1, statement.executeUpdate("insert into lodging.ping values (1)"));
            connection.rollback();
        }
    }

    @Test
    void bookingAppCanReadAllThree() throws SQLException {
        var dataSource = context.getBean(DataSource.class);
        try (var connection = dataSource.getConnection(); var statement = connection.createStatement()) {
            try (var identity = statement.executeQuery(
                    "select current_user, has_schema_privilege(current_user, 'support', 'USAGE') as support_access")) {
                assertTrue(identity.next());
                assertEquals("booking_app", identity.getString("current_user"));
                assertFalse(identity.getBoolean("support_access"));
            }
            for (String schema : SCHEMAS) {
                try (var rows = statement.executeQuery("select * from " + schema + ".ping")) {
                    assertTrue(rows.findColumn("id") > 0, schema);
                }
            }
        }
    }
}
