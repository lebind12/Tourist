package dev.tourist.booking.config;

import dev.tourist.shared.api.events.ReservationEventChannel;
import java.time.Clock;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

@Configuration(proxyBeanMethods = false)
@Profile("reservation-events & !local-readonly")
class ReservationRelays {
    private final String servers;

    ReservationRelays(@Value("${TOURIST_KAFKA_BOOTSTRAP_SERVERS:localhost:9092}") String servers) {
        this.servers = servers;
    }

    @Bean
    ReservationRelayLifecycle reservationRelayLifecycle(DataSource dataSource, Clock clock) {
        return new ReservationRelayLifecycle(dataSource, clock, servers, "lodging", ReservationEventChannel.LODGING_TOPIC);
    }

    @Bean
    ReservationRelayLifecycle transportReservationRelayLifecycle(DataSource dataSource, Clock clock) {
        return new ReservationRelayLifecycle(dataSource, clock, servers, "transport", ReservationEventChannel.TRANSPORT_TOPIC);
    }
}
