package dev.tourist.lodging.internal.catalog;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;

import dev.tourist.lodging.api.LodgingQueries;
import dev.tourist.lodging.internal.demo.DemoLodging;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.util.HtmlUtils;

@Service
@Transactional(readOnly = true)
class JdbcLodgingQueries implements LodgingQueries {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final int EARTH_RADIUS_METERS = 6_371_000;
    private static final int NEARBY_METERS = 5_000;
    private static final DateTimeFormatter HOURS_MINUTES = DateTimeFormatter.ofPattern("HH:mm");
    private static final String CANCELLATION = "체크인 7일 전까지 100%, 3~6일 전 70%, 1~2일 전 50%, 당일 0% 환불";
    private static final String PROPERTY_TYPE = """
            CASE l.type
                WHEN '호텔' THEN 'HOTEL'
                WHEN '모텔' THEN 'MOTEL'
                WHEN '펜션' THEN 'PENSION'
                WHEN '게스트하우스' THEN 'GUESTHOUSE'
                ELSE l.type
            END
            """;
    private static final String PUBLIC_TYPE = PROPERTY_TYPE + " IN ('HOTEL', 'MOTEL', 'PENSION', 'GUESTHOUSE')";
    private static final String DISTANCE = """
            round(%d * asin(sqrt(least(1.0,
                power(sin(radians(l.lat - :lat) / 2), 2)
                + cos(radians(:lat)) * cos(radians(l.lat))
                * power(sin(radians(l.lng - :lng) / 2), 2)))))::integer
            """.formatted(2 * EARTH_RADIUS_METERS);
    private static final String DATED_PRICE = """
            JOIN LATERAL (
                SELECT sum(r.rate) AS total_price, count(*) AS nights,
                    count(*) FILTER (WHERE i.held + i.sold < i.total) AS available_nights
                FROM lodging.room_rate r
                LEFT JOIN lodging.room_inventory i ON i.room_type_id = r.room_type_id AND i.date = r.date
                WHERE r.room_type_id = t.id AND r.date >= :checkIn AND r.date < :checkOut
            ) price ON price.nights = :nights
            """;
    private static final String AVAILABLE_ROOMS = """
            SELECT t.id, t.name, t.capacity, %s
            FROM lodging.room_type t %s
            WHERE t.lodging_id = l.id AND t.capacity >= :guests
            """;

    private final JdbcClient jdbc;
    private final Clock clock;

