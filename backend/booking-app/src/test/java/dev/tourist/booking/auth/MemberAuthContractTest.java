package dev.tourist.booking.auth;

import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.UUID;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import static dev.tourist.booking.auth.AuthFlowTest.*;
import static com.atlassian.oai.validator.mockmvc.OpenApiValidationMatchers.openApi;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@SpringBootTest(classes = BookingApplication.class)
@Import(SessionServiceTest.TestClock.class)
class MemberAuthContractTest extends PostgresIntegrationTest {

    private static final String AUTH = "/member/auth";
    private static final String CONTRACT_URL = Path.of(System.getProperty("tourist.contracts.dir", "../contracts"),
            "member-auth.yaml").toUri().toString();
    private static final OpenApiInteractionValidator CONTRACT =
            OpenApiInteractionValidator.createForSpecificationUrl(CONTRACT_URL).build();

    @Autowired private WebApplicationContext context;
    @Autowired private SessionServiceTest.AdjustableClock clock;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        clock.reset();
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    void accountOperationsMatchTheContract() throws Exception {
        String email = UUID.randomUUID() + "@tourist.dev";
        String body = signupBody(email);
        var signedUp = check(post(AUTH + "/signup").contentType("application/json").content(body), 201);
        assertThat(signedUp.getResponse().getHeader("Set-Cookie")).contains("Secure");
        check(post(AUTH + "/signup").contentType("application/json").content(body), 409);
        check(post(AUTH + "/signup").contentType("application/json").content(signupBody("invalid-email")), 400);
        check(post(AUTH + "/trial"), 201);
        var login = check(post(AUTH + "/login").contentType("application/json").content("""
                {"email":"%s","password":"tourist-test-password"}
                """.formatted(email)), 200);
        check(post(AUTH + "/login").contentType("application/json").content("""
                {"email":"%s","password":"wrong"}
                """.formatted(email)), 401);
        check(get("/member/me").header("Authorization", "Bearer " + accessToken(login)), 200);
        check(get("/member/me"), 401);
        check(get("/member/.well-known/jwks.json"), 200);
    }

    @Test
    void refreshAndLogoutOperationsMatchTheContract() throws Exception {
        String original = refreshToken(check(post(AUTH + "/trial"), 201));
        var active = check(post(AUTH + "/refresh").cookie(refreshCookie(original)), 200);
        var grace = check(post(AUTH + "/refresh").cookie(refreshCookie(original)), 200);
        assertThat(grace.getResponse().getHeader("Set-Cookie")).isNull();

        clock.advance(Duration.ofSeconds(11));
        var reused = check(post(AUTH + "/refresh").cookie(refreshCookie(original)), 401);
        assertThat(reused.getResponse().getContentAsString()).contains("REFRESH_REUSED");
        assertThat(reused.getResponse().getHeader("Set-Cookie")).startsWith("tourist_rt=").contains("Max-Age=0");
        var revoked = check(post(AUTH + "/refresh").cookie(refreshCookie(refreshToken(active))), 401);
        assertThat(revoked.getResponse().getContentAsString()).contains("INVALID_REFRESH");
        assertThat(revoked.getResponse().getHeader("Set-Cookie")).contains("Path=/api/member/auth", "Max-Age=0");
        check(post(AUTH + "/logout"), 204);
        check(post(AUTH + "/logout").cookie(refreshCookie("unknown")), 204);
    }

    private MvcResult check(RequestBuilder request, int status) throws Exception {
        var result = mvc.perform(request).andReturn();
        var response = result.getResponse();
        assertThat(response.getStatus()).isEqualTo(status);
        var actualRequest = result.getRequest();
        boolean intentionallyMissingBearer = status == 401 && actualRequest.getRequestURI().equals("/member/me")
                && actualRequest.getHeader("Authorization") == null;
        if (!intentionallyMissingBearer) {
            openApi().isValid(CONTRACT_URL).match(result);
            return result;
        }

        // This request intentionally fails Bearer security, so only its response is validated.
        var model = SimpleResponse.Builder.status(status);
        for (String name : response.getHeaderNames()) {
            model.withHeader(name, List.copyOf(response.getHeaders(name)));
        }
        if (response.getContentAsByteArray().length > 0) {
            model.withBody(response.getContentAsByteArray());
        }
        var report = CONTRACT.validateResponse(result.getRequest().getRequestURI(),
                Request.Method.valueOf(result.getRequest().getMethod()), model.build());
        assertThat(report.hasErrors()).as("%s: %s", result.getRequest().getRequestURI(), report.getMessages()).isFalse();
        return result;
    }
}
