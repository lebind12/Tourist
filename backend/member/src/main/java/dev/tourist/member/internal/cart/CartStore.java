package dev.tourist.member.internal.cart;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class CartStore {
    private final JdbcClient jdbc;

    CartStore(JdbcClient jdbc) { this.jdbc = jdbc; }

    enum Kind { LODGING, TRANSPORT }

    record Draft(Kind kind, long target, String choice, LocalDate from, LocalDate to, int quantity) { }

    record Item(UUID id, Draft draft, long addedPrice, String activeReservation, String transportKey) { }

    List<Item> list(UUID account) {
        return jdbc.sql("SELECT * FROM member.cart_item WHERE account_id=:account")
                .param("account", account).query(CartStore::read).list();
    }

    Optional<Item> lock(UUID account, UUID id) {
        return jdbc.sql("SELECT * FROM member.cart_item WHERE account_id=:account AND id=:id FOR UPDATE")
                .param("account", account).param("id", id).query(CartStore::read).optional();
    }

    boolean insert(UUID account, UUID id, Draft draft, long price, Instant now, String transportKey) {
        return fields("""
                INSERT INTO member.cart_item(id,account_id,kind,target_id,choice,from_date,to_date,quantity,added_price,
                    created_at,transport_key)
                VALUES(:id,:account,:kind,:target,:choice,:arrival,:departure,:quantity,:price,:now,:transportKey)
                ON CONFLICT DO NOTHING
                """, account, id, draft, price).param("now", now.atOffset(ZoneOffset.UTC))
                .param("transportKey", transportKey).update() == 1;
    }

    void replace(UUID account, UUID id, Draft draft, long price, String transportKey) {
        fields("""
                UPDATE member.cart_item SET kind=:kind,target_id=:target,choice=:choice,from_date=:arrival,to_date=:departure,
                    quantity=:quantity,added_price=:price,active_reservation_id=NULL,transport_key=:transportKey
                WHERE account_id=:account AND id=:id
                """, account, id, draft, price).param("transportKey", transportKey).update();
    }

    private JdbcClient.StatementSpec fields(String sql, UUID account, UUID id, Draft draft, long price) {
        return jdbc.sql(sql).param("id", id).param("account", account).param("kind", draft.kind().name())
                .param("target", draft.target()).param("choice", draft.choice()).param("arrival", draft.from())
                .param("departure", draft.to()).param("quantity", draft.quantity()).param("price", price);
    }

    boolean remove(UUID account, UUID id) {
        return jdbc.sql("DELETE FROM member.cart_item WHERE account_id=:account AND id=:id")
                .param("account", account).param("id", id).update() == 1;
    }

    void link(UUID account, UUID id, String reservation) {
        jdbc.sql("UPDATE member.cart_item SET active_reservation_id=:reservation WHERE account_id=:account AND id=:id")
                .param("account", account).param("id", id).param("reservation", reservation).update();
    }

    void unlink(String reservation) {
        jdbc.sql("UPDATE member.cart_item SET active_reservation_id=NULL WHERE active_reservation_id=:reservation")
                .param("reservation", reservation).update();
    }

    void finish(String reservation) {
        jdbc.sql("DELETE FROM member.cart_item WHERE active_reservation_id=:reservation")
                .param("reservation", reservation).update();
    }

    private static Item read(ResultSet rs, int row) throws SQLException {
        var draft = new Draft(Kind.valueOf(rs.getString("kind")), rs.getLong("target_id"), rs.getString("choice"),
                rs.getObject("from_date", LocalDate.class), rs.getObject("to_date", LocalDate.class), rs.getInt("quantity"));
        return new Item(rs.getObject("id", UUID.class), draft, rs.getLong("added_price"),
                rs.getString("active_reservation_id"), rs.getString("transport_key"));
    }
}
