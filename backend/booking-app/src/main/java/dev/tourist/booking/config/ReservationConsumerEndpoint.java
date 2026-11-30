package dev.tourist.booking.config;

import java.util.Map;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.actuate.endpoint.annotation.Endpoint;
import org.springframework.boot.actuate.endpoint.annotation.ReadOperation;
import org.springframework.boot.actuate.endpoint.annotation.WriteOperation;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

@Component
@Endpoint(id = "reservationconsumer")
@Profile("reservation-events & reservation-events-demo & !local-readonly")
class ReservationConsumerEndpoint {
    private final SmartLifecycle consumer;

    ReservationConsumerEndpoint(@Qualifier("reservationEventListener") SmartLifecycle consumer) {
        this.consumer = consumer;
    }

    @ReadOperation
    public Map<String, Boolean> status() {
        return Map.of("running", consumer.isRunning());
    }

    @WriteOperation
    public Map<String, Boolean> configure(boolean running) {
        if (running) consumer.start();
        else consumer.stop();
        return status();
    }
}
