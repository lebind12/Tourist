package dev.tourist.booking.auth;

import com.jayway.jsonpath.JsonPath;
import com.nimbusds.jwt.SignedJWT;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(classes = BookingApplication.class, properties = {
    "tourist.admin.owner-password=integration-owner",
    "tourist.admin.trusted-proxies=198.51.100.0/28,2001:db8:10::1",
})
class AdminAuthFlowTest extends PostgresIntegrationTest {

    @Autowired private WebApplicationContext context;

    @Test
    void distinctAudienceAndRoleAreSignedAndDemoCannotDelete() throws Exception {
        var mvc = mvc();
        var demo = mvc.perform(post("/admin/auth/login").contentType("application/json")
                        .content("{\"username\":\"admin-demo\",\"password\":\"tourist-demo\"}"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.role").value("DEMO"))
                .andExpect(jsonPath("$.expiresIn").value(900)).andReturn();
        String token = JsonPath.read(demo.getResponse().getContentAsString(), "$.accessToken");
        var claims = SignedJWT.parse(token).getJWTClaimsSet();
        assertThat(claims.getAudience()).containsExactly("support-admin");
        assertThat(claims.getStringClaim("role")).isEqualTo("DEMO");
        mvc.perform(get("/member/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/admin/events"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("ADMIN_AUTH_REQUIRED"));
        mvc.perform(get("/admin/events").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].editable").value(false));
        mvc.perform(delete("/admin/events/example").header("Authorization", "Bearer " + token))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("DEMO_FORBIDDEN"))
                .andExpect(jsonPath("$.detail").isNotEmpty());
        mvc.perform(patch("/admin/events/example/tickets").header("Authorization", "Bearer " + token))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("DEMO_FORBIDDEN"));
        mvc.perform(post("/admin/some-future-write"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("ADMIN_AUTH_REQUIRED"));
        for (var allowed : new org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder[] {
                post("/admin/traffic/runs"), delete("/admin/traffic/runs/example"),
                put("/admin/support/conversations/1042/assignment")}) {
            mvc.perform(allowed.header("Authorization", "Bearer " + token))
                    .andExpect(result -> assertThat(result.getResponse().getStatus()).isNotIn(401, 403));
        }
        mvc.perform(post("/admin/auth/login").contentType("application/json")
                        .content("{\"username\":\"admin-owner\",\"password\":\"integration-owner\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.role").value("OWNER"));
        mvc.perform(post("/admin/auth/login").contentType("application/json")
                        .content("{\"username\":\"admin-owner\",\"password\":\"tourist-demo\"}"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
    }

    @Test
    void demoCanReadPaymentOperationsWithAnAdminToken() throws Exception {
        var mvc = mvc();
        mvc.perform(get("/admin/payments"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("ADMIN_AUTH_REQUIRED"));
        var trial = mvc.perform(post("/member/auth/trial")).andExpect(status().isCreated()).andReturn();
        String memberToken = JsonPath.read(trial.getResponse().getContentAsString(), "$.accessToken");
        mvc.perform(get("/admin/payments").header("Authorization", "Bearer " + memberToken))
                .andExpect(status().isUnauthorized());

        var login = mvc.perform(post("/admin/auth/login").contentType("application/json")
                        .content("{\"username\":\"admin-demo\",\"password\":\"tourist-demo\"}"))
                .andExpect(status().isOk()).andReturn();
        String adminToken = JsonPath.read(login.getResponse().getContentAsString(), "$.accessToken");
        mvc.perform(get("/admin/payments").header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.counts.pending").isNumber())
                .andExpect(jsonPath("$.counts.checking").isNumber())
                .andExpect(jsonPath("$.counts.confirmed").isNumber())
                .andExpect(jsonPath("$.counts.expired").isNumber())
                .andExpect(jsonPath("$.counts.cancelled").isNumber())
                .andExpect(jsonPath("$.unknown").isArray())
                .andExpect(jsonPath("$.reconciliations").isArray())
                .andExpect(jsonPath("$.compensations").isArray());
    }

    @Test
    void repeatedLoginAttemptsAreLimitedWithoutBlockingAnotherPeer() throws Exception {
        var mvc = mvc();
        String wrong = "{\"username\":\"admin-owner\",\"password\":\"wrong-password\"}";
        String demo = "{\"username\":\"admin-demo\",\"password\":\"tourist-demo\"}";
        for (int attempt = 0; attempt < 8; attempt++) {
            mvc.perform(post("/admin/auth/login").contentType("application/json").content(wrong)
                            .with(request -> { request.setRemoteAddr("198.51.100.19"); return request; }))
                    .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
        }
        mvc.perform(post("/admin/auth/login").contentType("application/json").content(wrong)
                        .header("X-Forwarded-For", "192.0.2.6")
                        .with(request -> { request.setRemoteAddr("198.51.100.19"); return request; }))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.code").value("LOGIN_RATE_LIMITED"));
        mvc.perform(post("/admin/auth/login").contentType("application/json").content(demo)
                        .with(request -> { request.setRemoteAddr("192.0.2.7"); return request; }))
                .andExpect(status().isOk());
    }

    private MockMvc mvc() {
        return MockMvcBuilders.webAppContextSetup(context)
                .addFilters(context.getBean("adminWriteGuard", jakarta.servlet.Filter.class)).build();
    }

    @Test
    void trustedProxySeparatesClientsAndIgnoresUntrustedHops() throws Exception {
        var mvc = mvc();
        for (int attempt = 0; attempt < 8; attempt++) {
            mvc.perform(loginVia("198.51.100.9", "203.0.113." + (20 + attempt) + ", 192.0.2.15, 198.51.100.10"))
                    .andExpect(status().isUnauthorized());
        }
        mvc.perform(loginVia("2001:db8:10::1", "203.0.113.40, 192.0.2.15"))
                .andExpect(status().isTooManyRequests()).andExpect(header().exists("Retry-After"));
        mvc.perform(loginVia("198.51.100.9", "192.0.2.16")).andExpect(status().isUnauthorized());
    }

    @Test
    void malformedForwardingUsesTheTrustedProxysOwnBucket() throws Exception {
        var mvc = mvc();
        for (int attempt = 0; attempt < 8; attempt++) {
            mvc.perform(loginVia("198.51.100.12", "192.0.2." + (30 + attempt) + ", unknown"))
                    .andExpect(status().isUnauthorized());
        }
        mvc.perform(loginVia("198.51.100.12", "203.0.113.9", "192.0.2.58"))
                .andExpect(status().isTooManyRequests());
        mvc.perform(loginVia("198.51.100.12", "192.0.2.58")).andExpect(status().isUnauthorized());
    }

    private static org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder loginVia(
            String peer, String... forwarded) {
        return post("/admin/auth/login").contentType("application/json")
                .content("{\"username\":\"admin-owner\",\"password\":\"wrong-password\"}")
                .header("X-Forwarded-For", (Object[]) forwarded)
                .with(request -> { request.setRemoteAddr(peer); return request; });
    }
}
