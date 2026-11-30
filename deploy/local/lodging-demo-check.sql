BEGIN;

DO $$
DECLARE
    today date := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Seoul')::date;
    demo_room bigint;
    sample_room bigint;
BEGIN
    IF current_database() <> 'tourist_lodging_demo' THEN
        RAISE EXCEPTION 'Use the isolated tourist_lodging_demo database';
    END IF;

    SELECT r.id INTO STRICT demo_room
    FROM lodging.room_type r JOIN lodging.lodging l ON l.id = r.lodging_id
    WHERE l.id = 900000001 AND l.source = 'tourist_demo'
      AND r.code = 'demo_double' AND r.base_rate = 12300 AND r.capacity = 2;

    IF (SELECT count(*) FROM lodging.room_inventory
        WHERE room_type_id = demo_room AND date >= today AND date < today + 60) <> 60 THEN
        RAISE EXCEPTION 'The seed must provision the next 60 nights';
    END IF;

    UPDATE lodging.room_inventory SET held = 1, sold = 3
    WHERE room_type_id = demo_room AND date = today + 1;
    WITH property AS (
        INSERT INTO lodging.lodging (source, source_id, name, type, lat, lng)
        VALUES ('tourapi', 'lodging-demo-check', '격리 검증 숙소', '호텔', 35.16, 129.16)
        RETURNING id
    )
    INSERT INTO lodging.room_type (lodging_id, code, name, capacity, base_rate)
    SELECT id, 'sample', '격리 검증 객실', 2, 100000 FROM property
    RETURNING id INTO sample_room;

    PERFORM lodging.roll_demo_inventory(today + 1);
    PERFORM lodging.roll_demo_inventory(today + 1);

    IF NOT EXISTS (SELECT 1 FROM lodging.room_inventory WHERE room_type_id = demo_room
                   AND date = today + 1 AND total = 4 AND held = 1 AND sold = 3) THEN
        RAISE EXCEPTION 'Rerunning the roll must preserve a full night';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM lodging.room_rate JOIN lodging.room_inventory USING (room_type_id, date)
                   WHERE room_type_id = demo_room AND date = today + 60 AND rate = 12300
                     AND total = 4 AND held = 0 AND sold = 0) THEN
        RAISE EXCEPTION 'Advancing the horizon must add a new bookable night';
    END IF;
    IF EXISTS (SELECT 1 FROM lodging.room_rate WHERE room_type_id = sample_room) THEN
        RAISE EXCEPTION 'The demo roll must leave all other lodging alone';
    END IF;
END;
$$;

ROLLBACK;
