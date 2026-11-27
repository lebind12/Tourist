package dev.tourist.booking.system;

import java.nio.file.Path;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import static com.atlassian.oai.validator.mockmvc.OpenApiValidationMatchers.openApi;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class SystemPingContractTest {

    private static final String CONTRACT = Path.of(System.getProperty("tourist.contracts.dir", "../contracts"), "system.yaml")
            .toUri().toString();

    @Test
    void validResponseMatchesContract() throws Exception {
        MockMvcBuilders.standaloneSetup(new SystemPingController()).build()
                .perform(get("/system/ping"))
                .andExpect(status().isOk())
                .andExpect(openApi().isValid(CONTRACT));
    }

    @Test
    void invalidResponseIsRejected() throws Exception {
        var result = MockMvcBuilders.standaloneSetup(new InvalidPingController()).build()
                .perform(get("/system/ping"))
                .andExpect(status().isOk());

        var error = assertThrows(RuntimeException.class, () -> result.andExpect(openApi().isValid(CONTRACT)));
        assertTrue(error.getMessage().contains("status"), error::getMessage);
    }

    @RestController
    static class InvalidPingController {
        @GetMapping("/system/ping")
        Map<String, Integer> ping() {
            return Map.of("status", 1);
        }
    }
}
