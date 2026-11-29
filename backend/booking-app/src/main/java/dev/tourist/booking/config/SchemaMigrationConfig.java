package dev.tourist.booking.config;

import java.util.List;

import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class SchemaMigrationConfig {

    @Bean
    InitializingBean schemaMigrations(
            @Value("${tourist.migration.url}") String url,
            @Value("${tourist.migration.username}") String username,
            @Value("${tourist.migration.password}") String password,
            @Value("${tourist.migration.member-out-of-order:false}") boolean memberOutOfOrder,
            @Value("${tourist.migration.transport-out-of-order:false}") boolean transportOutOfOrder) {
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
