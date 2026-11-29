package dev.tourist.member.internal.tour;

import dev.tourist.member.api.tour.TourQueries;
import dev.tourist.member.api.tour.TourQueries.Bounds;
import dev.tourist.member.api.tour.TourQueries.PinSelection;
import dev.tourist.member.api.tour.TourQueries.RecommendationKind;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/tour")
class TourController {
    private final TourQueries queries;

    TourController(TourQueries queries) {
        this.queries = queries;
    }

    @GetMapping("/attractions")
    TourQueries.Page search(@RequestParam(name = "q", required = false) String q, @RequestParam(name = "area", required = false) String area,
                            @RequestParam(name = "sigungu", required = false) String sigungu, @RequestParam(name = "theme", required = false) String theme,
                            @RequestParam(name = "page", defaultValue = "0") int page, @RequestParam(name = "size", defaultValue = "20") int size) {
        require(page >= 0 && size >= 1 && size <= 100);
        validateText(q, 100);
        validateText(area, 20);
        validateText(sigungu, 20);
        validateText(theme, 50);
        return queries.search(q, area, sigungu, theme, page, size);
    }

    @GetMapping("/attractions/{id}")
    TourQueries.Detail detail(@PathVariable("id") long id) {
        require(id > 0 && id <= 9_007_199_254_740_991L);
        return queries.detail(id).orElseThrow(AttractionNotFound::new);
    }

    @GetMapping("/attractions/in-bounds")
    TourQueries.Pins bounds(@RequestParam("minLat") double minLat, @RequestParam("minLng") double minLng, @RequestParam("maxLat") double maxLat,
                           @RequestParam("maxLng") double maxLng, @RequestParam(name = "limit", defaultValue = "100") int limit,
                           @RequestParam(name = "selection", defaultValue = "nearest") PinSelection selection) {
        require(-90 <= minLat && minLat <= maxLat && maxLat <= 90
                && -180 <= minLng && minLng <= maxLng && maxLng <= 180 && limit >= 1 && limit <= 500);
        return queries.inBounds(new Bounds(minLat, minLng, maxLat, maxLng), limit, selection);
    }

    @GetMapping("/recommendations")
    TourQueries.Recommendations recommendations(@RequestParam("kind") String kind,
                                                 @RequestParam(name = "limit", defaultValue = "10") int limit) {
        require(limit >= 1 && limit <= 100);
        validateText(kind, 6);
        var parsed = switch (kind) {
            case "rising" -> RecommendationKind.rising;
            case "quiet" -> RecommendationKind.quiet;
            default -> throw new InvalidRequest();
        };
        return queries.recommendations(parsed, limit);
    }

    @ExceptionHandler({InvalidRequest.class, MethodArgumentTypeMismatchException.class,
            MissingServletRequestParameterException.class})
    ResponseEntity<Problem> badRequest() {
        return problem(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED");
    }

    @ExceptionHandler(AttractionNotFound.class)
    ResponseEntity<Problem> notFound() {
        return problem(HttpStatus.NOT_FOUND, "TOUR_ATTRACTION_NOT_FOUND");
    }

    private static ResponseEntity<Problem> problem(HttpStatus status, String code) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(new Problem("about:blank", status.getReasonPhrase(), status.value(), code));
    }

    private static void require(boolean valid) {
        if (!valid) throw new InvalidRequest();
    }

    private static void validateText(String value, int maxLength) {
        require(value == null || (value.codePointCount(0, value.length()) <= maxLength
                && value.codePoints().noneMatch(Character::isISOControl)));
    }

    private static final class InvalidRequest extends RuntimeException {
    }

    private static final class AttractionNotFound extends RuntimeException {
    }

    record Problem(String type, String title, int status, String code) {
    }
}
