package dev.tourist.member.internal.account;

public class ValidationFailedException extends RuntimeException {

    ValidationFailedException(String message) {
        super(message);
    }
}
