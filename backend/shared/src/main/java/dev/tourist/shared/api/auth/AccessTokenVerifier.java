package dev.tourist.shared.api.auth;

public interface AccessTokenVerifier {

    VerifiedAccess verify(String token);
}
