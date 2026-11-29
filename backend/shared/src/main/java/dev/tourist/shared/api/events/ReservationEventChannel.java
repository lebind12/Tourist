package dev.tourist.shared.api.events;

public final class ReservationEventChannel {
    public static final String LODGING_TOPIC = "tourist.lodging.reservation.v1";
    public static final String TRANSPORT_TOPIC = "tourist.transport.reservation.v1";
    public static final String MEMBER_GROUP = "tourist-member-reservation-view-v1";

    private ReservationEventChannel() {
    }
}
