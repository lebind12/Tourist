package dev.tourist.booking.config;

import dev.tourist.lodging.internal.demo.DemoLodging;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;

import static org.assertj.core.api.Assertions.assertThat;

class LocalReadonlyProfileTest {
    @Test
    void disablesDemoAndMigrationEvenWithExplicitMigrationAndEventSettings() {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment().setActiveProfiles("local-readonly", "reservation-events");
            context.getEnvironment().getPropertySources().addFirst(
                    new MapPropertySource("test", Map.of("tourist.migration.enabled", "true")));
            context.register(SchemaMigrationConfig.class, BookingSchedules.class, DemoLodging.class);
            context.refresh();

            assertThat(context.containsBean("schemaMigrations")).isTrue();
            assertThat(context.getBeansOfType(DemoLodging.class)).isEmpty();
            assertThat(context.getBeansOfType(ScheduledAnnotationBeanPostProcessor.class)).isEmpty();
        }
    }
}
