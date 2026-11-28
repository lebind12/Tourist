CREATE INDEX timetable_route_departure_idx
    ON transport.timetable (kind, from_station_id, to_station_id, depart_time);
