package dev.tourist.booking.auth;

import dev.tourist.shared.api.auth.AdmissionPassVerifier;
import dev.tourist.shared.internal.auth.HttpJwksSource;
import java.net.URI;
import java.net.http.HttpClient;
import java.time.Clock;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;

@Configuration(proxyBeanMethods = false)
class HolidayAdmissionConfig {
    @Bean
    @Lazy
    AdmissionPassVerifier holidayAdmissionVerifier(
            @Value("${tourist.holiday.admission-jwks-url:http://localhost:8081/holiday/.well-known/jwks.json}") URI url,
            Clock clock) {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        return new AdmissionPassVerifier(new HttpJwksSource(url, clock, client), clock);
    }
}
