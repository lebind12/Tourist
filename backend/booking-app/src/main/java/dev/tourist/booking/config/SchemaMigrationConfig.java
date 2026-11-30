package dev.tourist.booking.config;

import java.util.List;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.core.env.StandardEnvironment;

@Configuration(proxyBeanMethods = false)
public class SchemaMigrationConfig {

    @Bean("schemaMigrations")
    InitializingBean configuredMigrations(Environment environment) {
        if (!migrationEnabled(environment)) {
            return () -> {};
        }
        return schemaMigrations(
                environment.getRequiredProperty("tourist.migration.url"),
                environment.getRequiredProperty("tourist.migration.username"),
                environment.getRequiredProperty("tourist.migration.password"),
                environment.getProperty("tourist.migration.member-out-of-order", Boolean.class, false),
                environment.getProperty("tourist.migration.transport-out-of-order", Boolean.class, false));
    }

    public static void migrateLodgingV9() {
        var environment = new StandardEnvironment();
        if (!migrationEnabled(environment)) {
            throw new IllegalStateException("Lodging V9 requires explicit migration approval outside local-readonly");
        }
        var migration = flyway("lodging",
                environment.getRequiredProperty("tourist.migration.url"),
                environment.getRequiredProperty("tourist.migration.username"),
                environment.getRequiredProperty("TOURIST_MIGRATOR_PASSWORD"))
                .target("9").load();
        var current = migration.info().current();
        if (current == null || !List.of("8", "9").contains(current.getVersion().getVersion())) {
            throw new IllegalStateException("Lodging must be at V8 or V9 before running the V9 migration");
        }
        if (!migration.migrate().success) throw new IllegalStateException("Lodging V9 migration failed");
    }

    InitializingBean schemaMigrations(
            String url,
            String username,
            String password,
            boolean memberOutOfOrder,
            boolean transportOutOfOrder) {
        return () -> {
            for (String schema : List.of("member", "lodging", "transport")) {
                flyway(schema, url, username, password)
                        .outOfOrder((schema.equals("transport") && transportOutOfOrder)
                                || (schema.equals("member") && memberOutOfOrder))
                        .load()
                        .migrate();
            }
        };
    }

    private static FluentConfiguration flyway(String schema, String url, String username, String password) {
        return Flyway.configure().dataSource(url, username, password)
                .schemas(schema).locations("classpath:db/migration/" + schema).createSchemas(false);
    }

    private static boolean migrationEnabled(Environment environment) {
        return !environment.acceptsProfiles(Profiles.of("local-readonly"))
                && environment.getProperty("tourist.migration.enabled", Boolean.class, false);
    }
}
