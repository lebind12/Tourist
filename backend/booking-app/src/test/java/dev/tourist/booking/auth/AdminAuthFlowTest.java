package dev.tourist.booking.auth;

import com.jayway.jsonpath.JsonPath;
import com.nimbusds.jwt.SignedJWT;
import dev.tourist.booking.BookingApplication;
import dev.tourist.booking.PostgresIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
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
        var mvc = MockMvcBuilders.webAppContextSetup(context)
                .addFilters(context.getBean("adminWriteGuard", jakarta.servlet.Filter.class)).build();
        var demo = mvc.perform(post("/admin/auth/login").contentType("application/json")
                        .content("{\"username\":\"admin-demo\",\"password\":\"tourist-demo\"}"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.role").value("DEMO")).andReturn();
        String token = JsonPath.read(demo.getResponse().getContentAsString(), "$.accessToken");
        var claims = SignedJWT.parse(token).getJWTClaimsSet();
        assertThat(claims.getAudience()).containsExactly("support-admin");
        assertThat(claims.getStringClaim("role")).isEqualTo("DEMO");
        mvc.perform(get("/member/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
        mvc.perform(delete("/admin/events/example").header("Authorization", "Bearer " + token))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("DEMO_FORBIDDEN"))
                .andExpect(jsonPath("$.detail").isNotEmpty());
        mvc.perform(post("/admin/auth/login").contentType("application/json")
                        .content("{\"username\":\"admin-owner\",\"password\":\"integration-owner\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.role").value("OWNER"));
        mvc.perform(post("/admin/auth/login").contentType("application/json")
                        .content("{\"username\":\"admin-owner\",\"password\":\"tourist-demo\"}"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
    }
}
