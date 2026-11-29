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

@SpringBootTest(classes = BookingApplication.class, properties = "tourist.admin.owner-password=integration-owner")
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
    void repeatedLoginAttemptsAreLimitedWithoutBlockingAnotherPeer() throws Exception {
        var mvc = mvc();
        String wrong = "{\"username\":\"admin-owner\",\"password\":\"wrong-password\"}";
        String demo = "{\"username\":\"admin-demo\",\"password\":\"tourist-demo\"}";
        for (int attempt = 0; attempt < 8; attempt++) {
            mvc.perform(post("/admin/auth/login").contentType("application/json").content(wrong)
                            .with(request -> { request.setRemoteAddr("192.0.2.5"); return request; }))
                    .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
        }
        mvc.perform(post("/admin/auth/login").contentType("application/json").content(wrong)
                        .header("X-Forwarded-For", "192.0.2.6")
                        .with(request -> { request.setRemoteAddr("192.0.2.5"); return request; }))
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
}
