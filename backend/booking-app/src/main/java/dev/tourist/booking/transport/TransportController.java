package dev.tourist.booking.transport;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.regex.Pattern;

import dev.tourist.transport.api.TransportQueries;
import dev.tourist.transport.api.TransportQueries.Alternative;
import dev.tourist.transport.api.TransportQueries.GradeCode;
import dev.tourist.transport.api.TransportQueries.Mode;
import dev.tourist.transport.api.TransportQueries.Route;
import dev.tourist.transport.api.TransportQueries.SeatMap;
import dev.tourist.transport.api.TransportQueries.Stop;
import dev.tourist.transport.api.TransportQueries.Trip;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/transport")
class TransportController {
    private static final String POSITIVE_ID = "[1-9][0-9]{0,18}";
    private static final Pattern ID = Pattern.compile(POSITIVE_ID);
    private static final Pattern ROUTE_ID = Pattern.compile("(" + POSITIVE_ID + ")-(" + POSITIVE_ID + ")");
    private static final Pattern DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");

    private final TransportQueries queries;

    TransportController(TransportQueries queries) {
        this.queries = queries;
    }

    @GetMapping("/stops")
    Items<Stop> stops(@RequestParam(name = "q", required = false) String query,
                      @RequestParam(name = "mode", required = false) String mode) {
        if (query != null && (query.codePointCount(0, query.length()) > 100
                || query.codePoints().anyMatch(Character::isISOControl))) {
            throw new TransportProblem(Code.INVALID_SEARCH);
        }
        Mode parsedMode = switch (mode) {
            case null -> null;
            case "RAIL" -> Mode.RAIL;
            case "BUS" -> Mode.BUS;
            default -> throw new TransportProblem(Code.INVALID_SEARCH);
        };
        return new Items<>(queries.stops(query, parsedMode));
    }

    @GetMapping("/trips")
    Items<Trip> trips(@RequestParam("from") String from, @RequestParam("to") String to,
                      @RequestParam("date") String date, @RequestParam("passengers") int passengers) {
        Code code = Code.INVALID_SEARCH;
        requirePassengers(passengers, code);
        return new Items<>(queries.trips(id(from, code), id(to, code), date(date, code))
                .orElseThrow(() -> new TransportProblem(code)));
    }

    @GetMapping("/trips/{tripId}/seats")
    ResponseEntity<SeatMap> seats(@PathVariable("tripId") String tripId) {
        Code code = Code.TRIP_NOT_FOUND;
        var seatMap = queries.seatMap(id(tripId, code)).orElseThrow(() -> new TransportProblem(code));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(seatMap);
    }

    @GetMapping("/routes/{routeId}")
    Route route(@PathVariable("routeId") String routeId) {
        Code code = Code.ROUTE_NOT_FOUND;
        var endpoints = ROUTE_ID.matcher(routeId);
        if (!endpoints.matches()) throw new TransportProblem(code);
        return queries.route(id(endpoints.group(1), code), id(endpoints.group(2), code))
                .orElseThrow(() -> new TransportProblem(code));
    }

    @PostMapping("/alternatives")
    Items<Alternative> alternatives(@RequestBody JsonNode selection) {
        Code code = Code.INVALID_SELECTION;
        JsonNode passengers = selection.path("passengers");
        if (!selection.isObject() || selection.size() != 4
                || !passengers.isIntegralNumber() || !passengers.canConvertToInt()) {
            throw new TransportProblem(code);
        }
        int count = passengers.intValue();
        requirePassengers(count, code);
        long tripId = id(text(selection, "tripId", code), code);
        LocalDate day = date(text(selection, "date", code), code);
        GradeCode grade;
        try {
            grade = GradeCode.valueOf(text(selection, "grade", code));
        } catch (IllegalArgumentException invalidGrade) {
            throw new TransportProblem(code);
        }
        return new Items<>(queries.alternatives(tripId, day, grade, count)
                .orElseThrow(() -> new TransportProblem(code)));
    }

    @ExceptionHandler(TransportProblem.class)
    ResponseEntity<Problem> handle(TransportProblem problem) {
        return problem(problem.code);
    }

    @ExceptionHandler({MethodArgumentTypeMismatchException.class, MissingServletRequestParameterException.class})
    ResponseEntity<Problem> invalidSearch() {
        return problem(Code.INVALID_SEARCH);
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, HttpMediaTypeNotSupportedException.class})
    ResponseEntity<Problem> invalidSelection() {
        return problem(Code.INVALID_SELECTION);
    }

    private static void requirePassengers(int passengers, Code code) {
        if (passengers < 1 || passengers > 8) throw new TransportProblem(code);
    }

    private static long id(String value, Code code) {
        if (!ID.matcher(value).matches()) throw new TransportProblem(code);
        try {
            return Long.parseLong(value);
        } catch (NumberFormatException invalidId) {
            throw new TransportProblem(code);
        }
    }

    private static LocalDate date(String value, Code code) {
        if (!DATE.matcher(value).matches()) throw new TransportProblem(code);
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException invalidDate) {
            throw new TransportProblem(code);
        }
    }

    private static String text(JsonNode node, String name, Code code) {
        JsonNode value = node.path(name);
        if (!value.isString()) throw new TransportProblem(code);
        return value.stringValue();
    }

    private static ResponseEntity<Problem> problem(Code code) {
        HttpStatus status = code.status;
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(new Problem("about:blank", status.getReasonPhrase(), status.value(), code));
    }

    private enum Code {
        INVALID_SEARCH(HttpStatus.BAD_REQUEST),
        ROUTE_NOT_FOUND(HttpStatus.NOT_FOUND),
        INVALID_SELECTION(HttpStatus.BAD_REQUEST),
        TRIP_NOT_FOUND(HttpStatus.NOT_FOUND);

        private final HttpStatus status;

        Code(HttpStatus status) {
            this.status = status;
        }
    }

    private static final class TransportProblem extends RuntimeException {
        private final Code code;

        TransportProblem(Code code) {
            this.code = code;
        }
    }

    record Items<T>(List<T> items) {}

    record Problem(String type, String title, int status, Code code) {}
}
