package dev.tourist.member.internal.web;

import dev.tourist.member.internal.account.EmailTakenException;
import dev.tourist.member.internal.account.InvalidCredentialsException;
import dev.tourist.member.internal.account.ValidationFailedException;
import dev.tourist.member.internal.session.RefreshCookies;
import dev.tourist.member.internal.session.RefreshException;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice(assignableTypes = {AuthController.class, MeController.class})
public class MemberProblemHandler {

    private final RefreshCookies cookies;

    MemberProblemHandler(RefreshCookies cookies) {
        this.cookies = cookies;
    }

    @ExceptionHandler(ValidationFailedException.class)
    ResponseEntity<MemberProblem> validation() {
        return problem(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", new HttpHeaders());
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<MemberProblem> unreadable(HttpServletRequest request) {
        return request.getRequestURI().endsWith("/login") ? credentials() : validation();
    }

    @ExceptionHandler(EmailTakenException.class)
    ResponseEntity<MemberProblem> emailTaken() {
        return problem(HttpStatus.CONFLICT, "EMAIL_TAKEN", new HttpHeaders());
    }

    @ExceptionHandler(InvalidCredentialsException.class)
    ResponseEntity<MemberProblem> credentials() {
        return problem(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", new HttpHeaders());
    }

    @ExceptionHandler(RefreshException.class)
    ResponseEntity<MemberProblem> refresh(RefreshException error) {
        var headers = new HttpHeaders();
        headers.add(HttpHeaders.SET_COOKIE, cookies.clear());
        return problem(HttpStatus.UNAUTHORIZED, error.code().name(), headers);
    }

    @ExceptionHandler(InvalidAccessTokenException.class)
    ResponseEntity<MemberProblem> accessToken() {
        var headers = new HttpHeaders();
        headers.add(HttpHeaders.WWW_AUTHENTICATE, "Bearer error=\"invalid_token\"");
        return problem(HttpStatus.UNAUTHORIZED, "INVALID_TOKEN", headers);
    }

    private static ResponseEntity<MemberProblem> problem(HttpStatus status, String code, HttpHeaders headers) {
        return ResponseEntity.status(status).headers(headers).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(new MemberProblem("about:blank", status.getReasonPhrase(), status.value(), code));
    }

    record MemberProblem(String type, String title, int status, String code) {
    }
}
