package dev.tourist.shared.api.auth;

public class InvalidAccessTokenException extends RuntimeException {

    public enum Reason {
        MALFORMED, ALGORITHM, UNKNOWN_KEY, SIGNATURE, ISSUER, AUDIENCE, EXPIRED, NOT_YET_VALID
    }

    private final Reason reason;

    public InvalidAccessTokenException(Reason reason) {
        super("Invalid access token");
        this.reason = reason;
    }

    public Reason reason() {
        return reason;
    }
}
