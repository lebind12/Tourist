package dev.tourist.shared.api.events;

import java.util.Objects;

import tools.jackson.databind.cfg.DateTimeFeature;
import tools.jackson.databind.json.JsonMapper;

public final class EventJson {
    private static final JsonMapper MAPPER = JsonMapper.builder()
            .disable(DateTimeFeature.WRITE_DATES_AS_TIMESTAMPS).build();

    private EventJson() {
    }

    public static String write(EventEnvelope event) {
        return MAPPER.writeValueAsString(Objects.requireNonNull(event));
    }

    public static EventEnvelope read(String json) {
        return Objects.requireNonNull(MAPPER.readValue(json, EventEnvelope.class), "Event envelope is required");
    }

    static EventEnvelope read(byte[] json) {
        return Objects.requireNonNull(MAPPER.readValue(json, EventEnvelope.class), "Event envelope is required");
    }
}
