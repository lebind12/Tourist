package dev.tourist.shared.api.auth;

import java.util.List;

public final class AccessTokenClaims {

    public static final String ISSUER = "tourist-member";
    public static final String MEMBER = "member";
    public static final String LODGING = "lodging";
    public static final String TRANSPORT = "transport";
    public static final String SUPPORT_ADMIN = "support-admin";
    public static final List<String> AUDIENCES = List.of(MEMBER, LODGING, TRANSPORT);

    private AccessTokenClaims() {
    }
}
