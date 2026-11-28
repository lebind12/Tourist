package dev.tourist.lodging.internal.review;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import dev.tourist.lodging.api.ReviewAuthors;
import dev.tourist.lodging.api.ReviewReservations;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class LodgingReviewService {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private final JdbcClient jdbc;
    private final Clock clock;
    private final ReviewAuthors authors;
    private final Optional<ReviewReservations> reservations;

    LodgingReviewService(JdbcClient jdbc, Clock clock, ReviewAuthors authors, Optional<ReviewReservations> reservations) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.authors = authors;
        this.reservations = reservations;
    }

    @Transactional(readOnly = true)
    Optional<Reviews> list(long lodgingId) {
        return jdbc.sql("""
                SELECT r.id, r.generated, r.author, r.rating, r.body, r.created_at,
                    count(*) FILTER (WHERE NOT r.generated) OVER () AS member_count,
                    avg(r.rating) FILTER (WHERE NOT r.generated) OVER () AS member_average
                FROM lodging.lodging l LEFT JOIN lodging.review r ON r.lodging_id = l.id
                WHERE l.id = :lodging
                ORDER BY r.created_at DESC, r.id DESC
                """).param("lodging", lodgingId).query(rs -> {
                    if (!rs.next()) return Optional.empty();
                    var summary = new Summary(rs.getLong("member_count"), rs.getBigDecimal("member_average"));
                    var items = new ArrayList<Review>();
                    do {
                        if (rs.getObject("id") != null) items.add(review(rs, 0));
                    } while (rs.next());
                    return Optional.of(new Reviews(items, summary));
                });
    }

    @Transactional
    Review create(long lodgingId, UUID accountId, Draft draft) {
        if (!jdbc.sql("SELECT EXISTS(SELECT 1 FROM lodging.lodging WHERE id = :lodging)")
                .param("lodging", lodgingId).query(Boolean.class).single()) {
            throw new Rejected(Reason.LODGING_NOT_FOUND);
        }

        var now = clock.instant();
        var today = now.atZone(SEOUL).toLocalDate();
        reservations.flatMap(source -> source.findForReview(draft.reservationId()))
                .filter(stay -> stay.accountId().equals(accountId) && stay.lodgingId() == lodgingId
                        && stay.confirmed() && stay.checkOut().isBefore(today))
                .orElseThrow(() -> new Rejected(Reason.COMPLETED_STAY_REQUIRED));
        String author = authors.displayName(accountId)
                .orElseThrow(() -> new Rejected(Reason.INVALID_TOKEN));

        return jdbc.sql("""
                INSERT INTO lodging.review (id, lodging_id, account_id, reservation_id, author, rating, body,
                                            generated, created_at)
                VALUES (:id, :lodging, :account, :reservation, :author, :rating, :body, false, :createdAt)
                ON CONFLICT DO NOTHING
                RETURNING id, generated, author, rating, body, created_at
                """).param("id", UUID.randomUUID()).param("lodging", lodgingId).param("account", accountId)
                .param("reservation", draft.reservationId()).param("author", author).param("rating", draft.rating())
                .param("body", draft.comment()).param("createdAt", now.atOffset(ZoneOffset.UTC))
                .query(LodgingReviewService::review).optional()
                .orElseThrow(() -> new Rejected(Reason.REVIEW_EXISTS));
    }

    private static Review review(ResultSet rs, int row) throws SQLException {
        return new Review(rs.getString("id"), rs.getBoolean("generated") ? Source.GENERATED : Source.MEMBER,
                rs.getString("author"), rs.getInt("rating"), rs.getString("body"),
                rs.getObject("created_at", OffsetDateTime.class).toInstant().toString());
    }

    enum Source { MEMBER, GENERATED }

    enum Reason { LODGING_NOT_FOUND, COMPLETED_STAY_REQUIRED, INVALID_TOKEN, REVIEW_EXISTS }

    static final class Rejected extends RuntimeException {
        final Reason reason;

        Rejected(Reason reason) {
            this.reason = reason;
        }
    }

    record Draft(String reservationId, int rating, String comment) {
    }

    record Review(String id, Source source, String author, int rating, String comment, String createdAt) {
    }

    record Summary(long count, BigDecimal average) {
    }

    record Reviews(List<Review> items, Summary summary) {
    }
}
