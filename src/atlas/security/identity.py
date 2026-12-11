"""Short-lived, signed identities issued only by the authenticated web gateway."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass
from typing import List

from fastapi import HTTPException, Request


@dataclass
class Principal:
    user_id: str
    groups: List[str]
    admin: bool


def verify_identity(token: str, secret: str) -> Principal:
    try:
        payload, signature = token.split(".")
        expected = (
            base64.urlsafe_b64encode(
                hmac.new(
                    secret.encode(),
                    payload.encode(),
                    hashlib.sha256,
                ).digest()
            )
            .decode()
            .rstrip("=")
        )
        if not hmac.compare_digest(expected, signature):
            raise ValueError("signature")
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        now = time.time()
        if (
            claims["aud"] != "atlas-knowledge"
            or not now < claims["exp"] <= now + 120
            or not isinstance(claims["sub"], str)
            or not claims["sub"]
            or not isinstance(claims["groups"], list)
            or len(claims["groups"]) > 20
            or any(not isinstance(g, str) or not g for g in claims["groups"])
            or claims["role"] not in ("admin", "agent")
        ):
            raise ValueError("claims")
        return Principal(claims["sub"], claims["groups"], claims["role"] == "admin")
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError) as exc:
        raise HTTPException(401, "A verified staff session is required.") from exc


def groups_for(request: Request, requested: List[str]) -> List[str]:
    principal = getattr(request.state, "principal", None)
    return principal.groups if principal else requested


def require_admin(request: Request) -> None:
    principal = getattr(request.state, "principal", None)
    if principal and not principal.admin:
        raise HTTPException(403, "Administrator access is required.")
