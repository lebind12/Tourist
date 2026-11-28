package dev.tourist.booking.config;

import dev.tourist.lodging.api.AttractionLocations;
import dev.tourist.lodging.api.LodgingQueries.Point;
import dev.tourist.member.api.tour.TourQueries;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class LodgingLocationConfig {
    @Bean
    AttractionLocations attractionLocations(TourQueries tours) {
        return id -> tours.location(id).map(location -> new Point(location.lng(), location.lat()));
    }
}
