package dev.tourist.booking.auth;

import java.util.UUID;

import com.jayway.jsonpath.JsonPath;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(classes = BookingApplication.class, properties = "tourist.auth.cookie-secure=false")
@ExtendWith(OutputCaptureExtension.class)
class AuthFlowTest extends PostgresIntegrationTest {

    @Autowired private WebApplicationContext context;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    void signUpAndReadProfile() throws Exception {
        String email = UUID.randomUUID() + "@tourist.dev";
        var signup = mvc.perform(post("/member/auth/signup").contentType("application/json").content(signupBody(email)))
                .andExpect(status().isCreated()).andReturn();

        mvc.perform(get("/member/me").header("Authorization", "Bearer " + accessToken(signup)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value(email))
                .andExpect(jsonPath("$.kind").value("regular"));
    }

    @Test
    void requiresBearerToken() throws Exception {
        mvc.perform(get("/member/me")).andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", "Bearer error=\"invalid_token\""))
                .andExpect(jsonPath("$.code").value("INVALID_TOKEN"));
    }

    @Test
    void rotatesCookieWithoutExposingRawTokensInBodiesOrLogs(CapturedOutput output) throws Exception {
        var trial = mvc.perform(post("/member/auth/trial")).andExpect(status().isCreated()).andReturn();
        String initial = refreshToken(trial);
        assertThat(trial.getResponse().getHeader("Set-Cookie"))
                .contains("HttpOnly", "SameSite=Strict", "Path=/api/member/auth", "Max-Age=1209600")
                .doesNotContain("Secure");

        var refreshed = mvc.perform(post("/member/auth/refresh").cookie(refreshCookie(initial)))
                .andExpect(status().isOk()).andReturn();
        String rotated = refreshToken(refreshed);
        assertThat(rotated).isNotEqualTo(initial);
        var logout = mvc.perform(post("/member/auth/logout").cookie(refreshCookie(rotated)))
                .andExpect(status().isNoContent())
                .andExpect(header().string("Set-Cookie", org.hamcrest.Matchers.containsString("Max-Age=0")))
                .andReturn();
        var rejected = mvc.perform(post("/member/auth/refresh").cookie(refreshCookie(rotated)))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_REFRESH"))
                .andReturn();

        for (var result : new MvcResult[] {trial, refreshed, logout, rejected}) {
            assertThat(result.getResponse().getContentAsString()).doesNotContain(initial, rotated);
        }
        assertThat(output.getAll()).doesNotContain(initial, rotated);
    }

    static String signupBody(String email) {
        return """
                {"email":"%s","password":"tourist-test-password","displayName":"Traveler"}
                """.formatted(email);
    }

    static String accessToken(MvcResult result) throws Exception {
        return JsonPath.read(result.getResponse().getContentAsString(), "$.accessToken");
    }

    static String refreshToken(MvcResult result) {
        String header = result.getResponse().getHeader("Set-Cookie");
        assertThat(header).startsWith("tourist_rt=");
        return header.split(";", 2)[0].substring("tourist_rt=".length());
    }

    static Cookie refreshCookie(String token) {
        return new Cookie("tourist_rt", token);
    }
}
