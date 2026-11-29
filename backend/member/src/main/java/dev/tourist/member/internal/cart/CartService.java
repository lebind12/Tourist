package dev.tourist.member.internal.cart;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonIgnore;
import dev.tourist.lodging.api.LodgingBookings;
import dev.tourist.lodging.api.LodgingBookings.Selection;
import dev.tourist.lodging.api.LodgingQueries;
import dev.tourist.member.internal.cart.CartStore.Draft;
import dev.tourist.member.internal.cart.CartStore.Item;
import dev.tourist.member.internal.cart.CartStore.Kind;
import dev.tourist.transport.api.TripCartOffers;
import dev.tourist.transport.api.TripCartOffers.Grade;
import dev.tourist.transport.api.TransportBookings;
import dev.tourist.transport.api.TransportQueries;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionalEventListener;

@Service
class CartService {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private final CartStore cart;
    private final LodgingBookings lodging;
    private final TripCartOffers transport;
    private final TransportBookings transportBookings;
    private final TransportQueries transportQueries;
    private final Clock clock;

    CartService(CartStore cart, LodgingBookings lodging, TripCartOffers transport, TransportBookings transportBookings,
                TransportQueries transportQueries, Clock clock) {
        this.cart = cart;
        this.lodging = lodging;
        this.transport = transport;
        this.transportBookings = transportBookings;
        this.transportQueries = transportQueries;
        this.clock = clock;
    }

    List<View> items(UUID account) {
        return cart.list(account).stream().filter(item -> !alreadyPaid(account, item))
                .flatMap(item -> describe(item).stream())
                .sorted(Comparator.comparing(View::useAt).thenComparing(View::id)).toList();
    }

    @Transactional
    View add(UUID account, Draft draft) {
        UUID id = UUID.randomUUID();
        var view = describe(new Item(id, draft, 0, null, null)).orElseThrow(() -> new Rejected("INVALID_ITEM"));
        if (!cart.insert(account, id, draft, view.currentPrice(), clock.instant(), key(view))) {
            throw new Rejected("DUPLICATE_ITEM");
        }
        return withAddedPrice(view);
    }

    @Transactional
    View replace(UUID account, UUID id, Draft draft) {
        var item = cart.lock(account, id).orElseThrow(() -> new Rejected("ITEM_NOT_FOUND"));
        if (item.draft().from().isBefore(LocalDate.now(clock.withZone(SEOUL)))
                || describe(item).map(View::past).orElse(false)) throw new Rejected("ITEM_IN_PAST");
        // Keep the active checkout attached to the original dates and guest count. T07 replaces the status lookup.
        if (item.activeReservation() != null && item.draft().kind() == Kind.TRANSPORT) {
            try {
                transportBookings.abandonSelection(account, item.activeReservation());
            } catch (TransportBookings.Rejected rejected) {
                throw new Rejected(rejected.getMessage());
            }
        } else if (item.activeReservation() != null) {
            var status = lodging.status(account, item.activeReservation()).orElse(null);
            if (status == LodgingBookings.Status.PAYMENT_PENDING || status == LodgingBookings.Status.CONFIRMING) {
                throw new Rejected("BOOKING_IN_PROGRESS");
            }
            if (status == LodgingBookings.Status.CONFIRMED || status == LodgingBookings.Status.CANCELLED) {
                throw new Rejected("ITEM_NOT_FOUND");
            }
        }
        var view = describe(new Item(id, draft, 0, null, null)).orElseThrow(() -> new Rejected("INVALID_ITEM"));
        cart.replace(account, id, draft, view.currentPrice(), key(view));
        return withAddedPrice(view);
    }

    void remove(UUID account, UUID id) {
        if (!cart.remove(account, id)) throw new Rejected("ITEM_NOT_FOUND");
    }

    @Transactional
    Started start(UUID account, UUID id) {
        var item = cart.lock(account, id).orElseThrow(() -> new Rejected("ITEM_NOT_FOUND"));
        if (alreadyPaid(account, item)) throw new Rejected("ITEM_NOT_FOUND");
        var view = describe(item).orElseThrow(() -> new Rejected("ITEM_NOT_FOUND"));
        if (view.past()) throw new Rejected("ITEM_IN_PAST");
        if (view instanceof TransportView transportView) {
            var selected = transportView.selection();
            var selection = new TransportQueries.Selection(selected.tripId(), selected.date(),
                    TransportQueries.GradeCode.valueOf(selected.grade().name()), selected.passengers());
            try {
                var booking = transportBookings.start(account, id, selection);
                cart.link(account, id, booking.id());
                return new Started(booking.id(), booking.holdExpiresAt());
            } catch (TransportBookings.Rejected rejected) {
                throw new Rejected(rejected.getMessage(), selection);
            }
        }
        // Temporary synchronous call in booking-app. T07 replaces it with an event-driven start.
        var hold = lodging.hold(account, lodgingSelection(item.draft()));
        cart.link(account, id, hold.id());
        return new Started(hold.id(), hold.holdExpiresAt());
    }

