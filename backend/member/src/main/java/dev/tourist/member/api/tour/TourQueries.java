package dev.tourist.member.api.tour;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonUnwrapped;

public interface TourQueries {
    Page search(String query, String area, String sigungu, String theme, int page, int size);

    Optional<Detail> detail(long id);

    Optional<Location> location(long id);

    record Location(double lng, double lat) {
    }

    Pins inBounds(Bounds bounds, int limit, PinSelection selection);

    Recommendations recommendations(RecommendationKind kind, int limit);

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Attraction(long id, String name, String contentType, double lat, double lng,
                      String areaCode, String sigunguCode, String address, String imageUrl) {
    }

    record Page(List<Attraction> items, int page, int size, long total) {
    }

    record Bounds(double minLat, double minLng, double maxLat, double maxLng) {
    }

    enum PinSelection {
        nearest, distributed, viewport
    }

    record Pins(List<Attraction> items) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Detail(@JsonUnwrapped Attraction attraction, String overview, List<String> themes,
                  List<NearbyAttraction> nearbyAttractions, List<Station> nearestStations,
                  List<ForecastDay> crowdForecast) {
    }

    record NearbyAttraction(long id, String name, String contentType, double lat, double lng, String description) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Station(String sourceId, String kind, String name, int distanceM) {
    }

    record ForecastDay(LocalDate date, double rate, String level) {
    }

    enum RecommendationKind {
        rising, quiet
    }

    record Recommendation(@JsonUnwrapped Attraction attraction, double averageRate) {
    }

    record Recommendations(RecommendationKind kind, List<Recommendation> items) {
    }
}
