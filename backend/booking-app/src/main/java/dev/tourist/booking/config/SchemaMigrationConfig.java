package dev.tourist.booking.config;

import java.time.Clock;
import java.util.List;

import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class SchemaMigrationConfig {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    InitializingBean schemaMigrations(
            @Value("${tourist.migration.url}") String url,
            @Value("${tourist.migration.username}") String username,
            @Value("${tourist.migration.password}") String password) {
        return () -> {
            for (String schema : List.of("member", "lodging", "transport")) {
                Flyway.configure()
                        .dataSource(url, username, password)
                        .schemas(schema)
                        .locations("classpath:db/migration/" + schema)
                        .createSchemas(false)
                        .load()
                        .migrate();
            }
        };
    }
}
