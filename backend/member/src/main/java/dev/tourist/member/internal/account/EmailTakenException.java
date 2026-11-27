package dev.tourist.member.internal.account;

public class EmailTakenException extends RuntimeException {

    EmailTakenException() {
        super("Email already registered");
    }
}
