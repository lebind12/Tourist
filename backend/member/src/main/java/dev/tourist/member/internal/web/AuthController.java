package dev.tourist.member.internal.web;

import java.util.Map;
import java.util.UUID;

import dev.tourist.member.api.MemberDirectory;
import dev.tourist.member.api.MemberProfileView;
import dev.tourist.member.internal.account.AccountService;
import dev.tourist.member.internal.account.InvalidCredentialsException;
import dev.tourist.member.internal.account.ValidationFailedException;
import dev.tourist.member.internal.session.RefreshCookies;
import dev.tourist.member.internal.session.SessionService;
import dev.tourist.member.internal.session.SessionService.IssuedSession;
import dev.tourist.member.internal.token.AccessTokenIssuer.IssuedAccessToken;
import org.springframework.http.HttpHeaders;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/member/auth")
public class AuthController {

    private final AccountService accounts;
    private final MemberDirectory directory;
    private final SessionService sessions;
    private final RefreshCookies cookies;

    AuthController(AccountService accounts, MemberDirectory directory, SessionService sessions, RefreshCookies cookies) {
        this.accounts = accounts;
        this.directory = directory;
        this.sessions = sessions;
        this.cookies = cookies;
    }

    @PostMapping("/signup")
    @Transactional
    public ResponseEntity<AuthSession> signup(@RequestBody(required = false) Map<String, Object> body) {
        if (body == null || body.size() != 3 || !(body.get("email") instanceof String email)
                || !(body.get("password") instanceof String password)
                || !(body.get("displayName") instanceof String name)) {
            throw new ValidationFailedException("Invalid signup fields");
        }
        return issued(sessions.open(accounts.signUp(email, password, name).id()), HttpStatus.CREATED);
    }

    @PostMapping("/trial")
    @Transactional
    public ResponseEntity<AuthSession> trial() {
        return issued(sessions.open(accounts.startTrial().id()), HttpStatus.CREATED);
    }

    @PostMapping("/login")
    public ResponseEntity<AuthSession> login(@RequestBody(required = false) Map<String, Object> body) {
        if (body == null || body.size() != 2 || !(body.get("email") instanceof String email)
                || !(body.get("password") instanceof String password)) {
            throw new InvalidCredentialsException();
        }
        return issued(sessions.open(accounts.authenticate(email, password).id()), HttpStatus.OK);
    }

    @PostMapping("/refresh")
    public ResponseEntity<AuthSession> refresh(@CookieValue(name = RefreshCookies.NAME, required = false) String token) {
        var result = sessions.refresh(token);
        var response = ResponseEntity.ok().cacheControl(CacheControl.noStore());
        result.rotated().ifPresent(rotated -> response.header(HttpHeaders.SET_COOKIE, cookies.issue(rotated)));
        return response.body(session(result.accountId(), result.access()));
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(@CookieValue(name = RefreshCookies.NAME, required = false) String token) {
        sessions.logOut(token);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.SET_COOKIE, cookies.clear()).build();
    }

    private ResponseEntity<AuthSession> issued(IssuedSession issued, HttpStatus status) {
        return ResponseEntity.status(status)
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.SET_COOKIE, cookies.issue(issued.refresh()))
                .body(session(issued.accountId(), issued.access()));
    }

    private AuthSession session(UUID id, IssuedAccessToken access) {
        return new AuthSession(access.token(), "Bearer", access.expiresIn(), directory.find(id).orElseThrow());
    }

    record AuthSession(String accessToken, String tokenType, long expiresIn, MemberProfileView member) {
    }
}
