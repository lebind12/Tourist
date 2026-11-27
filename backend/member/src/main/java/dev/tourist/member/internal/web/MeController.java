package dev.tourist.member.internal.web;

import java.util.UUID;

import dev.tourist.member.api.MemberDirectory;
import dev.tourist.member.api.MemberProfileView;
import dev.tourist.shared.api.auth.CurrentMember;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class MeController {

    private final MemberDirectory directory;

    MeController(MemberDirectory directory) {
        this.directory = directory;
    }

    @GetMapping("/member/me")
    public ResponseEntity<MemberProfileView> me(@CurrentMember UUID memberId) {
        var profile = directory.find(memberId)
                .orElseThrow(() -> new InvalidAccessTokenException(InvalidAccessTokenException.Reason.MALFORMED));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(profile);
    }
}
