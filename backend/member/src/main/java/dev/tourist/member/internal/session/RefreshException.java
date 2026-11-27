package dev.tourist.member.internal.session;

public class RefreshException extends RuntimeException {

    public enum Code { INVALID_REFRESH, REFRESH_REUSED }

    private final Code code;

    RefreshException(Code code) {
        super("Refresh rejected");
        this.code = code;
    }

    public Code code() {
        return code;
    }
}
