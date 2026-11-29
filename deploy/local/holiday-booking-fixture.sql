BEGIN;

INSERT INTO transport.holiday_event
    (id, name, opens_at, travel_from, travel_to, capacity, max_per_second)
VALUES
    ('t08-paid-local', '명절 예매 결제 확인', now() - interval '1 minute',
     (now() AT TIME ZONE 'Asia/Seoul')::date + 1, (now() AT TIME ZONE 'Asia/Seoul')::date + 1, 2, 2)
ON CONFLICT (id) DO UPDATE SET opens_at=EXCLUDED.opens_at, travel_from=EXCLUDED.travel_from,
    travel_to=EXCLUDED.travel_to;

INSERT INTO transport.holiday_event_route
    (event_id, mode, source, from_source_id, to_source_id, from_name, to_name)
VALUES ('t08-paid-local', 'RAIL', 'holiday-local', 'origin', 'destination', '서울', '부산')
ON CONFLICT DO NOTHING;

INSERT INTO transport.station (kind, source, source_id, name, lat, lng)
VALUES ('rail', 'holiday-local', 'origin', '서울', 37.55, 126.97),
       ('rail', 'holiday-local', 'destination', '부산', 35.12, 129.04)
ON CONFLICT DO NOTHING;

INSERT INTO transport.timetable
    (kind, service_type, number, from_station_id, to_station_id, depart_time, arrive_time, base_fare, operating_days)
SELECT 'rail', 'KTX', 'T08', origin.id, destination.id, '10:00', '12:00', 10000, ARRAY[1,2,3,4,5,6,7]::smallint[]
FROM transport.station origin CROSS JOIN transport.station destination
WHERE origin.source='holiday-local' AND origin.source_id='origin'
  AND destination.source='holiday-local' AND destination.source_id='destination'
ON CONFLICT DO NOTHING;

INSERT INTO transport.seat_layout (code, layout)
VALUES ('T08_LOCAL', '{"cars":[{"number":1,"class":"standard","rows":[{"number":1,"aisle_after":"B","seats":[
    {"number":"1A","column":"A","window":true},
    {"number":"1B","column":"B","window":false},
    {"number":"1C","column":"C","window":false},
    {"number":"1D","column":"D","window":true}]}]}]}'::jsonb)
ON CONFLICT DO NOTHING;

INSERT INTO transport.car (layout_code, car_no, class)
VALUES ('T08_LOCAL', 1, 'standard')
ON CONFLICT DO NOTHING;

INSERT INTO transport.trip (timetable_id, service_date, layout_code)
SELECT t.id, e.travel_from, 'T08_LOCAL' FROM transport.timetable t
JOIN transport.station origin ON origin.id=t.from_station_id
JOIN transport.holiday_event e ON e.id='t08-paid-local'
WHERE origin.source='holiday-local' AND t.number='T08'
ON CONFLICT DO NOTHING;

INSERT INTO transport.seat_inventory(trip_id, car_no, seat_no, class)
SELECT p.id, 1, seats.number, 'standard' FROM transport.trip p
JOIN transport.holiday_event e ON e.id='t08-paid-local' AND p.service_date=e.travel_from
CROSS JOIN unnest(ARRAY['1A','1B','1C','1D']) seats(number)
WHERE p.layout_code='T08_LOCAL'
ON CONFLICT DO NOTHING;

COMMIT;
