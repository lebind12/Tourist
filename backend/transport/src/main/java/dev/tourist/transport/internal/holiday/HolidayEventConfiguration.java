package dev.tourist.transport.internal.holiday;

import java.time.Clock;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class HolidayEventConfiguration {

    @Bean(defaultCandidate = false)
    Clock holidayEventClock() {
        return Clock.systemUTC();
    }
}
