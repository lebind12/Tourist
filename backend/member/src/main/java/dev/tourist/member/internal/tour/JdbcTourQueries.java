package dev.tourist.member.internal.tour;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

import dev.tourist.member.api.tour.TourQueries;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.util.HtmlUtils;

@Service
@Transactional(readOnly = true)
class JdbcTourQueries implements TourQueries {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final int FORECAST_DAYS = 30;
    private static final String COLUMNS =
            "a.id, a.name, a.content_type, a.lat, a.lng, a.area_code, a.sigungu_code, a.address, a.image_url";
    private static final String DISTANCE_METERS = """
            12742000 * asin(sqrt(least(1.0,
                power(sin(radians(a.lat - :lat) / 2), 2)
                + cos(radians(:lat)) * cos(radians(a.lat))
                * power(sin(radians(a.lng - :lng) / 2), 2))))
            """.strip();
    private final JdbcClient jdbc;
    private final Clock clock;

    JdbcTourQueries(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Override
    public Page search(String query, String area, String sigungu, String theme, int page, int size) {
        var where = new StringBuilder(" FROM member.attraction a WHERE true");
        var parameters = new LinkedHashMap<String, Object>();
        filter(where, parameters, "query", query, "position(lower(:query) in lower(a.name)) > 0");
        filter(where, parameters, "area", area, "a.area_code = :area");
        filter(where, parameters, "sigungu", sigungu, "a.sigungu_code = :sigungu");
        filter(where, parameters, "theme", theme, """
                EXISTS (SELECT 1 FROM member.attraction_theme t WHERE t.attraction_id = a.id AND t.theme = :theme)
                """);
        long total = jdbc.sql("SELECT count(*)" + where).params(parameters).query(Long.class).single();
        var items = jdbc.sql("SELECT " + COLUMNS + where + " ORDER BY a.id OFFSET :offset LIMIT :size")
                .params(parameters).param("offset", (long) page * size).param("size", size)
                .query(JdbcTourQueries::attraction).list();
        return new Page(items, page, size, total);
    }

    private static void filter(StringBuilder where, Map<String, Object> parameters, String key, String value,
                               String condition) {
        if (value != null && !value.isBlank()) {
            where.append(" AND ").append(condition);
            parameters.put(key, value.strip());
        }
    }

    @Override
    public Optional<Detail> detail(long id) {
        return jdbc.sql("SELECT " + COLUMNS + ", a.overview FROM member.attraction a WHERE a.id = :id")
                .param("id", id).query((rs, row) -> new DetailBase(attraction(rs, row), rs.getString("overview")))
                .optional().map(this::detail);
    }

    @Override
    public Optional<Location> location(long id) {
        return jdbc.sql("SELECT lng, lat FROM member.attraction WHERE id = :id")
                .param("id", id)
                .query((rs, row) -> new Location(rs.getDouble("lng"), rs.getDouble("lat"))).optional();
    }

    private Detail detail(DetailBase base) {
        var attraction = base.attraction();
        long id = attraction.id();
        var themes = jdbc.sql("SELECT theme FROM member.attraction_theme WHERE attraction_id = :id ORDER BY theme")
                .param("id", id).query(String.class).list();
        var stations = jdbc.sql("""
                SELECT station_source_id, kind, station_name, distance_m
                FROM member.attraction_station WHERE attraction_id = :id
                ORDER BY distance_m, kind, station_source_id
                """).param("id", id).query((rs, row) -> new Station(rs.getString("station_source_id"),
                rs.getString("kind"), rs.getString("station_name"), rs.getInt("distance_m"))).list();
        var today = LocalDate.now(clock.withZone(SEOUL));
        var forecast = jdbc.sql("""
                SELECT date, rate FROM member.crowd_forecast
                WHERE attraction_id = :id AND date >= :today AND date < :end
                ORDER BY date
                """).param("id", id).param("today", today).param("end", today.plusDays(FORECAST_DAYS))
                .query((rs, row) -> {
                    double rate = rs.getDouble("rate");
                    return new ForecastDay(rs.getObject("date", LocalDate.class), rate, level(rate));
                }).list();
        var nearby = jdbc.sql("""
                SELECT id, name, content_type, lat, lng, overview, address
                FROM (
                    SELECT a.*, %s AS distance_m
                    FROM member.attraction a
                    WHERE id <> :id AND lat BETWEEN :lat - 0.02 AND :lat + 0.02
                        AND lng BETWEEN :lng - 0.03 AND :lng + 0.03
                ) closest
                WHERE distance_m <= 2000 ORDER BY distance_m, id LIMIT 8
                """.formatted(DISTANCE_METERS)).param("id", id).param("lat", attraction.lat()).param("lng", attraction.lng())
                .query((rs, row) -> new NearbyAttraction(rs.getLong("id"), rs.getString("name"),
                        rs.getString("content_type"), rs.getDouble("lat"), rs.getDouble("lng"),
                        summary(rs.getString("overview"), rs.getString("address"), rs.getString("name"))))
                .list();
        return new Detail(attraction, plainOverview(base.overview()), themes, nearby, stations,
                forecast.isEmpty() ? null : forecast);
    }

    @Override
    public Pins inBounds(Bounds bounds, int limit, PinSelection selection) {
        String withinBounds = "a.lat BETWEEN :minLat AND :maxLat AND a.lng BETWEEN :minLng AND :maxLng";
        if (selection == PinSelection.viewport) {
            return new Pins(jdbc.sql("""
                    WITH candidates AS (
                        SELECT a.id,
                               coalesce((a.lng - :minLng) / nullif(:lngSpan, 0), 0) * 16 AS x,
                               coalesce((a.lat - :minLat) / nullif(:latSpan, 0), 0) * 16 AS y,
                               row_number() OVER (PARTITION BY a.lat, a.lng ORDER BY a.id) AS coordinate_rank
                        FROM member.attraction a WHERE %s
                    ), cells AS (
                        SELECT *, least(15, floor(x)) AS col, least(15, floor(y)) AS row
                        FROM candidates
                    ), ranked AS (
                        SELECT id, row, col, row_number() OVER (
                            PARTITION BY row, col ORDER BY coordinate_rank,
                                power(x - col - 0.5, 2) + power(y - row - 0.5, 2), id
                        ) AS cell_rank
                        FROM cells
                    )
                    SELECT %s FROM ranked r JOIN member.attraction a ON a.id = r.id
                    ORDER BY r.cell_rank, r.row, r.col
                    LIMIT :limit
                    """.formatted(withinBounds, COLUMNS))
                    .param("minLat", bounds.minLat()).param("maxLat", bounds.maxLat())
                    .param("minLng", bounds.minLng()).param("maxLng", bounds.maxLng())
                    .param("latSpan", bounds.maxLat() - bounds.minLat()).param("lngSpan", bounds.maxLng() - bounds.minLng())
                    .param("limit", limit).query(JdbcTourQueries::attraction).list());
        }
        if (selection == PinSelection.distributed) {
            return new Pins(jdbc.sql("""
                    WITH candidates AS (
                        SELECT a.id, a.lat, a.lng,
                               floor(a.lat * 8) AS tile_lat, floor(a.lng * 8) AS tile_lng,
                               row_number() OVER (PARTITION BY a.lat, a.lng ORDER BY a.id) AS coordinate_rank
                        FROM member.attraction a WHERE %s
                    ), tiles AS (
                        SELECT *, floor(tile_lat / 4)::integer AS cell_lat, floor(tile_lng / 4)::integer AS cell_lng,
                               count(*) FILTER (WHERE coordinate_rank = 1) OVER tile AS tile_locations,
                               power(lat - (tile_lat + 0.5) / 8, 2) +
                               power((lng - (tile_lng + 0.5) / 8) * cos(radians((tile_lat + 0.5) / 8)), 2) AS tile_distance
                        FROM candidates WINDOW tile AS (PARTITION BY tile_lat, tile_lng)
                    ), tile_pins AS (
                        SELECT *, row_number() OVER (
                            PARTITION BY tile_lat, tile_lng ORDER BY coordinate_rank, tile_distance, id
                        ) AS tile_rank
                        FROM tiles
                    ), ranked AS (
                        SELECT id, cell_lat, cell_lng, row_number() OVER (
                            PARTITION BY cell_lat, cell_lng
                            ORDER BY coordinate_rank, tile_rank, tile_locations DESC, tile_distance, id
                        ) AS cell_rank
                        FROM tile_pins
                    )
                    SELECT %s FROM ranked r JOIN member.attraction a ON a.id = r.id
                    ORDER BY r.cell_rank, mod((r.cell_lat + 180) * 257 + (r.cell_lng + 360) * 499, 521), r.cell_lat, r.cell_lng
                    LIMIT :limit
                    """.formatted(withinBounds, COLUMNS))
                    .param("minLat", bounds.minLat()).param("maxLat", bounds.maxLat())
                    .param("minLng", bounds.minLng()).param("maxLng", bounds.maxLng()).param("limit", limit)
                    .query(JdbcTourQueries::attraction).list());
        }

        return new Pins(jdbc.sql("SELECT " + COLUMNS + " " + """
                FROM member.attraction a WHERE %s
                ORDER BY %s, a.id LIMIT :limit
                """.formatted(withinBounds, DISTANCE_METERS))
                .param("minLat", bounds.minLat()).param("maxLat", bounds.maxLat())
                .param("minLng", bounds.minLng()).param("maxLng", bounds.maxLng()).param("limit", limit)
                .param("lat", (bounds.minLat() + bounds.maxLat()) / 2)
                .param("lng", (bounds.minLng() + bounds.maxLng()) / 2)
                .query(JdbcTourQueries::attraction).list());
    }

    @Override
    public Recommendations recommendations(RecommendationKind kind, int limit) {
        boolean rising = kind == RecommendationKind.rising;
        var today = LocalDate.now(clock.withZone(SEOUL));
        String rank = rising ? " DESC " : " ASC ";
        var items = jdbc.sql("SELECT " + COLUMNS + """
                , score.average_rate FROM member.attraction a JOIN (
                    SELECT attraction_id, avg(rate) AS average_rate
                    FROM member.crowd_forecast
                    WHERE date >= :today AND date < :end
                    GROUP BY attraction_id
                ) score ON score.attraction_id = a.id
                ORDER BY average_rate
                """ + rank + ", a.id LIMIT :limit")
                .param("today", today).param("end", today.plusDays(rising ? 7 : FORECAST_DAYS)).param("limit", limit)
                .query((rs, row) -> new Recommendation(attraction(rs, row), rs.getDouble("average_rate"))).list();
        return new Recommendations(kind, items);
    }

    private static Attraction attraction(ResultSet rs, int row) throws SQLException {
        return new Attraction(rs.getLong("id"), rs.getString("name"), rs.getString("content_type"),
                rs.getDouble("lat"), rs.getDouble("lng"), rs.getString("area_code"), rs.getString("sigungu_code"),
                rs.getString("address"), rs.getString("image_url"));
    }

    private static String level(double rate) {
        if (rate < 33) return "낮음";
        if (rate < 67) return "보통";
        return "높음";
    }

    private static String summary(String overview, String address, String name) {
        String text = plainOverview(overview);
        if (text == null) text = address == null || address.isBlank() ? name : address;
        String sentence = text.split("(?<=[.!?。])\\s+", 2)[0];
        return sentence.substring(0, sentence.offsetByCodePoints(0,
                Math.min(140, sentence.codePointCount(0, sentence.length()))));
    }

    private static String plainOverview(String overview) {
        if (overview == null) return null;
        String plain = HtmlUtils.htmlUnescape(overview).replaceAll("(?s)<!--.*?-->|</?[A-Za-z][^>]*>", " ")
                .replaceAll("(?U)\\s+", " ").strip();
        return plain.isEmpty() ? null : plain;
    }

    private record DetailBase(Attraction attraction, String overview) {
    }
}
