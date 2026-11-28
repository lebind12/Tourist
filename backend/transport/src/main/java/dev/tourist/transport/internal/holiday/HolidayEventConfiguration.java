package dev.tourist.transport.internal.holiday;

import java.time.Clock;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

@Configuration(proxyBeanMethods = false)
@EnableScheduling
class HolidayEventConfiguration {

    @Bean(defaultCandidate = false)
    Clock holidayEventClock() {
        return Clock.systemUTC();
    }
}
