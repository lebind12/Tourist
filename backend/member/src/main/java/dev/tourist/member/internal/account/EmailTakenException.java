package dev.tourist.member.internal.account;

public class EmailTakenException extends RuntimeException {

    EmailTakenException(Throwable cause) {
        super("Email already registered", cause);
    }
}
