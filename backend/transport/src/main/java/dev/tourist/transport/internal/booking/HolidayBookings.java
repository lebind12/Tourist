package dev.tourist.transport.internal.booking;

import dev.tourist.transport.api.TransportBookings.Rejected;
import dev.tourist.transport.api.TransportBookings.Seat;
import dev.tourist.transport.api.TransportBookings.Status;
import dev.tourist.transport.api.TransportQueries;
import dev.tourist.transport.api.TransportQueries.GradeCode;
import dev.tourist.transport.api.TransportQueries.Mode;
import dev.tourist.transport.api.TransportQueries.SeatStatus;
import dev.tourist.transport.api.TransportQueries.Selection;
import dev.tourist.transport.api.TripCartOffers;
import dev.tourist.transport.internal.booking.HolidayAdmissions.Request;
import dev.tourist.transport.internal.booking.TransportBookingStore.Stored;
import java.time.Instant;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static dev.tourist.transport.internal.booking.TransportBookingStore.utc;

@Service
class HolidayBookings {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final Comparator<Seat> SEAT_ORDER = Comparator.comparingInt(Seat::carNumber)
            .thenComparing(Seat::seatNumber);
    private final HolidayAdmissions admissions;
    private final HolidayTrips trips;
    private final TransportQueries queries;
    private final TransportBookingStore store;
    private final TransportBookingService bookings;
    private final TransportReservationEvents events;
    private final TripCartOffers offers;
    private final JdbcClient jdbc;

    HolidayBookings(HolidayAdmissions admissions, HolidayTrips trips, TransportQueries queries,
            TransportBookingStore store, TransportBookingService bookings, TransportReservationEvents events,
            TripCartOffers offers, JdbcClient jdbc) {
        this.admissions = admissions;
        this.trips = trips;
        this.queries = queries;
        this.store = store;
        this.bookings = bookings;
        this.events = events;
        this.offers = offers;
        this.jdbc = jdbc;
    }

    record Pick(int coach, String seatId) {}
    record Hold(String id, String tripId, List<Pick> seats, Instant expiresAt) {}
    record SeatMap(String tripId, List<Coach> coaches) {}
    record Coach(int number, String layout, long fare, long remaining, List<Place> seats) {}
    record Place(String id, int row, int column, String location, String status) {}

    @Transactional
    public List<HolidayTrips.Trip> list(Request request, String abandonedWindow) {
        Instant now = admissions.claim(request, abandonedWindow);
        trips.openEvent(request.event(), now);
        return trips.list(request.event(), now);
    }

    @Transactional
    public SeatMap seats(Request request, long tripId) {
        Instant now = admissions.claim(request, null);
        trips.openEvent(request.event(), now);
        var trip = trips.get(request.event(), tripId, now);
        var active = currentHold(request, tripId, now);
        var inventory = queries.seatMap(tripId).orElseThrow(() -> new Rejected("TRIP_NOT_FOUND"));
        Set<Seat> own = active == null ? Set.of() : Set.copyOf(active.reservation().seats());
        var states = new HashMap<Seat, SeatStatus>();
        inventory.states().forEach(state -> states.put(new Seat(state.carNumber(), state.seatNumber()), state.status()));
        var coaches = new ArrayList<Coach>();
        for (var car : inventory.layout().path("cars")) {
            int number = car.path("number").asInt();
            var grade = GradeCode.valueOf(car.path("class").asString().toUpperCase(Locale.ROOT));
            var places = new ArrayList<Place>();
            String layout = coachLayout(trip.mode(), grade, car.path("rows").path(0).path("seats").size());
            for (var row : car.path("rows")) {
                for (var seat : row.path("seats")) {
                    String id = seat.path("number").asString();
                    var key = new Seat(number, id);
                    var state = states.get(key);
                    if (state == null) continue;
                    int column = seat.path("column").asString().charAt(0) - 'A';
                    if (layout.equals("BUS_1_2") && column > 0) column++;
                    if (layout.equals("RAIL_2_1") && column == 2) column = 3;
                    places.add(new Place(id, row.path("number").asInt(), column,
                            seat.path("window").asBoolean() ? "WINDOW" : "AISLE",
                            state == SeatStatus.held && own.contains(key) ? "HELD_BY_YOU" : state.name().toUpperCase(Locale.ROOT)));
                }
            }
            long remaining = places.stream().filter(place -> place.status().equals("AVAILABLE")).count();
            coaches.add(new Coach(number, layout, grade.fare(trip.fare()), remaining, List.copyOf(places)));
        }
        return new SeatMap(trip.id(), List.copyOf(coaches));
    }

    private static String coachLayout(Mode mode, GradeCode grade, int firstRowSeats) {
        if (mode == Mode.BUS) return firstRowSeats == 3 ? "BUS_1_2" : "BUS_2_2";
        return grade == GradeCode.FIRST ? "RAIL_2_1" : "RAIL_2_2";
    }

