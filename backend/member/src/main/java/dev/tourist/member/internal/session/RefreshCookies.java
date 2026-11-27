package dev.tourist.member.internal.session;

import dev.tourist.member.internal.session.SessionService.RefreshCredential;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

@Component
public class RefreshCookies {

    public static final String NAME = "tourist_rt";
    private static final String PATH = "/api/member/auth";
    private final boolean secure;

    public RefreshCookies(@Value("${tourist.auth.cookie-secure:true}") boolean secure) {
        this.secure = secure;
    }

    public String issue(RefreshCredential token) {
        return cookie(token.value(), token.maxAgeSeconds());
    }

    public String clear() {
        return cookie("", 0);
    }

    private String cookie(String value, long maxAge) {
        return ResponseCookie.from(NAME, value).path(PATH).maxAge(maxAge)
                .httpOnly(true).sameSite("Strict").secure(secure).build().toString();
    }
}
