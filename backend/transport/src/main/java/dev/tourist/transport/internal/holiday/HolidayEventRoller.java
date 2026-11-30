package dev.tourist.transport.internal.holiday;

import java.time.Clock;
import java.time.LocalDate;

import org.springframework.context.annotation.Profile;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@Profile("!local-readonly")
class HolidayEventRoller {

    private final HolidayEventRepository events;
    private final Clock clock;

    HolidayEventRoller(HolidayEventRepository events, @Qualifier("holidayEventClock") Clock clock) {
        this.events = events;
        this.clock = clock;
    }

    @EventListener(ApplicationReadyEvent.class)
    @Scheduled(cron = "0 0 0 * * *", zone = HolidayEvent.SEOUL_ZONE)
    public void roll() {
        events.rollAlwaysOpenTo(LocalDate.ofInstant(clock.instant(), HolidayEvent.SEOUL).plusDays(1));
    }
}
