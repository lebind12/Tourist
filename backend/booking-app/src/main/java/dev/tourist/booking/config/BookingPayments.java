package dev.tourist.booking.config;

import dev.tourist.shared.api.payment.TossGateway;
import java.net.URI;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
class BookingPayments {
    @Bean
    TossGateway tossGateway(JsonMapper json,
            @Value("${tourist.lodging.toss.base-url:https://api.tosspayments.com}") URI origin,
            @Value("${tourist.lodging.toss.secret-key:${TOSS_SECRET_KEY:}}") String secret,
            @Value("${tourist.lodging.toss.timeout-ms:5000}") long timeout) {
        return new TossGateway(json, origin, secret, timeout);
    }
}
