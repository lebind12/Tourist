package dev.tourist.booking;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;

import dev.tourist.booking.auth.TestSigningKeys;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;

public abstract class PostgresIntegrationTest {

    private static final String MIGRATOR_PASSWORD = "test-migrator";
    private static final String BOOKING_PASSWORD = "test-booking";
    private static final String LODGING_PASSWORD = "test-lodging";

    private static final PostgreSQLContainer POSTGRES = startPostgres();
    private static final Path SIGNING_KEY = TestSigningKeys.temporaryPrivateKey();

    @DynamicPropertySource
    static void postgresProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> "booking_app");
        registry.add("spring.datasource.password", () -> BOOKING_PASSWORD);
        registry.add("spring.datasource.hikari.minimum-idle", () -> 0);
        registry.add("tourist.migration.enabled", () -> true);
        registry.add("tourist.migration.url", POSTGRES::getJdbcUrl);
        registry.add("tourist.migration.username", () -> "tourist_migrator");
        registry.add("tourist.migration.password", () -> MIGRATOR_PASSWORD);
        registry.add("tourist.auth.signing.private-key-path", SIGNING_KEY::toString);
        registry.add("tourist.auth.signing.key-id", () -> "integration-test");
    }

    static Connection connectAsMigrator() throws SQLException {
        return DriverManager.getConnection(POSTGRES.getJdbcUrl(), "tourist_migrator", MIGRATOR_PASSWORD);
    }

    static Connection connectAsLodgingApp() throws SQLException {
        return DriverManager.getConnection(POSTGRES.getJdbcUrl(), "lodging_app", LODGING_PASSWORD);
    }

    private static PostgreSQLContainer startPostgres() {
        var image = DockerImageName.parse("pgvector/pgvector:0.8.7-pg17").asCompatibleSubstituteFor("postgres");
        var postgres = new PostgreSQLContainer(image)
                .withDatabaseName("tourist")
                .withUsername("postgres")
                .withPassword("test-postgres")
                .withEnv("TOURIST_MIGRATOR_PASSWORD", MIGRATOR_PASSWORD)
                .withEnv("BOOKING_APP_PASSWORD", BOOKING_PASSWORD)
                .withEnv("MEMBER_APP_PASSWORD", "test-member")
                .withEnv("LODGING_APP_PASSWORD", LODGING_PASSWORD)
                .withEnv("TRANSPORT_APP_PASSWORD", "test-transport")
                .withEnv("SUPPORT_APP_PASSWORD", "test-support")
                .withCopyFileToContainer(MountableFile.forClasspathResource("postgres-init/01-roles.sql"),
                        "/docker-entrypoint-initdb.d/01-roles.sql");
        postgres.start();
        return postgres;
    }
}