    // T07 replaces this process-local event listener with an outbox consumer.
    @Async
    @TransactionalEventListener
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void release(LodgingBookings.HoldReleased release) {
        cart.unlink(release.reservationId());
    }

    // T07 replaces this process-local event listener with an outbox consumer.
    @Async
    @TransactionalEventListener
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void paid(LodgingBookings.PaymentConfirmed payment) {
        cart.finish(payment.reservationId());
    }

    @Async
    @TransactionalEventListener
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void releaseTransport(TransportBookings.Released release) {
        cart.unlink(release.reservationId());
    }

    @Async
    @TransactionalEventListener
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void payTransport(TransportBookings.Confirmed payment) {
        cart.finish(payment.reservationId());
    }

    private boolean alreadyPaid(UUID account, Item item) {
        if (item.activeReservation() == null) return false;
        // T07 replaces this synchronous lookup with the reservation projection.
        if (item.draft().kind() == Kind.TRANSPORT) {
            return transportBookings.find(account, item.activeReservation()).map(TransportBookings.Reservation::status)
                    .filter(status -> status == TransportBookings.Status.CONFIRMED || status == TransportBookings.Status.CANCELLED)
                    .isPresent();
        }
        var status = lodging.status(account, item.activeReservation()).orElse(null);
        return status == LodgingBookings.Status.CONFIRMED || status == LodgingBookings.Status.CANCELLED;
    }

    LodgingQueries.Alternatives alternatives(Selection selection) {
        return lodging.alternatives(selection);
    }

    List<TransportQueries.Alternative> alternatives(TransportQueries.Selection selection) {
        return transportQueries.alternatives(Long.parseLong(selection.tripId()), selection.date(),
                selection.grade(), selection.passengers()).orElseGet(List::of);
    }

    private Optional<View> describe(Item item) {
        var draft = item.draft();
        return switch (draft.kind()) {
            case LODGING -> {
                var selection = lodgingSelection(draft);
                yield lodging.offer(selection).map(offer -> new LodgingView(item.id(), Kind.LODGING, selection,
                        offer.title(), offer.detail(), offer.startsAt(), item.addedPrice(), offer.amount(),
                        !offer.startsAt().isAfter(clock.instant()), offer.point()));
            }
            case TRANSPORT -> {
                var grade = Grade.valueOf(draft.choice());
                var numeric = transport.find(draft.target(), draft.from(), grade, draft.quantity());
                var current = item.transportKey() == null ? numeric
                        : numeric.filter(offer -> offer.stableKey().equals(item.transportKey())).or(() ->
                                transport.findByKey(item.transportKey(), draft.from(), grade, draft.quantity()));
                yield current.map(offer -> new TransportView(item.id(), Kind.TRANSPORT,
                        new TransportSelection(Long.toString(offer.tripId()), draft.from(), grade, draft.quantity()),
                        offer.title(), offer.detail(),
                                offer.startsAt(), item.addedPrice(), offer.amount(),
                                !offer.startsAt().isAfter(clock.instant()), offer.routeId(), offer.stableKey()));
            }
        };
    }

    static Selection lodgingSelection(Draft draft) {
        return new Selection(Long.toString(draft.target()), draft.choice(), draft.from(), draft.to(), draft.quantity());
    }

    private static View withAddedPrice(View view) {
        return switch (view) {
            case LodgingView v -> new LodgingView(v.id(), v.kind(), v.selection(), v.title(), v.detail(), v.useAt(),
                    v.currentPrice(), v.currentPrice(), v.past(), v.point());
            case TransportView v -> new TransportView(v.id(), v.kind(), v.selection(), v.title(), v.detail(), v.useAt(),
                    v.currentPrice(), v.currentPrice(), v.past(), v.routeId(), v.stableKey());
        };
    }

    private static String key(View view) {
        return view instanceof TransportView transportView ? transportView.stableKey() : null;
    }

    sealed interface View permits LodgingView, TransportView {
        Instant useAt();
        UUID id();
        boolean past();
        long currentPrice();
    }

    record LodgingView(UUID id, Kind kind, Selection selection, String title, String detail, Instant useAt,
                       long addedPrice, long currentPrice, boolean past, List<Double> point) implements View { }

    record TransportSelection(String tripId, LocalDate date, Grade grade, int passengers) { }

    record TransportView(UUID id, Kind kind, TransportSelection selection, String title, String detail, Instant useAt,
                         long addedPrice, long currentPrice, boolean past, String routeId,
                         @JsonIgnore String stableKey) implements View { }

    record Started(String reservationId, @JsonInclude(JsonInclude.Include.NON_NULL) Instant holdExpiresAt) { }

    static final class Rejected extends RuntimeException {
        final TransportQueries.Selection transportSelection;
        Rejected(String code) { this(code, null); }
        Rejected(String code, TransportQueries.Selection transportSelection) {
            super(code);
            this.transportSelection = transportSelection;
        }
    }
}
