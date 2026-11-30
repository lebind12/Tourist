package dev.tourist.booking;

import dev.tourist.booking.config.SchemaMigrationConfig;
import java.util.Arrays;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication(scanBasePackages = "dev.tourist")
public class BookingApplication {

    public static void main(String[] args) {
        if (Arrays.asList(args).contains("--migrate-lodging-v9")) {
            if (args.length != 1) throw new IllegalArgumentException("Pass --migrate-lodging-v9 by itself");
            SchemaMigrationConfig.migrateLodgingV9();
            return;
        }
        SpringApplication.run(BookingApplication.class, args);
    }
}
