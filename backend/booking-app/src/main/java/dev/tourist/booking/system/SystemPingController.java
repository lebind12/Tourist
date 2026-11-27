package dev.tourist.booking.system;

import java.util.Map;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SystemPingController {

    @GetMapping("/system/ping")
    public Map<String, String> ping() {
        return Map.of("status", "ok", "service", "booking");
    }
}
