package dev.tourist.queue.internal;

import java.util.Map;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
final class AdmissionKeysController {

    private final AdmissionSigningKeys keys;

    AdmissionKeysController(AdmissionSigningKeys keys) {
        this.keys = keys;
    }

    @GetMapping("/holiday/.well-known/jwks.json")
    Map<String, Object> jwks() {
        return keys.publicKeys.toJSONObject();
    }
}
