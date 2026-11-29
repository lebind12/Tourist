package dev.tourist.shared.api.events;

import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.Context;
import io.opentelemetry.context.propagation.TextMapGetter;
import java.util.HashMap;
import java.util.List;

public record EventTrace(String traceparent, String tracestate) {
    public static final EventTrace NONE = new EventTrace(null, null);
    static final String PARENT = "traceparent";
    static final String STATE = "tracestate";
    private static final W3CTraceContextPropagator PROPAGATOR = W3CTraceContextPropagator.getInstance();
    private static final TextMapGetter<EventTrace> HEADERS = new TextMapGetter<>() {
        @Override
        public Iterable<String> keys(EventTrace carrier) {
            return List.of(PARENT, STATE);
        }

        @Override
        public String get(EventTrace carrier, String key) {
            return switch (key) {
                case PARENT -> carrier.traceparent();
                case STATE -> carrier.tracestate();
                default -> null;
            };
        }
    };

    public static EventTrace current() {
        var headers = new HashMap<String, String>();
        PROPAGATOR.inject(Context.current(), headers, (carrier, key, value) -> carrier.put(key, value));
        return new EventTrace(headers.get(PARENT), headers.get(STATE));
    }

    Context context() {
        return PROPAGATOR.extract(Context.root(), this, HEADERS);
    }
}
