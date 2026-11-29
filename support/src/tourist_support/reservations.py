import re
from typing import Literal

import httpx
from pydantic import BaseModel, ValidationError

RESERVATION_ID = re.compile(r"(?<![A-Za-z0-9_])R-[0-9]{1,32}(?![A-Za-z0-9_])", re.IGNORECASE)


class ReservationUnavailable(RuntimeError):
    pass


class ReservationLoginRequired(RuntimeError):
    pass


class Reservation(BaseModel):
    id: str
    kind: Literal["LODGING"]
    status: Literal["CONFIRMED", "PAYMENT_CHECKING", "EXPIRED", "CANCELLED"]
    title: str


class Reservations:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    async def find(self, token: str, reservation_id: str | None) -> Reservation | None:
        headers = {"Authorization": f"Bearer {token}"}
        try:
            if reservation_id and not RESERVATION_ID.fullmatch(reservation_id):
                return None
            response = await self.client.get(
                "/cart/reservations/support-summary", params={"reservationId": reservation_id} if reservation_id else {},
                headers=headers, follow_redirects=False,
            )
            if response.status_code == 401:
                raise ReservationLoginRequired
            if response.is_server_error or response.status_code == 429:
                raise ReservationUnavailable
            if response.status_code != 200:
                return None
            reservation = Reservation.model_validate(response.json())
            if RESERVATION_ID.fullmatch(reservation.id) and (not reservation_id or reservation.id == reservation_id):
                return reservation
        except httpx.RequestError as exc:
            raise ReservationUnavailable from exc
        except (ValidationError, KeyError, ValueError, AttributeError, TypeError):
            return None
        return None
