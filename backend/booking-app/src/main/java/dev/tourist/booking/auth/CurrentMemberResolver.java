package dev.tourist.booking.auth;

import java.util.UUID;

import dev.tourist.shared.api.auth.AccessTokenVerifier;
import dev.tourist.shared.api.auth.CurrentMember;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

final class CurrentMemberResolver implements HandlerMethodArgumentResolver {

    private static final String SCHEME = "Bearer ";
    private final AccessTokenVerifier verifier;

    CurrentMemberResolver(AccessTokenVerifier verifier) {
        this.verifier = verifier;
    }

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return parameter.getParameterType() == UUID.class && parameter.hasParameterAnnotation(CurrentMember.class);
    }

    @Override
    public UUID resolveArgument(MethodParameter parameter, ModelAndViewContainer model,
            NativeWebRequest request, WebDataBinderFactory binder) {
        String[] headers = request.getHeaderValues(HttpHeaders.AUTHORIZATION);
        if (headers == null || headers.length != 1
                || !headers[0].regionMatches(true, 0, SCHEME, 0, SCHEME.length())) {
            throw new InvalidAccessTokenException(InvalidAccessTokenException.Reason.MALFORMED);
        }
        return verifier.verify(headers[0].substring(SCHEME.length())).subject();
    }
}