    JdbcLodgingQueries(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Override
    public Page search(Search search) {
        var stay = search.stay();
        var order = switch (search.sort()) {
            case DISTANCE -> "distance_m";
            case PRICE_ASC -> "nightly_price";
            case PRICE_DESC -> "nightly_price DESC";
        };
        var bounds = search.bounds() == null ? radiusBounds(search.origin(), search.maxDistanceMeters())
                : search.bounds();
        var sql = jdbc.sql("""
                WITH cards AS (
                    SELECT l.id, l.name, l.image_url, l.image_urls, l.lng, l.lat, %s AS property_type,
                           %s AS distance_m, offer.nightly_price, offer.total_price
                    FROM lodging.lodging l
                    JOIN LATERAL (%s ORDER BY nightly_price, id LIMIT 1) offer ON true
                    WHERE %s AND l.source <> 'tourist_demo'
                      AND l.lng BETWEEN :west AND :east AND l.lat BETWEEN :south AND :north
                ), matches AS (
                    SELECT * FROM cards WHERE distance_m <= :distance
                        AND nightly_price BETWEEN :minPrice AND :maxPrice
                        %s
                )
                SELECT page.*, totals.total FROM (SELECT count(*) AS total FROM matches) totals
                LEFT JOIN LATERAL (
                    SELECT * FROM matches ORDER BY %s, id OFFSET :offset LIMIT :limit
                ) page ON true
                ORDER BY %s, id
                """.formatted(PROPERTY_TYPE, DISTANCE, rooms(stay, true), PUBLIC_TYPE,
                search.type() == null ? "" : "AND property_type = :type", order, order))
                .params(stayParams(stay)).param("lng", search.origin().lng()).param("lat", search.origin().lat())
                .param("distance", search.maxDistanceMeters()).param("minPrice", search.minNightlyPrice())
                .param("maxPrice", search.maxNightlyPrice()).param("offset", (long) (search.page() - 1) * search.limit())
                .param("limit", search.limit()).param("west", BigDecimal.valueOf(bounds.west()))
                .param("south", BigDecimal.valueOf(bounds.south())).param("east", BigDecimal.valueOf(bounds.east()))
                .param("north", BigDecimal.valueOf(bounds.north()));
        if (search.type() != null) sql.param("type", search.type().name());
        return sql.query(rs -> {
            var items = new ArrayList<Card>();
            long total = 0;
            while (rs.next()) {
                total = rs.getLong("total");
                if (rs.getObject("id") != null) {
                    items.add(card(rs.getLong("id"), rs.getString("name"), rs.getString("property_type"), point(rs),
                            rs.getInt("distance_m"), rs.getLong("nightly_price"),
                            rs.getObject("total_price", Long.class), stay.nights(),
                            photos(rs).stream().findFirst().orElse(null)));
                }
            }
            return new Page(items, search.page(), search.limit(), total);
        });
    }

    private static Bounds radiusBounds(Point origin, int meters) {
        // The distance filter rounds to a whole meter, so the box must also include the final half meter.
        double angle = (meters + 0.5) / EARTH_RADIUS_METERS;
        double latitudeDelta = Math.toDegrees(angle);
        double latitude = Math.toRadians(origin.lat());
        boolean reachesPole = Math.abs(latitude) + angle >= Math.PI / 2;
        double longitudeDelta = reachesPole ? 180
                : Math.toDegrees(Math.asin(Math.min(1, Math.sin(angle) / Math.cos(latitude))));
        double west = origin.lng() - longitudeDelta;
        double east = origin.lng() + longitudeDelta;
        if (west < -180 || east > 180) {
            west = -180;
            east = 180;
        }
        return new Bounds(west, origin.lat() - latitudeDelta, east, origin.lat() + latitudeDelta);
    }

    @Override
    public Optional<Detail> detail(long lodgingId, Stay stay, Optional<Point> origin) {
        var statement = jdbc.sql("""
                SELECT l.*, %s AS property_type, %s AS distance_m
                FROM lodging.lodging l WHERE id = :id AND %s
                """.formatted(PROPERTY_TYPE, origin.isPresent() ? DISTANCE : "NULL::integer", PUBLIC_TYPE))
                .param("id", lodgingId);
        origin.ifPresent(point -> statement.param("lat", point.lat()).param("lng", point.lng()));
        return statement.query((rs, row) -> new Property(rs.getLong("id"), rs.getString("name"),
                rs.getString("property_type"), point(rs), rs.getObject("distance_m", Integer.class),
                photos(rs), plainText(rs.getString("overview")), strings(rs, "facilities"),
                new CheckIn(time(rs, "checkin_time"), time(rs, "checkout_time"), "",
                        plainText(rs.getString("parking"))))).optional().map(property -> detail(property, stay));
    }

    private Detail detail(Property property, Stay stay) {
        var rooms = jdbc.sql("""
                SELECT offer.* FROM lodging.lodging l
                CROSS JOIN LATERAL (%s) offer
                WHERE l.id = :id ORDER BY offer.nightly_price, offer.id
                """.formatted(rooms(stay, true)))
                .params(stayParams(stay)).param("id", property.id()).query(JdbcLodgingQueries::room).list();
        var best = rooms.stream().findFirst().orElse(null);
        var card = card(property.id(), property.name(), property.type(), property.point(), property.distanceMeters(),
                best == null ? 0 : best.nightlyPrice(), best == null ? null : best.totalPrice(), stay.nights(),
                property.photos().stream().findFirst().orElse(null));
        return new Detail(card, property.photos(), property.description(), rooms, property.facilities(),
                property.checkIn(), CANCELLATION);
    }

    @Override
    public Optional<Room> quote(long lodgingId, long roomId, Stay stay) {
        return jdbc.sql("""
                SELECT offer.* FROM lodging.lodging l
                CROSS JOIN LATERAL (%s AND t.id = :room) offer
                WHERE l.id = :lodging
                """.formatted(rooms(stay, false))).params(stayParams(stay))
                .param("lodging", lodgingId).param("room", roomId).query(JdbcLodgingQueries::room).optional();
    }

    @Override
    public Alternatives alternatives(long lodgingId, long roomId, Stay stay) {
        var original = jdbc.sql("""
                SELECT l.id, l.lng, l.lat, t.base_rate
                FROM lodging.lodging l JOIN lodging.room_type t ON t.lodging_id = l.id
                WHERE l.id = :lodging AND t.id = :room AND %s
                """.formatted(PUBLIC_TYPE)).param("lodging", lodgingId).param("room", roomId)
                .query((rs, row) -> new Original(rs.getLong("id"), point(rs), rs.getInt("base_rate"))).optional();
        if (original.isEmpty()) return new Alternatives(List.of());

        var property = original.get();
        long referencePrice = quote(property.id(), roomId, stay).map(Room::totalPrice)
                .orElse((long) property.baseRate() * stay.nights());
        var items = new ArrayList<Alternative>();
        findAlternative(stay, property, roomId, referencePrice, Step.SAME_PROPERTY).ifPresent(items::add);
        if (lodgingId != DemoLodging.ID) {
            findAlternative(stay, property, roomId, referencePrice, Step.NEARBY_PROPERTY).ifPresent(items::add);
        }

        LocalDate today = LocalDate.now(clock.withZone(SEOUL));
        for (int days : new int[]{1, -1}) {
            var shifted = stay.shift(days);
            if (shifted.checkIn().isBefore(today) || shifted.checkOut().getYear() > 9999) continue;
            var alternative = findAlternative(shifted, property, roomId, referencePrice, Step.OTHER_DATE);
            if (alternative.isPresent()) {
                items.add(alternative.get());
                break;
            }
        }
        return new Alternatives(items);
    }

    private Optional<Alternative> findAlternative(Stay stay, Original original, long roomId, long referencePrice, Step step) {
        String propertyFilter = switch (step) {
            case SAME_PROPERTY, OTHER_DATE -> "l.id = :lodging";
            case NEARBY_PROPERTY -> "l.id <> :lodging AND l.source <> 'tourist_demo'";
        };
        String roomFilter = switch (step) {
            case SAME_PROPERTY -> "AND t.id <> :room";
            case NEARBY_PROPERTY -> "";
            case OTHER_DATE -> "AND t.id = :room";
        };
        var statement = jdbc.sql("""
                SELECT * FROM (
                    SELECT l.id, l.name, l.lng, l.lat, offer.id AS room_id, offer.name AS room_name,
                           offer.total_price, %s AS distance_m
                    FROM lodging.lodging l CROSS JOIN LATERAL (%s %s) offer
                    WHERE %s AND %s
                ) options
                WHERE distance_m <= :radius %s
                ORDER BY distance_m > 1000, abs(total_price - :referencePrice), distance_m, id, room_id LIMIT 1
                """.formatted(DISTANCE, rooms(stay, true), roomFilter, propertyFilter, PUBLIC_TYPE,
                step == Step.NEARBY_PROPERTY ? "AND total_price * 10 BETWEEN :referencePrice * 7 AND :referencePrice * 13"
                        : ""))
                .params(stayParams(stay)).param("lodging", original.id())
                .param("lng", original.point().lng()).param("lat", original.point().lat())
                .param("radius", NEARBY_METERS).param("referencePrice", referencePrice);
        if (step != Step.NEARBY_PROPERTY) statement.param("room", roomId);
        return statement.query((rs, row) -> new Alternative(step,
                new Selection(rs.getString("id"), rs.getString("room_id"), stay.checkIn(), stay.checkOut(), stay.guests()),
                rs.getString("name"), rs.getString("room_name"), rs.getLong("total_price"), point(rs).coordinates()))
                .optional();
    }

    private static Map<String, ?> stayParams(Stay stay) {
        return stay.nights() == null ? Map.of("guests", stay.guests())
                : Map.of("guests", stay.guests(), "checkIn", stay.checkIn(), "checkOut", stay.checkOut(),
                "nights", stay.nights());
    }

    private static String rooms(Stay stay, boolean availableOnly) {
        if (stay.nights() == null) return AVAILABLE_ROOMS.formatted("t.base_rate AS nightly_price, NULL::bigint AS total_price", "");
        String price = "round(price.total_price::numeric / :nights)::bigint AS nightly_price, price.total_price";
        return AVAILABLE_ROOMS.formatted(price, DATED_PRICE)
                + (availableOnly ? " AND price.available_nights = :nights" : "");
    }

    private static Card card(long id, String name, String type, Point point, Integer distance, long nightlyPrice,
                             Long totalPrice, Integer nights, Photo photo) {
        return new Card(Long.toString(id), name, PropertyType.valueOf(type), point.coordinates(), distance,
                nightlyPrice, totalPrice, nights, photo);
    }

    private static Point point(ResultSet rs) throws SQLException {
        return new Point(rs.getDouble("lng"), rs.getDouble("lat"));
    }

    private static Room room(ResultSet rs, int row) throws SQLException {
        return new Room(rs.getString("id"), rs.getString("name"), rs.getInt("capacity"),
                rs.getLong("nightly_price"), rs.getObject("total_price", Long.class));
    }

    private static List<Photo> photos(ResultSet rs) throws SQLException {
        String name = rs.getString("name");
        return Stream.concat(Stream.ofNullable(rs.getString("image_url")), strings(rs, "image_urls").stream())
                .filter(url -> !url.isBlank()).distinct().map(url -> new Photo(url, name)).toList();
    }

    private static List<String> strings(ResultSet rs, String column) throws SQLException {
        var values = rs.getArray(column);
        return values == null ? List.of() : Arrays.stream((String[]) values.getArray())
                .filter(java.util.Objects::nonNull).toList();
    }

    private static String plainText(String text) {
        return text == null ? "" : HtmlUtils.htmlUnescape(text).replaceAll("(?s)<!--.*?-->|</?[A-Za-z][^>]*>", " ")
                .replaceAll("(?U)\\s+", " ").strip();
    }

    private static String time(ResultSet rs, String column) throws SQLException {
        var time = rs.getObject(column, LocalTime.class);
        return time == null ? "" : time.format(HOURS_MINUTES);
    }

    private record Property(long id, String name, String type, Point point, Integer distanceMeters, List<Photo> photos,
                            String description, List<String> facilities, CheckIn checkIn) {
    }

    private record Original(long id, Point point, int baseRate) {
    }
}
