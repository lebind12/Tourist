import re
from typing import Literal

import httpx
from pydantic import BaseModel, ValidationError

RESERVATION_ID = re.compile(r"(?<![A-Za-z0-9_])R-[0-9]{1,32}(?![A-Za-z0-9_])", re.IGNORECASE)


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
            if reservation_id:
                if not RESERVATION_ID.fullmatch(reservation_id):
                    return None
                response = await self.client.get(
                    f"/cart/reservations/{reservation_id}", headers=headers, follow_redirects=False,
                )
                if response.status_code != 200:
                    return None
                reservation = Reservation.model_validate(response.json())
                return reservation if reservation.id == reservation_id else None

            for period in ("UPCOMING", "PAST"):
                response = await self.client.get(
                    "/cart/reservations", params={"period": period}, headers=headers,
                    follow_redirects=False,
                )
                if response.status_code != 200:
                    return None
                items = response.json()["items"]
                for item in items:
                    if item.get("kind") == "LODGING":
                        reservation = Reservation.model_validate(item)
                        if RESERVATION_ID.fullmatch(reservation.id):
                            return reservation
        except (httpx.HTTPError, ValidationError, KeyError, ValueError, AttributeError, TypeError):
            return None
        return None
