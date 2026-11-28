package dev.tourist.lodging.internal.review;

import java.util.Map;
import java.util.UUID;

import dev.tourist.lodging.internal.review.LodgingReviewService.Draft;
import dev.tourist.lodging.internal.review.LodgingReviewService.Reason;
import dev.tourist.lodging.internal.review.LodgingReviewService.Rejected;
import dev.tourist.lodging.internal.review.LodgingReviewService.Review;
import dev.tourist.lodging.internal.review.LodgingReviewService.Reviews;
import dev.tourist.shared.api.auth.CurrentMember;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/lodging/properties/{lodgingId}/reviews")
class LodgingReviewController {
    private final LodgingReviewService reviews;

    LodgingReviewController(LodgingReviewService reviews) {
        this.reviews = reviews;
    }

    @GetMapping
    Reviews list(@PathVariable("lodgingId") String lodgingId) {
        return reviews.list(id(lodgingId)).orElseThrow(() -> new Rejected(Reason.LODGING_NOT_FOUND));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    Review create(@PathVariable("lodgingId") String lodgingId, @CurrentMember UUID accountId,
                  @RequestBody Map<String, Object> body) {
        return reviews.create(id(lodgingId), accountId, draft(body));
    }

    private static Draft draft(Map<String, Object> body) {
        if (body.size() != 3 || !(body.get("reservationId") instanceof String reservation)
                || !(body.get("rating") instanceof Integer rating) || !(body.get("comment") instanceof String comment)
                || !validText(reservation, 100) || reservation.codePoints().anyMatch(Character::isISOControl)
                || rating < 1 || rating > 5 || !validText(comment, 1000)
                || comment.codePoints().anyMatch(LodgingReviewController::invalidCommentCharacter)) {
            throw new InvalidReview();
        }
        return new Draft(reservation, rating, comment.strip());
    }

    private static boolean validText(String value, int maxLength) {
        return !value.isBlank() && value.codePointCount(0, value.length()) <= maxLength;
    }

    private static boolean invalidCommentCharacter(int character) {
        return Character.isISOControl(character) && character != '\n' && character != '\r' && character != '\t';
    }

    private static long id(String raw) {
        if (raw.matches("[1-9][0-9]{0,18}")) {
            try {
                return Long.parseLong(raw);
            } catch (NumberFormatException outOfRange) {
                throw new Rejected(Reason.LODGING_NOT_FOUND);
            }
        }
        throw new Rejected(Reason.LODGING_NOT_FOUND);
    }

    @ExceptionHandler({InvalidReview.class, HttpMessageNotReadableException.class})
    ResponseEntity<Problem> invalidReview() {
        return problem(HttpStatus.BAD_REQUEST, "INVALID_REVIEW");
    }

    @ExceptionHandler(InvalidAccessTokenException.class)
    ResponseEntity<Problem> invalidToken() {
        return problem(HttpStatus.UNAUTHORIZED, "INVALID_TOKEN");
    }

    @ExceptionHandler(Rejected.class)
    ResponseEntity<Problem> rejected(Rejected rejection) {
        HttpStatus status = switch (rejection.reason) {
            case LODGING_NOT_FOUND -> HttpStatus.NOT_FOUND;
            case COMPLETED_STAY_REQUIRED -> HttpStatus.FORBIDDEN;
            case INVALID_TOKEN -> HttpStatus.UNAUTHORIZED;
            case REVIEW_EXISTS -> HttpStatus.CONFLICT;
        };
        return problem(status, rejection.reason.name());
    }

    private static ResponseEntity<Problem> problem(HttpStatus status, String code) {
        var response = ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON);
        if (status == HttpStatus.UNAUTHORIZED) {
            response.cacheControl(CacheControl.noStore())
                    .header(HttpHeaders.WWW_AUTHENTICATE, "Bearer error=\"invalid_token\"");
        }
        return response.body(new Problem("about:blank", status.getReasonPhrase(), status.value(), code));
    }

    private static final class InvalidReview extends RuntimeException {
    }

    record Problem(String type, String title, int status, String code) {
    }
}
