package dev.tourist.booking.config;

import java.util.List;

import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

@Configuration(proxyBeanMethods = false)
class SchemaMigrationConfig {

    @Bean("schemaMigrations")
    InitializingBean configuredMigrations(Environment environment) {
        if (!environment.getProperty("tourist.migration.enabled", Boolean.class, false)) {
            return () -> {};
        }
        return schemaMigrations(
                environment.getRequiredProperty("tourist.migration.url"),
                environment.getRequiredProperty("tourist.migration.username"),
                environment.getRequiredProperty("tourist.migration.password"),
                environment.getProperty("tourist.migration.member-out-of-order", Boolean.class, false),
                environment.getProperty("tourist.migration.transport-out-of-order", Boolean.class, false));
    }

    InitializingBean schemaMigrations(
            String url,
            String username,
            String password,
            boolean memberOutOfOrder,
            boolean transportOutOfOrder) {
        return () -> {
            for (String schema : List.of("member", "lodging", "transport")) {
                Flyway.configure()
                        .dataSource(url, username, password)
                        .schemas(schema)
                        .locations("classpath:db/migration/" + schema)
                        .createSchemas(false)
                        .outOfOrder((schema.equals("transport") && transportOutOfOrder)
                                || (schema.equals("member") && memberOutOfOrder))
                        .load()
                        .migrate();
            }
        };
    }
}
