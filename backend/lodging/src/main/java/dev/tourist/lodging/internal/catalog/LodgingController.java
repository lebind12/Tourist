package dev.tourist.lodging.internal.catalog;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import dev.tourist.lodging.api.AttractionLocations;
import dev.tourist.lodging.api.LodgingQueries;
import dev.tourist.lodging.api.LodgingQueries.*;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
class LodgingController {
    private static final int DEFAULT_RADIUS_METERS = 5_000;
    private static final int MAX_DISTANCE_METERS = 20_015_087;
    private static final String INVALID_SEARCH = "INVALID_SEARCH";
    private static final String INVALID_SELECTION = "INVALID_SELECTION";

    private final LodgingQueries queries;
    private final AttractionLocations attractions;

    LodgingController(LodgingQueries queries, AttractionLocations attractions) {
        this.queries = queries;
        this.attractions = attractions;
    }

    @GetMapping("/lodging/properties")
    Page search(@RequestParam Map<String, String> params) {
        String rawBounds = params.get("bounds");
        String attractionId = params.get("attractionId");
        require((rawBounds == null) != (attractionId == null));
        Bounds bounds = rawBounds == null ? null : bounds(rawBounds);
        Stay stay = stay(params.get("checkIn"), params.get("checkOut"), params.get("guests"));
        PropertyType type = params.containsKey("type") ? enumValue(PropertyType.class, params.get("type")) : null;
        Sort sort = enumValue(Sort.class, params.getOrDefault("sort", "DISTANCE"));
        int min = integer(params.get("minNightlyPrice"), 0, 0, Integer.MAX_VALUE);
        int max = integer(params.get("maxNightlyPrice"), Integer.MAX_VALUE, min, Integer.MAX_VALUE);
        int distance = integer(params.get("maxDistanceMeters"),
                bounds == null ? DEFAULT_RADIUS_METERS : MAX_DISTANCE_METERS, 1, MAX_DISTANCE_METERS);
        int page = integer(params.get("page"), 1, 1, 10_000);
        int limit = integer(params.get("limit"), 20, 1, 100);
        Optional<Point> origin = bounds == null ? id(attractionId).flatMap(attractions::find)
                : Optional.of(bounds.center());
        return origin.map(point -> queries.search(new Search(point, bounds, stay, type, min, max, distance, sort, page, limit)))
                .orElseGet(() -> new Page(List.of(), page, limit, 0));
    }

    @GetMapping("/lodging/properties/{lodgingId}")
    Detail detail(@PathVariable("lodgingId") String lodgingId, @RequestParam Map<String, String> params) {
        Stay stay = stay(params.get("checkIn"), params.get("checkOut"), params.get("guests"));
        String attractionId = params.get("attractionId");
        Optional<Point> origin = attractionId == null ? Optional.empty()
                : Optional.of(id(attractionId).flatMap(attractions::find)
                        .orElseThrow(() -> new ProblemException(HttpStatus.BAD_REQUEST, INVALID_SEARCH)));
        return id(lodgingId).flatMap(id -> queries.detail(id, stay, origin))
                .orElseThrow(() -> new ProblemException(HttpStatus.NOT_FOUND, "LODGING_NOT_FOUND"));
    }

    @PostMapping("/lodging/alternatives")
    Alternatives alternatives(@RequestBody JsonNode body) {
        try {
            require(body.isObject() && body.size() == 5);
            var lodgingId = id(text(body, "lodgingId"));
            var roomId = id(text(body, "roomId"));
            String guests = body.path("guests").isIntegralNumber() ? body.path("guests").asString() : "";
            Stay stay = stay(text(body, "checkIn"), text(body, "checkOut"), guests);
            if (lodgingId.isEmpty() || roomId.isEmpty()) return new Alternatives(List.of());
            return queries.alternatives(lodgingId.get(), roomId.get(), stay);
        } catch (ProblemException invalid) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, INVALID_SELECTION);
        }
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Problem> malformedSelection() {
        return problem(new ProblemException(HttpStatus.BAD_REQUEST, INVALID_SELECTION));
    }

    @ExceptionHandler(ProblemException.class)
    ResponseEntity<Problem> problem(ProblemException failure) {
        return ResponseEntity.status(failure.status).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(new Problem("about:blank", failure.status.getReasonPhrase(), failure.status.value(), failure.code));
    }

    private static Bounds bounds(String raw) {
        require(raw.length() <= 100 && raw.matches("-?[0-9]+(?:[.][0-9]+)?(?:,-?[0-9]+(?:[.][0-9]+)?){3}"));
        String[] fields = raw.split(",");
        BigDecimal west = new BigDecimal(fields[0]);
        BigDecimal south = new BigDecimal(fields[1]);
        BigDecimal east = new BigDecimal(fields[2]);
        BigDecimal north = new BigDecimal(fields[3]);
        BigDecimal maxSpan = BigDecimal.valueOf(2);
        var bounds = new Bounds(west.doubleValue(), south.doubleValue(), east.doubleValue(), north.doubleValue());
        require(west.compareTo(BigDecimal.valueOf(-180)) >= 0 && east.compareTo(BigDecimal.valueOf(180)) <= 0
                && south.compareTo(BigDecimal.valueOf(-90)) >= 0 && north.compareTo(BigDecimal.valueOf(90)) <= 0
                && bounds.west() < bounds.east() && bounds.south() < bounds.north()
                && east.subtract(west).compareTo(maxSpan) <= 0 && north.subtract(south).compareTo(maxSpan) <= 0);
        return bounds;
    }

    private static Stay stay(String in, String out, String rawGuests) {
        int guests = integer(rawGuests, 1, 1, 8);
        if (in == null && out == null) return new Stay(null, null, guests);
        Stay stay = new Stay(date(in), date(out), guests);
        require(stay.nights() >= 1 && stay.nights() <= 30);
        return stay;
    }

    private static LocalDate date(String raw) {
        require(raw != null && raw.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"));
        try {
            LocalDate date = LocalDate.parse(raw);
            require(date.getYear() >= 1);
            return date;
        } catch (java.time.format.DateTimeParseException invalid) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, INVALID_SEARCH);
        }
    }

    private static Optional<Long> id(String raw) {
        require(!raw.isBlank() && raw.length() <= 100 && raw.codePoints().noneMatch(Character::isISOControl));
        if (!raw.matches("[1-9][0-9]{0,18}")) return Optional.empty();
        try {
            return Optional.of(Long.parseLong(raw));
        } catch (NumberFormatException outOfRange) {
            return Optional.empty();
        }
    }

    private static int integer(String raw, int defaultValue, int min, int max) {
        if (raw == null) return defaultValue;
        require(raw.matches("[0-9]{1,10}"));
        long value = Long.parseLong(raw);
        require(value >= min && value <= max);
        return (int) value;
    }

    private static <E extends Enum<E>> E enumValue(Class<E> type, String raw) {
        try {
            return Enum.valueOf(type, raw);
        } catch (IllegalArgumentException invalid) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, INVALID_SEARCH);
        }
    }

    private static String text(JsonNode body, String property) {
        JsonNode value = body.path(property);
        require(value.isString());
        return value.asString();
    }

    private static void require(boolean valid) {
        if (!valid) throw new ProblemException(HttpStatus.BAD_REQUEST, INVALID_SEARCH);
    }

    private static final class ProblemException extends RuntimeException {
        private final HttpStatus status;
        private final String code;

        private ProblemException(HttpStatus status, String code) {
            this.status = status;
            this.code = code;
        }
    }

    record Problem(String type, String title, int status, String code) {
    }
}
