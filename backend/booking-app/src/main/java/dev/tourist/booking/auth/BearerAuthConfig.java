package dev.tourist.booking.auth;

import java.time.Clock;
import java.util.List;

import dev.tourist.member.internal.token.SigningKeys;
import dev.tourist.shared.api.auth.AccessTokenClaims;
import dev.tourist.shared.api.auth.AccessTokenVerifier;
import dev.tourist.shared.api.auth.VerifierSettings;
import dev.tourist.shared.internal.auth.Es256AccessTokenVerifier;
import dev.tourist.shared.internal.auth.StaticJwksSource;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
class BearerAuthConfig {

    @Bean
    AccessTokenVerifier accessTokenVerifier(SigningKeys keys, Clock clock) {
        return new Es256AccessTokenVerifier(new VerifierSettings(AccessTokenClaims.MEMBER),
                new StaticJwksSource(keys.publicJwkSet()), clock);
    }

    @Bean
    WebMvcConfigurer bearerArguments(AccessTokenVerifier verifier) {
        return new WebMvcConfigurer() {
            @Override
            public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
                resolvers.add(new CurrentMemberResolver(verifier));
            }
        };
    }
}
