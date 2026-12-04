"""Authenticated access exclusively to CONTRACT section 5's /api/agent routes."""

import os
import re
import time
from collections.abc import Callable
from ipaddress import ip_address
from typing import Any
from urllib.parse import quote, urlsplit

import httpx
from google.auth.transport.requests import Request
from google.oauth2 import id_token
from pydantic import ValidationError

from .models import OrderSummary, WorkOrder

FALLBACK_USER = "gemini-enterprise-supervisor"
TIMEOUT_SECONDS = 10.0


class ClientError(Exception):
    """Safe error text, never raw transport exceptions or authentication material."""


class _TokenRequest(Request):
    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        kwargs["timeout"] = TIMEOUT_SECONDS
        return super().__call__(*args, **kwargs)


def fetch_token(audience: str) -> str:
    # https://google-auth.readthedocs.io/en/latest/reference/google.oauth2.id_token.html#google.oauth2.id_token.fetch_id_token
    return id_token.fetch_id_token(_TokenRequest(), audience)


def is_loopback_host(host: str | None) -> bool:
    if host == "localhost":
        return True
    try:
        return ip_address(host or "").is_loopback
    except ValueError:
        return False


def validate_base_url(value: str) -> str:
    parsed = urlsplit(value)
    try:
        port = parsed.port
    except ValueError:
        raise ValueError("PARALLAX_URL must have a valid port.") from None
    local = is_loopback_host(parsed.hostname)
    if (
        not parsed.hostname
        or any(char.isspace() for char in value)
        or (port is not None and not 1 <= port <= 65535)
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path not in {"", "/"}
        or parsed.scheme not in ({"https", "http"} if local else {"https"})
    ):
        raise ValueError("PARALLAX_URL must be an HTTPS service origin (HTTP only on loopback).")
    return value.rstrip("/")


def valid_id(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}", value):
        raise ValueError("A work-order ID must contain only letters, numbers, '_' or '-'.")
    return value


class ParallaxClient:
    def __init__(
        self,
        base_url: str,
        *,
        token_provider: Callable[[str], str] = fetch_token,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.base_url = validate_base_url(base_url)
        self._dev_token = os.environ.get("PARALLAX_DEV_TOKEN")
        if self._dev_token:
            parsed = urlsplit(self.base_url)
            if parsed.scheme != "http" or not is_loopback_host(parsed.hostname):
                raise ClientError("PARALLAX_DEV_TOKEN requires a loopback HTTP PARALLAX_URL.")
            if not 24 <= len(self._dev_token) <= 4096 or any(
                ord(c) < 33 or ord(c) > 126 for c in self._dev_token
            ):
                raise ClientError(
                    "PARALLAX_DEV_TOKEN must contain 24 to 4096 printable characters."
                )
        self.audience = self.base_url
        self._token_provider = token_provider
        self._transport = transport
        self._sleep = sleep

    @classmethod
    def from_env(cls) -> "ParallaxClient":
        value = os.environ.get("PARALLAX_URL")
        if not value:
            raise ClientError("PARALLAX_URL is not configured.")
        return cls(value)

    def _request(
        self,
        method: str,
        path: str,
        user: str,
        body: dict[str, Any] | None = None,
    ) -> Any:
        if not user or not user.isascii() or any(ord(c) < 32 or ord(c) == 127 for c in user):
            raise ClientError("The supervisor identity cannot be represented in an HTTP header.")
        attempts = 3 if method == "GET" else 1
        # Disable redirects and environment proxies so an ID token stays on the configured origin.
        with httpx.Client(
            timeout=TIMEOUT_SECONDS,
            transport=self._transport,
            follow_redirects=False,
            trust_env=False,
        ) as http:
            for attempt in range(attempts):
                try:
                    token = self._dev_token or self._token_provider(self.audience)
                except Exception:
                    raise ClientError("Google ID-token authentication is not configured.") from None
                try:
                    response = http.request(
                        method,
                        self.base_url + path,
                        json=body,
                        headers={"Authorization": "Bearer " + token, "X-Parallax-User": user[:200]},
                    )
                except httpx.TransportError:
                    if attempt + 1 < attempts:
                        self._sleep(0.2 * (2**attempt))
                        continue
                    message = "Parallax is unavailable."
                    if method == "POST":
                        message += (
                            " The write outcome is unknown; inspect the job before another action."
                        )
                    raise ClientError(message) from None
                if method == "GET" and response.status_code in {429, 502, 503, 504}:
                    if attempt + 1 < attempts:
                        self._sleep(0.2 * (2**attempt))
                        continue
                try:
                    data = response.json()
                except ValueError:
                    raise ClientError("Parallax returned an invalid JSON response.") from None
                # Rejections are data, even when the server uses a non-2xx HTTP status.
                if isinstance(data, dict) and isinstance(data.get("result"), dict):
                    return data
                if not response.is_success:
                    if isinstance(data, dict) and isinstance(data.get("message"), str):
                        return data
                    raise ClientError(f"Parallax returned HTTP {response.status_code}.")
                return data
        raise ClientError("Parallax is unavailable.")

    def list_orders(self, user: str = FALLBACK_USER) -> list[dict[str, Any]]:
        data = self._request("GET", "/api/agent/orders", user)
        rows = data.get("orders") if isinstance(data, dict) else data
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise ClientError("Parallax returned an invalid order list.")
        try:
            return [OrderSummary.model_validate(row).model_dump() for row in rows]
        except ValidationError:
            raise ClientError("Parallax returned invalid order summaries.") from None

    def get_order(self, order_id: str, user: str = FALLBACK_USER) -> WorkOrder:
        path = "/api/agent/orders/" + quote(valid_id(order_id), safe="")
        data = self._request("GET", path, user)
        if isinstance(data, dict) and "order" in data:
            data = data["order"]
        try:
            order = WorkOrder.model_validate(data)
        except ValidationError:
            raise ClientError("Parallax returned an invalid work order.") from None
        if order.id != order_id:
            raise ClientError("Parallax returned a different work order.")
        return order

    def evidence_url(self, order_id: str, kind: str, user: str = FALLBACK_USER) -> str:
        if kind not in {"completion_photo", "part_tag"}:
            raise ValueError("Unknown evidence kind.")
        path = "/api/agent/orders/" + quote(valid_id(order_id), safe="") + "/evidence/" + kind
        data = self._request("GET", path, user)
        if not isinstance(data, dict) or not isinstance(data.get("url"), str) or not data["url"]:
            raise ClientError("Parallax returned an invalid evidence URL.")
        return data["url"]

    def command(
        self,
        order_id: str,
        command: str,
        args: dict[str, str],
        revision: int,
        idempotency_key: str,
        user: str = FALLBACK_USER,
    ) -> dict[str, Any]:
        path = "/api/agent/orders/" + quote(valid_id(order_id), safe="") + "/commands"
        data = self._request(
            "POST",
            path,
            user,
            {
                "command": command,
                "args": args,
                "expectedRevision": revision,
                "idempotencyKey": idempotency_key,
            },
        )
        if not isinstance(data, dict):
            raise ClientError("Parallax returned an invalid command response.")
        return data
