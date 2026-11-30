package dev.tourist.lodging.internal.demo;

import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@Profile("!local-readonly")
public class DemoLodging {
    public static final long ID = 900000001L;
    private final JdbcClient jdbc;

    DemoLodging(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @EventListener(ApplicationReadyEvent.class)
    @Scheduled(cron = "0 5 0 * * *", zone = "Asia/Seoul")
    public void rollInventory() {
        jdbc.sql("SELECT lodging.roll_demo_inventory()").query((rs, row) -> true).single();
    }
}
