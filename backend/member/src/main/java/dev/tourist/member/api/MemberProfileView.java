package dev.tourist.member.api;

import java.util.UUID;

public record MemberProfileView(UUID id, String displayName, String kind, String email) {
}
