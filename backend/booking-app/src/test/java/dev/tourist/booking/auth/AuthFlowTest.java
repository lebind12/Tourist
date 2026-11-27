package dev.tourist.booking.auth;

import java.time.Duration;
import java.util.UUID;

import com.jayway.jsonpath.JsonPath;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import dev.tourist.shared.api.auth.CurrentMember;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(classes = BookingApplication.class, properties = "tourist.auth.cookie-secure=false")
@Import({SessionServiceTest.TestClock.class, AuthFlowTest.ProtectedFixture.class})
@ExtendWith(OutputCaptureExtension.class)
class AuthFlowTest extends PostgresIntegrationTest {

    @Autowired private WebApplicationContext context;
    @Autowired private SessionServiceTest.AdjustableClock clock;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        clock.reset();
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    void signUpAndReadProfile() throws Exception {
        String email = UUID.randomUUID() + "@tourist.dev";
        var signup = mvc.perform(post("/member/auth/signup").contentType("application/json").content(signupBody(email)))
                .andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", "no-store")).andReturn();

        mvc.perform(get("/member/me").header("Authorization", "Bearer " + accessToken(signup)))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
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
        String email = UUID.randomUUID() + "@tourist.dev";
        var signup = mvc.perform(post("/member/auth/signup").contentType("application/json").content(signupBody(email)))
                .andExpect(status().isCreated()).andReturn();
        var login = mvc.perform(post("/member/auth/login").contentType("application/json").content("""
                {"email":"%s","password":"tourist-test-password"}
                """.formatted(email))).andExpect(status().isOk()).andReturn();
        String initial = refreshToken(login);
        assertThat(login.getResponse().getHeader("Set-Cookie"))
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

        String signupRefresh = refreshToken(signup);
        for (var result : new MvcResult[] {signup, login, refreshed, logout, rejected}) {
            assertThat(result.getResponse().getContentAsString()).doesNotContain(signupRefresh, initial, rotated);
        }
        assertThat(output.getAll()).doesNotContain(email, "tourist-test-password",
                accessToken(signup), accessToken(login), accessToken(refreshed), signupRefresh, initial, rotated);
    }

    @Test
    void validatesBearerVariations() throws Exception {
        var trial = mvc.perform(post("/member/auth/trial")).andExpect(status().isCreated()).andReturn();
        String token = accessToken(trial);
        mvc.perform(get("/member/me").header("Authorization", "bearer " + token)).andExpect(status().isOk());
        for (String malformed : new String[] {"Bearer  " + token, "Basic " + token, ""}) {
            mvc.perform(get("/member/me").header("Authorization", malformed))
                    .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_TOKEN"));
        }
        mvc.perform(get("/member/me").header("Authorization", "Bearer " + token, "Bearer " + token))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_TOKEN"));
    }

    @Test
    void rejectsExpiredAndCorruptedTokens() throws Exception {
        var trial = mvc.perform(post("/member/auth/trial")).andExpect(status().isCreated()).andReturn();
        String token = accessToken(trial);
        String corrupted = token.substring(0, token.lastIndexOf('.') + 1) + "AA";
        mvc.perform(get("/member/me").header("Authorization", "Bearer " + corrupted))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_TOKEN"));
        clock.advance(Duration.ofSeconds(931));
        mvc.perform(get("/member/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_TOKEN"));
    }

    @Test
    void resolvesTokenFailureOutsideTheMemberControllers() throws Exception {
        mvc.perform(get("/test/protected"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentType("application/problem+json"))
                .andExpect(header().string("WWW-Authenticate", "Bearer error=\"invalid_token\""))
                .andExpect(jsonPath("$.code").value("INVALID_TOKEN"));
    }

    @RestController
    static class ProtectedFixture {
        @GetMapping("/test/protected")
        String protectedRoute(@CurrentMember UUID memberId) {
            return memberId.toString();
        }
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