    @Transactional
    public Hold hold(Request request, long tripId, List<Seat> requested) {
        Instant now = admissions.claim(request, null);
        int max = trips.openEvent(request.event(), now);
        var trip = trips.get(request.event(), tripId, now);
        var current = currentHold(request, tripId, now);
        var sorted = requested.stream().sorted(SEAT_ORDER).toList();
        if (sorted.size() > max) throw new Rejected("SEAT_LIMIT_EXCEEDED");
        if (sorted.isEmpty() || new HashSet<>(sorted).size() != sorted.size()) throw new Rejected("INVALID_SEATS");
        if (current != null && current.reservation().seats().equals(sorted)) {
            return response(current.reservation().id(), tripId, sorted, current.reservation().holdExpiresAt());
        }
        if (current != null && current.reservation().status() == Status.CONFIRMING) throw new Rejected("BOOKING_ACTIVE");
        String id = current == null ? "T-" + UUID.randomUUID() : current.reservation().id();
        if (allocated(request, id, now) + sorted.size() > max) throw new Rejected("SEAT_LIMIT_EXCEEDED");

        var grades = grades(tripId, sorted);
        var grade = grades.get(sorted.getFirst());
        var date = trip.departureAt().atZoneSameInstant(SEOUL).toLocalDate();
        long amount = grades.values().stream().mapToLong(value -> value.fare(trip.fare())).sum();
        var expiry = current == null
                ? earliest(now.plusSeconds(300), earliest(trip.departureAt().toInstant(), request.pass().expiresAt()))
                        .truncatedTo(ChronoUnit.MICROS)
                : current.reservation().holdExpiresAt();
        if (current == null) {
            var offer = offers.find(tripId, date, TripCartOffers.Grade.valueOf(grade.name()), sorted.size())
                    .orElseThrow(() -> new Rejected("TRIP_NOT_FOUND"));
            store.insert(id, request.account(), null, request.id(),
                    new Selection(trip.id(), date, grade, sorted.size()), offer, now);
        }
        List<Seat> previous = current == null ? List.of() : current.reservation().seats();
        for (var seat : sorted) {
            if (!previous.contains(seat) && !store.hold(id, tripId, grades.get(seat), seat)) throw new Rejected("SOLD_OUT");
        }
        for (var seat : previous) {
            if (!sorted.contains(seat)) store.release(current, seat);
        }
        jdbc.sql("""
                UPDATE transport.reservation SET status='PAYMENT_PENDING',hold_expires_at=:expiry,
                    passengers=:seats,grade=:grade,amount=:amount WHERE id=:id
                """).param("expiry", utc(expiry)).param("seats", sorted.size()).param("grade", grade.name())
                .param("amount", amount).param("id", id).update();
        events.changed(id, now, false);
        return response(id, tripId, sorted, expiry);
    }

    @Transactional
    public void release(Request request, long tripId) {
        Instant now = admissions.claim(request, null);
        trips.openEvent(request.event(), now);
        trips.get(request.event(), tripId, now);
        var current = currentHold(request, tripId, now);
        if (current == null) return;
        if (current.reservation().status() == Status.CONFIRMING) throw new Rejected("BOOKING_ACTIVE");
        bookings.expire(current, now, false);
    }

    private Stored currentHold(Request request, long tripId, Instant now) {
        var current = store.holidayHold(request.id(), tripId).orElse(null);
        return current == null || bookings.expireIfDue(current, now) ? null : current;
    }

    private int allocated(Request request, String replacing, Instant now) {
        return jdbc.sql("""
                SELECT coalesce(sum(r.passengers),0) FROM transport.reservation r
                JOIN transport.holiday_admission a ON a.id=r.admission_id
                WHERE a.event_id=:event AND a.account_id=:account AND r.id<>:replacing
                  AND (r.status IN ('CONFIRMING','CONFIRMED','CANCELLED')
                       OR (r.status='PAYMENT_PENDING' AND r.hold_expires_at>:now))
                """).param("event", request.event()).param("account", request.account()).param("replacing", replacing)
                .param("now", utc(now)).query(Integer.class).single();
    }

    private Map<Seat, GradeCode> grades(long tripId, List<Seat> seats) {
        var grades = new HashMap<Seat, GradeCode>();
        for (var seat : seats) {
            var grade = jdbc.sql("""
                    SELECT class FROM transport.seat_inventory WHERE trip_id=:trip AND car_no=:car AND seat_no=:seat
                    """).param("trip", tripId).param("car", seat.carNumber()).param("seat", seat.seatNumber())
                    .query(String.class).optional().orElseThrow(() -> new Rejected("INVALID_SEATS"));
            grades.put(seat, GradeCode.valueOf(grade.toUpperCase(Locale.ROOT)));
        }
        return grades;
    }

    private static Hold response(String id, long tripId, List<Seat> seats, Instant expiry) {
        return new Hold(id, Long.toString(tripId), seats.stream().map(seat -> new Pick(seat.carNumber(), seat.seatNumber())).toList(),
                expiry);
    }

    private static Instant earliest(Instant first, Instant second) {
        return first.isBefore(second) ? first : second;
    }
}
