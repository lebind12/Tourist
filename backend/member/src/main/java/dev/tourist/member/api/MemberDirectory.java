package dev.tourist.member.api;

import java.util.Optional;
import java.util.UUID;

public interface MemberDirectory {

    Optional<MemberProfileView> find(UUID id);
}
