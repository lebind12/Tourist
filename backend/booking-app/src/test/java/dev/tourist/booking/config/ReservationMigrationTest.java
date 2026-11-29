package dev.tourist.booking.config;

import dev.tourist.member.internal.reservationevents.ReservationEventConsumer;
import dev.tourist.shared.api.events.EventJson;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.exception.FlywayValidateException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ReservationMigrationTest {
    @Test
    void upgradesExistingReservationsAndInstallsTheEarlierCartMigration(
            @TempDir Path legacyMember, @TempDir Path legacyTransport) throws Exception {
        var image = DockerImageName.parse("pgvector/pgvector:0.8.7-pg17").asCompatibleSubstituteFor("postgres");
        String password = "test-migrator";
        try (var postgres = new PostgreSQLContainer(image)
                .withEnv("TOURIST_MIGRATOR_PASSWORD", password)
                .withEnv("BOOKING_APP_PASSWORD", "test-booking")
                .withEnv("MEMBER_APP_PASSWORD", "test-member")
                .withEnv("LODGING_APP_PASSWORD", "test-lodging")
                .withEnv("TRANSPORT_APP_PASSWORD", "test-transport")
                .withEnv("SUPPORT_APP_PASSWORD", "test-support")
                .withCopyFileToContainer(MountableFile.forClasspathResource("postgres-init/01-roles.sql"),
                        "/docker-entrypoint-initdb.d/01-roles.sql")) {
            postgres.start();
            String url = postgres.getJdbcUrl();
            String migrator = "tourist_migrator";
            var legacyVersions = List.of("1", "2", "3", "4", "5", "20", "21");
            for (var resource : new PathMatchingResourcePatternResolver()
                    .getResources("classpath*:db/migration/member/V*.sql")) {
                String name = resource.getFilename();
                if (legacyVersions.stream().noneMatch(version -> name.startsWith("V" + version + "__"))) continue;
                try (var source = resource.getInputStream()) {
                    Files.copy(source, legacyMember.resolve(name));
                }
            }
            Flyway.configure().dataSource(url, migrator, password).schemas("member")
                    .locations("filesystem:" + legacyMember).load().migrate();
            Flyway.configure().dataSource(url, migrator, password).schemas("lodging")
                    .locations("classpath:db/migration/lodging").target("6").load().migrate();

            for (var resource : new PathMatchingResourcePatternResolver()
                    .getResources("classpath*:db/migration/transport/V*.sql")) {
                String name = resource.getFilename();
                if (!name.matches("V(1|2|3|20|21)__.*")) continue;
                try (var source = resource.getInputStream()) {
                    Files.copy(source, legacyTransport.resolve(name));
                }
            }
            Flyway.configure().dataSource(url, migrator, password).schemas("transport")
                    .locations("filesystem:" + legacyTransport).target("20").load().migrate();

            var account = UUID.randomUUID();
            try (var connection = DriverManager.getConnection(url, migrator, password);
                 var sql = connection.createStatement()) {
                sql.execute("""
                        INSERT INTO lodging.lodging (id, source, source_id, name, type, lat, lng)
                        VALUES (109, 'test', 'legacy', '기존 숙소', '호텔', 37.5, 127)
                        """);
                sql.execute("""
                        INSERT INTO lodging.room_type (id, lodging_id, code, name, capacity, base_rate)
                        VALUES (219, 109, 'twin', '트윈', 2, 120000)
                        """);
                try (var insert = connection.prepareStatement("""
                        INSERT INTO lodging.reservation
                            (id, account_id, lodging_id, room_type_id, check_in, check_out, guests,
                             amount, status, hold_expires_at, created_at, updated_at,
                             payment_key, confirming_since, payment_check_after)
                        SELECT 'R-' || status, ?, 109, 219,
                               DATE '2026-12-07' + (status = 'CONFIRMING')::int,
                               DATE '2026-12-08' + (status = 'CONFIRMING')::int, 2,
                               120000, status, now(), now(), now(), 'payment-' || status, now(), now()
                        FROM unnest(ARRAY['PAYMENT_PENDING','CONFIRMING','CONFIRMED','EXPIRED','CANCELLED']) AS status
                        """)) {
                    insert.setObject(1, account);
                    assertThat(insert.executeUpdate()).isEqualTo(5);
                }
                try (var insert = connection.prepareStatement("""
                        INSERT INTO transport.reservation
                            (id, account_id, cart_item_id, trip_id, service_date, grade, passengers, mode,
                             title, detail, route_id, starts_at, ends_at, amount, status, hold_expires_at, paid_at, created_at)
                        VALUES ('T-legacy-rail', ?, gen_random_uuid(), 123, DATE '2026-12-07', 'FIRST', 1, 'RAIL',
                                 '기존 열차', '특실', '10-20', now() + interval '1 day', now() + interval '1 day',
                                 12000, 'CONFIRMED', now(), now(), now()),
                               ('T-never-held', ?, gen_random_uuid(), 123, DATE '2026-12-07', 'FIRST', 1, 'RAIL',
                                 '기존 열차', '특실', '10-20', now() + interval '1 day', now() + interval '25 hours',
                                 12000, 'EXPIRED', NULL, NULL, now())
                        """)) {
                    insert.setObject(1, account);
                    insert.setObject(2, account);
                    assertThat(insert.executeUpdate()).isEqualTo(2);
                }
                sql.execute("""
                        INSERT INTO transport.reservation
                            (id, account_id, cart_item_id, trip_id, service_date, grade, passengers, mode,
                             title, detail, route_id, starts_at, ends_at, amount, status, hold_expires_at, paid_at, created_at)
                        SELECT 'T-preview-rail', account_id, gen_random_uuid(), trip_id, service_date, grade, passengers,
                               mode, title, detail, route_id, starts_at, ends_at, amount, status, hold_expires_at, paid_at, created_at
                        FROM transport.reservation WHERE id='T-legacy-rail';
                        INSERT INTO transport.reservation_seat VALUES ('T-legacy-rail', 2, '1A'), ('T-preview-rail', 2, '1B');
                        """);
                try (var result = sql.executeQuery("SELECT to_regclass('member.cart_item')")) {
                    assertThat(result.next()).isTrue();
                    assertThat(result.getString(1)).isNull();
                }
            }

            Flyway.configure().dataSource(url, migrator, password).schemas("transport")
                    .locations("filesystem:" + legacyTransport).target("21").load().migrate();
            try (var connection = DriverManager.getConnection(url, migrator, password);
                 var sql = connection.createStatement()) {
                assertThat(sql.executeUpdate("UPDATE transport.outbox SET sent_at=now() WHERE aggregate_id='T-preview-rail'"))
                        .isEqualTo(1);
            }

            var config = new SchemaMigrationConfig();
            assertThatThrownBy(() -> config.schemaMigrations(url, migrator, password, false, false).afterPropertiesSet())
                    .isInstanceOf(FlywayValidateException.class).hasMessageContaining("6");
            assertThatThrownBy(() -> config.schemaMigrations(url, migrator, password, true, false).afterPropertiesSet())
                    .isInstanceOf(FlywayValidateException.class).hasMessageContaining("not applied to database: 4");
            config.schemaMigrations(url, migrator, password, false, true).afterPropertiesSet();
            config.schemaMigrations(url, migrator, password, false, false).afterPropertiesSet();

            try (var connection = DriverManager.getConnection(url, "booking_app", "test-booking");
                 var sql = connection.createStatement()) {
                assertThat(sql.executeUpdate("UPDATE transport.holiday_event SET capacity=121 WHERE id='seollal'"))
                        .isEqualTo(1);
                try (var events = sql.executeQuery("SELECT count(*) FROM transport.holiday_event_route")) {
                    assertThat(events.next()).isTrue();
                    assertThat(events.getInt(1)).isEqualTo(2);
                }
            }

            var consumer = new ReservationEventConsumer(new DriverManagerDataSource(url, "booking_app", "test-booking"));
            try (var connection = DriverManager.getConnection(url, migrator, password);
                 var sql = connection.createStatement()) {
                try (var result = sql.executeQuery("""
                        SELECT version FROM member.flyway_schema_history
                        WHERE version IN ('6','20','21') AND success ORDER BY installed_rank
                        """)) {
                    var installed = new ArrayList<String>();
                    while (result.next()) installed.add(result.getString(1));
                    assertThat(installed).containsExactly("20", "21", "6");
                }
                try (var history = sql.executeQuery("""
                        SELECT version FROM transport.flyway_schema_history
                        WHERE version IN ('4','20','21','22','23') AND success ORDER BY installed_rank
                        """)) {
                    var installed = new ArrayList<String>();
                    while (history.next()) installed.add(history.getString(1));
                    assertThat(installed).containsExactly("20", "21", "4", "22", "23");
                }
                var types = new ArrayList<String>();
                try (var result = sql.executeQuery("SELECT envelope, sent_at FROM lodging.outbox")) {
                    while (result.next()) {
                        var event = EventJson.read(result.getString("envelope"));
                        assertThat(result.getObject("sent_at")).isNull();
                        assertThat(event.payload().path("snapshot").asBoolean()).isTrue();
                        assertThat(event.payload().path("revision").asInt()).isEqualTo(1);
                        assertThat(consumer.consume(event)).isTrue();
                        types.add(event.type());
                    }
                }
                assertThat(types).containsExactlyInAnyOrder("lodging.reservation.held", "lodging.reservation.confirming",
                        "lodging.reservation.confirmed", "lodging.reservation.expired", "lodging.reservation.cancelled");
                try (var result = sql.executeQuery("""
                        SELECT envelope FROM transport.outbox WHERE sent_at IS NULL ORDER BY aggregate_id
                        """)) {
                    assertThat(result.next()).isTrue();
                    var event = EventJson.read(result.getString("envelope"));
                    assertThat(event.type()).isEqualTo("transport.reservation.confirmed");
                    assertThat(event.payload().path("snapshot").asBoolean()).isTrue();
                    assertThat(event.payload().path("revision").asInt()).isEqualTo(1);
                    assertThat(consumer.consume(event)).isTrue();
                    assertThat(result.next()).isTrue();
                    var repair = EventJson.read(result.getString("envelope"));
                    assertThat(repair.aggregateId()).isEqualTo("T-preview-rail");
                    assertThat(repair.payload().path("snapshot").asBoolean()).isTrue();
                    assertThat(repair.payload().path("revision").asInt()).isEqualTo(2);
                    assertThat(consumer.consume(repair)).isTrue();
                    assertThat(result.next()).isFalse();
                }
                try (var result = sql.executeQuery("""
                        SELECT status, display->>'detail' AS detail, display->>'routeId' AS route,
                               extract(epoch FROM ends_at-starts_at) AS duration
                        FROM member.reservation_view WHERE kind='TRANSPORT' AND reservation_id='T-legacy-rail'
                        """)) {
                    assertThat(result.next()).isTrue();
                    assertThat(result.getString("status")).isEqualTo("CONFIRMED");
                    assertThat(result.getString("detail")).isEqualTo("특실 · 2호차 1A");
                    assertThat(result.getString("route")).isEqualTo("10-20");
                    assertThat(result.getLong("duration")).isEqualTo(86400);
                }
                try (var result = sql.executeQuery("""
                        SELECT count(*) FILTER (WHERE reservation_id = 'R-' || status AND source_revision = 1),
                               (SELECT count(*) FROM member.notification) FROM member.reservation_view
                        """)) {
                    assertThat(result.next()).isTrue();
                    assertThat(result.getInt(1)).isEqualTo(5);
                    assertThat(result.getInt(2)).isZero();
                }
            }
        }
    }
}
