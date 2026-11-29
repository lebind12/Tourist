package dev.tourist.queue.internal;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import io.netty.channel.EventLoop;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.boot.reactor.netty.NettyReactiveWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.stereotype.Component;

@Component
final class HttpEventLoopProbe implements WebServerFactoryCustomizer<NettyReactiveWebServerFactory>, DisposableBean {

    private static final long PERIOD_NANOS = TimeUnit.MILLISECONDS.toNanos(100);
    private final Map<EventLoop, ScheduledFuture<?>> probes = new ConcurrentHashMap<>();
    private final Timer delay;

    HttpEventLoopProbe(MeterRegistry meters) {
        delay = meters.timer("tourist.queue.event.loop.delay");
    }

    @Override
    public void customize(NettyReactiveWebServerFactory factory) {
        factory.addServerCustomizers(server -> server.doOnConnection(connection ->
                probes.computeIfAbsent(connection.channel().eventLoop(), this::startProbe)));
    }

    private ScheduledFuture<?> startProbe(EventLoop eventLoop) {
        var task = new Runnable() {
            private long previous = System.nanoTime();

            @Override
            public void run() {
                long now = System.nanoTime();
                delay.record(Math.max(0, now - previous - PERIOD_NANOS), TimeUnit.NANOSECONDS);
                previous = now;
            }
        };
        return eventLoop.scheduleWithFixedDelay(task, PERIOD_NANOS, PERIOD_NANOS, TimeUnit.NANOSECONDS);
    }

    @Override
    public void destroy() {
        probes.values().forEach(probe -> probe.cancel(false));
    }
}
