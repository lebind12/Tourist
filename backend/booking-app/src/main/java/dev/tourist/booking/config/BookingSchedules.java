package dev.tourist.booking.config;

import org.springframework.context.annotation.Profile;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.EnableAsync;

@Configuration(proxyBeanMethods = false)
@Profile("!local-readonly")
@EnableScheduling
@EnableAsync
class BookingSchedules {
    @Bean
    ThreadPoolTaskScheduler lodgingPaymentScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setDaemon(true);
        scheduler.setThreadNamePrefix("lodging-reconciliation-");
        return scheduler;
    }

    @Bean
    ThreadPoolTaskScheduler transportPaymentScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setDaemon(true);
        scheduler.setThreadNamePrefix("transport-reconciliation-");
        return scheduler;
    }

    @Bean
    ThreadPoolTaskScheduler taskScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setDaemon(true);
        scheduler.setThreadNamePrefix("booking-scheduled-");
        return scheduler;
    }
}
