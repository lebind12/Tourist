package dev.tourist.shared.api.auth;

import java.util.Optional;

public interface AdminAccess {

    enum Role { DEMO, OWNER }

    Optional<Role> roleForAuthorization(String authorization);
}
