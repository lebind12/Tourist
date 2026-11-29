package dev.tourist.transport.internal.holiday;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
final class HolidayEventsController {

    private final HolidayEventRepository events;
    private final Clock clock;

    HolidayEventsController(HolidayEventRepository events, @Qualifier("holidayEventClock") Clock clock) {
        this.events = events;
        this.clock = clock;
    }

    @GetMapping("/holiday/events")
    PublicEvents list() {
        Instant now = clock.instant();
        return new PublicEvents(events.list().stream().map(event -> PublicEvent.from(event, now)).toList());
    }

    @GetMapping("/holiday/events/{eventId}")
    ResponseEntity<?> get(@PathVariable("eventId") String eventId) {
        Instant now = clock.instant();
        return events.find(eventId)
                .<ResponseEntity<?>>map(event -> ResponseEntity.ok(PublicEvent.from(event, now)))
                .orElseGet(() -> ResponseEntity.status(404).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                        .body(new Problem("about:blank", "Not Found", 404, "EVENT_NOT_FOUND")));
    }

    @GetMapping("/internal/holiday/queue-events")
    QueueEvents queueEvents() {
        Instant now = clock.instant();
        return new QueueEvents(events.list().stream().map(event -> new QueueEvent(event.id(),
                event.opensAt(), event.capacity(), event.maxPerSecond(), event.statusAt(now))).toList(), now, events.bookingStages(now));
    }

    record PublicEvents(List<PublicEvent> items) {
    }

    record PublicEvent(String id, String name, HolidayEvent.Status status, Instant opensAt,
                       LocalDate travelFrom, LocalDate travelTo, List<PublicRoute> routes, int maxSeats) {

        static PublicEvent from(HolidayEvent event, Instant now) {
            var routes = event.routes().stream()
                    .map(route -> new PublicRoute(route.from(), route.to(), route.mode())).toList();
            return new PublicEvent(event.id(), event.name(), event.statusAt(now), event.opensAt(),
                    event.travelFrom(), event.travelTo(), routes, event.maxSeats());
        }
    }

    record PublicRoute(String from, String to, HolidayEvent.Mode mode) {
    }

    record QueueEvents(List<QueueEvent> items, Instant sampledAt,
                       Map<String, HolidayEventRepository.BookingStageCounts> bookingStages) {
    }

    record QueueEvent(String id, Instant opensAt, int capacity, int maxPerSecond, HolidayEvent.Status status) {
    }

    record Problem(String type, String title, int status, String code) {
    }
}
