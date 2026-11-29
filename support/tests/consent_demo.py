"""Loopback fixtures for the real support API and browser consent test."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import jwt
from connected_support_app import FixtureVertex
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import FastAPI, HTTPException, Request, Response
from jwt.algorithms import ECAlgorithm

from tourist_support.app import create_app
from tourist_support.auth import bearer

booking = FastAPI()
key = ec.generate_private_key(ec.SECP256R1())
members: dict[str, dict] = {}
booking_reads = 0
model_calls = {"embedding": 0, "generation": 0}
RESERVATION = {"id": "R-3401", "kind": "LODGING", "status": "CONFIRMED", "title": "시연 숙소"}
RESERVATIONS = {
    "R-3401": RESERVATION,
    "R-2234": {**RESERVATION, "id": "R-2234", "title": "수수료 문의 숙소"},
    "R-2233": {**RESERVATION, "id": "R-2233", "title": "별도 숙소"},
    "R-2285": {**RESERVATION, "id": "R-2285", "title": "별도 조회 숙소"},
}


class CountedFixture(FixtureVertex):
    async def embed(self, question):
        if any(number in question for number in RESERVATIONS):
            raise AssertionError("A private identifier reached the embedding fixture")
        model_calls["embedding"] += 1
        return await super().embed(question)

    async def generate(self, prompt, schema):
        if any(number in prompt for number in RESERVATIONS):
            raise AssertionError("A private identifier reached the generation fixture")
        model_calls["generation"] += 1
        return await super().generate(prompt, schema)


support_app = create_app(model_factory=CountedFixture)


@support_app.get("/support/fixture-counts")
async def observed_model_calls():
    return model_calls


def session(member):
    token = jwt.encode(
        {"sub": member["id"], "iss": "tourist-member", "aud": "member",
         "iat": datetime.now(UTC), "jti": str(uuid4()), "exp": datetime.now(UTC) + timedelta(minutes=15)},
        key, algorithm="ES256", headers={"kid": "fixture"},
    )
    return {"accessToken": token, "tokenType": "Bearer", "expiresIn": 900, "member": member}


def authorized(request: Request):
    try:
        payload = jwt.decode(bearer(request.headers), key.public_key(), algorithms=["ES256"],
                             issuer="tourist-member", audience="member")
        return members[payload["sub"]]
    except (jwt.PyJWTError, KeyError, TypeError):
        raise HTTPException(401) from None


@booking.get("/member/.well-known/jwks.json")
async def get_keys():
    return {"keys": [ECAlgorithm.to_jwk(key.public_key(), as_dict=True) | {
        "kid": "fixture", "use": "sig", "alg": "ES256",
    }]}


@booking.post("/member/auth/trial", status_code=201)
async def trial(response: Response):
    member = {"id": str(uuid4()), "displayName": "체험 회원", "kind": "trial", "email": None}
    members[member["id"]] = member
    response.set_cookie("consent-fixture-session", member["id"], httponly=True, path="/api/member/auth")
    return session(member)


@booking.post("/member/auth/refresh")
async def refresh(request: Request):
    member = members.get(request.cookies.get("consent-fixture-session", ""))
    if not member:
        raise HTTPException(401)
    return session(member)


@booking.get("/member/me")
async def me(request: Request):
    return authorized(request)


@booking.get("/cart/items")
async def cart():
    return {"items": []}


@booking.get("/cart/reservations/support-summary")
async def summary(request: Request, reservationId: str | None = None):
    authorized(request)
    global booking_reads
    booking_reads += 1
    result = RESERVATIONS.get(RESERVATION["id"] if reservationId is None else reservationId)
    if result is None:
        raise HTTPException(404)
    return result


@booking.get("/cart/reservations/R-3401")
async def reservation_detail(request: Request):
    authorized(request)
    return RESERVATION | {
        "detail": "시연 객실", "party": "2명", "startsAt": "2027-01-20T15:00:00+09:00",
        "endsAt": "2027-01-21T11:00:00+09:00", "paidAt": None, "amount": 100_000, "point": [129.0756, 35.1796],
        "selection": {"property": "demo", "room": "demo", "checkIn": "2027-01-20", "checkOut": "2027-01-21", "guests": 2},
    }


@booking.get("/cart/reservations/R-3401/cancellation-quote")
async def cancellation_quote(request: Request):
    authorized(request)
    return {
        "reservationId": RESERVATION["id"], "originalAmount": 100_000, "feeRate": 0,
        "feeAmount": 0, "refundAmount": 100_000,
        "policy": {"article": "규정 2.3 숙소 예약 취소", "rules": [{"when": "체크인 7일 전까지", "terms": "100% 환불"}]},
    }


@booking.get("/consent-fixture/counts")
async def observed_booking_calls():
    return {"reads": booking_reads}
