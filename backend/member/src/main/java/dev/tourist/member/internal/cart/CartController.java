package dev.tourist.member.internal.cart;

import dev.tourist.lodging.api.LodgingBookings;
import dev.tourist.member.internal.cart.CartService.Rejected;
import dev.tourist.member.internal.cart.CartStore.Draft;
import dev.tourist.member.internal.cart.CartStore.Kind;
import dev.tourist.shared.api.auth.CurrentMember;
import dev.tourist.transport.api.TripCartOffers.Grade;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/cart/items")
class CartController {
    private final CartService cart;

    CartController(CartService cart) { this.cart = cart; }

    @GetMapping
    Map<String, ?> items(@CurrentMember UUID account) { return Map.of("items", cart.items(account)); }

    @PostMapping
    ResponseEntity<CartService.View> add(@CurrentMember UUID account, @RequestBody JsonNode draft) {
        return ResponseEntity.status(HttpStatus.CREATED).body(cart.add(account, parse(draft)));
    }

    @PutMapping("/{itemId}")
    CartService.View replace(@CurrentMember UUID account, @PathVariable("itemId") String itemId, @RequestBody JsonNode draft) {
        return cart.replace(account, itemId(itemId), parse(draft));
    }

    @DeleteMapping("/{itemId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(@CurrentMember UUID account, @PathVariable("itemId") String itemId) {
        cart.remove(account, itemId(itemId));
    }

    @PostMapping("/{itemId}/start")
    CartService.Started start(@CurrentMember UUID account, @PathVariable("itemId") String itemId) {
        return cart.start(account, itemId(itemId));
    }

    @ExceptionHandler(Rejected.class)
    ResponseEntity<Map<String, Object>> rejected(Rejected failure) {
        var status = switch (failure.getMessage()) {
            case "ITEM_NOT_FOUND" -> HttpStatus.NOT_FOUND;
            case "INVALID_ITEM" -> HttpStatus.BAD_REQUEST;
            default -> HttpStatus.CONFLICT;
        };
        if ("SOLD_OUT".equals(failure.getMessage()) && failure.transportSelection != null) {
            var body = body(status, failure.getMessage());
            body.put("alternatives", Map.of("items", cart.alternatives(failure.transportSelection)));
            return response(status, body);
        }
        if (failure.holidayEventId != null) {
            var body = body(status, failure.getMessage());
            body.put("holidayEventId", failure.holidayEventId);
            return response(status, body);
        }
        return problem(status, failure.getMessage());
    }

    @ExceptionHandler(LodgingBookings.Rejected.class)
    ResponseEntity<Map<String, Object>> lodgingRejected(LodgingBookings.Rejected failure) {
        if (failure.reason() != LodgingBookings.Reason.SOLD_OUT) return problem(HttpStatus.CONFLICT, "ITEM_IN_PAST");
        var body = body(HttpStatus.CONFLICT, "SOLD_OUT");
        body.put("alternatives", cart.alternatives(failure.selection()));
        return response(HttpStatus.CONFLICT, body);
    }

    @ExceptionHandler(DuplicateKeyException.class)
    ResponseEntity<Map<String, Object>> duplicate() { return problem(HttpStatus.CONFLICT, "DUPLICATE_ITEM"); }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Map<String, Object>> invalidBody() { return problem(HttpStatus.BAD_REQUEST, "INVALID_ITEM"); }

    static ResponseEntity<Map<String, Object>> problem(HttpStatus status, String code) {
        return response(status, body(status, code));
    }

    private static Map<String, Object> body(HttpStatus status, String code) {
        return new LinkedHashMap<>(Map.of("type", "about:blank", "title", status.getReasonPhrase(),
                "status", status.value(), "code", code));
    }

    private static ResponseEntity<Map<String, Object>> response(HttpStatus status, Map<String, Object> body) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body);
    }

    private static UUID itemId(String value) {
        try {
            var id = UUID.fromString(value);
            if (id.toString().equals(value)) return id;
        } catch (IllegalArgumentException ignored) { }
        throw new Rejected("ITEM_NOT_FOUND");
    }

    private static Draft parse(JsonNode draft) {
        var selection = draft.path("selection");
        if (!draft.isObject() || draft.size() != 2 || !selection.isObject()) throw new Rejected("INVALID_ITEM");
        try {
            return switch (draft.path("kind").asString("")) {
                case "LODGING" -> {
                    var stay = LodgingBookings.Selection.parse(selection);
                    yield new Draft(Kind.LODGING, stay.property(), stay.roomId(), stay.checkIn(), stay.checkOut(), stay.guests());
                }
                case "TRANSPORT" -> transport(selection);
                default -> throw new Rejected("INVALID_ITEM");
            };
        } catch (LodgingBookings.Rejected | IllegalArgumentException | DateTimeParseException invalid) {
            throw new Rejected("INVALID_ITEM");
        }
    }

    private static Draft transport(JsonNode selection) {
        var trip = selection.path("tripId").textValue();
        var passengers = selection.path("passengers");
        if (selection.size() != 4 || trip == null || !trip.matches("[1-9][0-9]{0,18}")
                || !passengers.isIntegralNumber() || !passengers.canConvertToInt() || passengers.asInt() < 1
                || passengers.asInt() > 8) throw new Rejected("INVALID_ITEM");
        var day = LocalDate.parse(selection.path("date").asString(""));
        return new Draft(Kind.TRANSPORT, Long.parseLong(trip), Grade.valueOf(selection.path("grade").asString("")).name(),
                day, day, passengers.asInt());
    }
}
