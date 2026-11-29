package dev.tourist.member.internal.cart;

import dev.tourist.lodging.api.LodgingBookings;
import dev.tourist.lodging.api.LodgingBookings.Selection;
import dev.tourist.lodging.api.LodgingQueries;
import dev.tourist.member.internal.cart.CartStore.Draft;
import dev.tourist.member.internal.cart.CartStore.Item;
import dev.tourist.member.internal.cart.CartStore.Kind;
import dev.tourist.transport.api.TripCartOffers;
import dev.tourist.transport.api.TripCartOffers.Grade;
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
    private final Clock clock;

    CartService(CartStore cart, LodgingBookings lodging, TripCartOffers transport, Clock clock) {
        this.cart = cart;
        this.lodging = lodging;
        this.transport = transport;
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
        var view = describe(new Item(id, draft, 0, null)).orElseThrow(() -> new Rejected("INVALID_ITEM"));
        if (!cart.insert(account, id, draft, view.currentPrice(), clock.instant())) throw new Rejected("DUPLICATE_ITEM");
        return withAddedPrice(view);
    }

    @Transactional
    View replace(UUID account, UUID id, Draft draft) {
        var item = cart.lock(account, id).orElseThrow(() -> new Rejected("ITEM_NOT_FOUND"));
        if (item.draft().from().isBefore(LocalDate.now(clock.withZone(SEOUL)))
                || describe(item).map(View::past).orElse(false)) throw new Rejected("ITEM_IN_PAST");
        // Keep the active checkout attached to the original dates and guest count. T07 replaces the status lookup.
        if (item.activeReservation() != null) {
            var status = lodging.status(account, item.activeReservation()).orElse(null);
            if (status == LodgingBookings.Status.PAYMENT_PENDING || status == LodgingBookings.Status.CONFIRMING) {
                throw new Rejected("BOOKING_IN_PROGRESS");
            }
            if (status == LodgingBookings.Status.CONFIRMED || status == LodgingBookings.Status.CANCELLED) {
                throw new Rejected("ITEM_NOT_FOUND");
            }
        }
        var view = describe(new Item(id, draft, 0, null)).orElseThrow(() -> new Rejected("INVALID_ITEM"));
        cart.replace(account, id, draft, view.currentPrice());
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
        if (item.draft().kind() == Kind.TRANSPORT) throw new Rejected("TRANSPORT_NOT_READY");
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

    private boolean alreadyPaid(UUID account, Item item) {
        if (item.activeReservation() == null) return false;
        // T07 replaces this synchronous lookup with the reservation projection.
        var status = lodging.status(account, item.activeReservation()).orElse(null);
        return status == LodgingBookings.Status.CONFIRMED || status == LodgingBookings.Status.CANCELLED;
    }

    LodgingQueries.Alternatives alternatives(Selection selection) {
        return lodging.alternatives(selection);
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
                var selection = new TransportSelection(Long.toString(draft.target()), draft.from(),
                        Grade.valueOf(draft.choice()), draft.quantity());
                yield transport.find(draft.target(), selection.date(), selection.grade(), selection.passengers())
                        .map(offer -> new TransportView(item.id(), Kind.TRANSPORT, selection, offer.title(), offer.detail(),
                                offer.startsAt(), item.addedPrice(), offer.amount(),
                                !offer.startsAt().isAfter(clock.instant()), offer.routeId()));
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
                    v.currentPrice(), v.currentPrice(), v.past(), v.routeId());
        };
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
                         long addedPrice, long currentPrice, boolean past, String routeId) implements View { }

    record Started(String reservationId, Instant holdExpiresAt) { }

    static final class Rejected extends RuntimeException {
        Rejected(String code) { super(code); }
    }
}
