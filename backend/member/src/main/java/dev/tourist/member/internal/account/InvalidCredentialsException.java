package dev.tourist.member.internal.account;

public class InvalidCredentialsException extends RuntimeException {

    InvalidCredentialsException() {
        super("Invalid credentials");
    }
}
