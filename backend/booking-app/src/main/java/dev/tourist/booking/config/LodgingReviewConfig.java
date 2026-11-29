package dev.tourist.booking.config;

import dev.tourist.lodging.api.ReviewAuthors;
import dev.tourist.member.api.MemberDirectory;
import dev.tourist.member.api.MemberProfileView;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class LodgingReviewConfig {
    @Bean
    ReviewAuthors lodgingReviewAuthors(MemberDirectory directory) {
        return id -> directory.find(id).map(MemberProfileView::displayName);
    }
}
