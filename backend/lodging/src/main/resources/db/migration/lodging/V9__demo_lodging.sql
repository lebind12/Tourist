INSERT INTO lodging.lodging
    (id, source, source_id, name, type, address, lat, lng, area_code, sigungu_code,
     checkin_time, checkout_time, overview, parking)
VALUES
    (900000001, 'tourist_demo', 'haeundae-booking', '해운대 예약 데모 숙소', '호텔',
     '부산 해운대구 (데모 위치)', 35.159200, 129.161300, '6', '16',
     '15:00', '11:00',
     '예약과 테스트 결제를 체험하는 가상 숙소예요. 표시된 요금은 예시이며 실제 숙박이 제공되지 않아요.',
     '가상 숙소이며 실제 주차장은 제공하지 않아요.');

INSERT INTO lodging.room_type (lodging_id, code, name, capacity, base_rate)
VALUES (900000001, 'demo_double', '데모 스탠더드 더블', 2, 12300);

CREATE FUNCTION lodging.roll_demo_inventory(
    start_day date DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Seoul')::date
) RETURNS void
LANGUAGE sql
SET search_path = pg_catalog
AS $$
    INSERT INTO lodging.room_rate (room_type_id, date, rate)
    SELECT r.id, start_day + days.offset_days, r.base_rate
    FROM lodging.room_type r JOIN lodging.lodging l ON l.id = r.lodging_id
    CROSS JOIN generate_series(0, 59) AS days(offset_days)
    WHERE l.id = 900000001 AND l.source = 'tourist_demo' AND l.source_id = 'haeundae-booking'
      AND r.code = 'demo_double'
    ON CONFLICT (room_type_id, date) DO NOTHING;

    INSERT INTO lodging.room_inventory (room_type_id, date, total)
    SELECT r.id, rate.date, 4
    FROM lodging.room_type r JOIN lodging.lodging l ON l.id = r.lodging_id
    JOIN lodging.room_rate rate ON rate.room_type_id = r.id
    WHERE l.id = 900000001 AND l.source = 'tourist_demo' AND l.source_id = 'haeundae-booking'
      AND r.code = 'demo_double' AND rate.date >= start_day AND rate.date < start_day + 60
    ON CONFLICT (room_type_id, date) DO NOTHING;
$$;

REVOKE ALL ON FUNCTION lodging.roll_demo_inventory(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lodging.roll_demo_inventory(date) TO lodging_app;

SELECT lodging.roll_demo_inventory();
