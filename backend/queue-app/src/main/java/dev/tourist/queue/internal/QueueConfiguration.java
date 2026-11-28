package dev.tourist.queue.internal;

import java.time.Clock;

import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(QueueSettings.class)
@EnableScheduling
class QueueConfiguration {

    @Bean
    @ConditionalOnMissingBean(Clock.class)
    Clock queueClock() {
        return Clock.systemUTC();
    }
}
