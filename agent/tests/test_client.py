import httpx
import pytest

from parallax_supervisor import client
from parallax_supervisor.client import ClientError, ParallaxClient


@pytest.mark.parametrize("host", ["127.0.0.1", "127.0.0.2", "localhost", "[::1]"])
def test_local_dev_token_replaces_google_token_for_get_and_post(monkeypatch, host):
    token = "synthetic-local-dev-token-only"
    monkeypatch.setenv("PARALLAX_DEV_TOKEN", token)
    calls = []

    def forbidden(audience):
        raise AssertionError("Google token provider must not run in dev mode")

    def handle(request):
        calls.append(request)
        return httpx.Response(200, json={"result": {"ok": True}})

    api = ParallaxClient(
        f"http://{host}:8080",
        token_provider=forbidden,
        transport=httpx.MockTransport(handle),
    )
    api._request("GET", "/api/agent/orders", "local-supervisor")
    api.command("WO-1042", "return_job", {"reason": "Recheck"}, 7, "key", "operator")
    assert len(calls) == 2
    assert all(c.headers["Authorization"] == "Bearer " + token for c in calls)


@pytest.mark.parametrize(
    "url",
    [
        "https://parallax.invalid",
        "http://parallax.invalid",
        "https://127.0.0.1:8080",
        "http://127.0.0.1.evil.invalid:8080",
        "http://localhost.evil.invalid:8080",
        "http://0.0.0.0:8080",
        "http://[::]:8080",
    ],
)
def test_dev_token_refuses_non_loopback_http_origins(monkeypatch, url):
    monkeypatch.setenv("PARALLAX_DEV_TOKEN", "synthetic-local-dev-token-only")
    with pytest.raises((ClientError, ValueError)):
        ParallaxClient(url, token_provider=lambda audience: pytest.fail("No Google calls"))


@pytest.mark.parametrize("token", ["short", "x" * 24 + "\n", "x" * 4097])
def test_dev_token_rejects_invalid_header_material(monkeypatch, token):
    monkeypatch.setenv("PARALLAX_DEV_TOKEN", token)
    with pytest.raises(ClientError, match="printable"):
        ParallaxClient("http://127.0.0.1:8080")


def test_id_token_and_ten_second_timeout_on_every_get_and_post(api):
    audiences = []
    api.client._token_provider = lambda audience: audiences.append(audience) or ""
    api.client.get_order("WO-1042", "operator-id")
    api.client.command(
        "WO-1042", "return_job", {"reason": "Recheck"}, 7, "synthetic-key", "operator-id"
    )
    assert audiences == ["https://parallax.invalid", "https://parallax.invalid"]
    for call in api.calls:
        assert "Authorization" in call.headers
        assert call.headers["Authorization"] == "Bearer "
        assert call.headers["X-Parallax-User"] == "operator-id"
        assert set(call.extensions["timeout"].values()) == {10.0}


def test_fetch_uses_google_id_token_request_and_exact_audience(monkeypatch):
    seen = []
    monkeypatch.setattr(
        client.id_token,
        "fetch_id_token",
        lambda request, audience: seen.append((request, audience)) or "",
    )
    client.fetch_token("https://parallax.invalid")
    assert isinstance(seen[0][0], client.Request)
    assert seen[0][1] == "https://parallax.invalid"


def test_google_token_transport_also_has_ten_second_timeout(monkeypatch):
    seen = []
    monkeypatch.setattr(client.Request, "__call__", lambda self, **kwargs: seen.append(kwargs))
    client._TokenRequest()(url="https://metadata.invalid", timeout=120)
    assert seen == [{"url": "https://metadata.invalid", "timeout": 10.0}]


@pytest.mark.parametrize("failure", ["timeout", "503"])
def test_get_retries_bounded_but_post_never_retries(failure):
    calls = []
    waits = []

    def handle(request):
        calls.append(request)
        if failure == "timeout":
            raise httpx.ReadTimeout("transport details must not leak")
        return httpx.Response(503, json={})

    api = ParallaxClient(
        "https://parallax.invalid",
        token_provider=lambda audience: "",
        transport=httpx.MockTransport(handle),
        sleep=waits.append,
    )
    with pytest.raises(ClientError):
        api.get_order("WO-1042")
    assert len(calls) == 3
    assert waits == [0.2, 0.4]
    calls.clear()
    waits.clear()
    with pytest.raises(ClientError) as error:
        api.command("WO-1042", "approve_closure", {}, 7, "synthetic-key")
    assert len(calls) == 1
    assert waits == []
    assert "transport details" not in str(error.value)


@pytest.mark.parametrize("status", [302, 401])
def test_nonretryable_get_401_and_redirect_do_not_follow(status):
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(status, headers={"Location": "https://other.invalid"}, json={})

    api = ParallaxClient(
        "https://parallax.invalid",
        token_provider=lambda audience: "",
        transport=httpx.MockTransport(handle),
    )
    with pytest.raises(ClientError, match=str(status)):
        api.list_orders()
    assert len(calls) == 1


@pytest.mark.parametrize(
    "url",
    [
        "http://remote.invalid",
        "https://name:password@remote.invalid",
        "https://remote.invalid/path",
        "https://remote.invalid?query=1",
        "https://remote.invalid/#fragment",
        "file:///tmp/server",
    ],
)
def test_service_origin_rejects_unsafe_urls(url):
    with pytest.raises(ValueError):
        ParallaxClient(url)


def test_loopback_is_supported_but_still_requires_id_token():
    seen = []
    api = ParallaxClient(
        "http://127.0.0.1:3000",
        token_provider=lambda audience: seen.append(audience) or "",
        transport=httpx.MockTransport(lambda request: httpx.Response(200, json=[])),
    )
    assert api.list_orders() == []
    assert seen == ["http://127.0.0.1:3000"]


@pytest.mark.parametrize("order_id", ["../inventory", "WO-1042/commands", "https://other.invalid"])
def test_work_order_path_injection_is_blocked(api, order_id):
    with pytest.raises(ValueError):
        api.client.get_order(order_id)
    assert api.calls == []


def test_identity_header_injection_blocked(api):
    with pytest.raises(ClientError):
        api.client.get_order("WO-1042", "name\r\ninjected: header")
    assert api.calls == []


def test_auth_failure_is_sanitized_and_missing_configuration_is_honest(monkeypatch):
    def fail(audience):
        raise RuntimeError("private authentication diagnostic")

    api = ParallaxClient("https://parallax.invalid", token_provider=fail)
    with pytest.raises(ClientError) as error:
        api.list_orders()
    assert str(error.value) == "Google ID-token authentication is not configured."
    monkeypatch.delenv("PARALLAX_URL", raising=False)
    with pytest.raises(ClientError, match="not configured"):
        ParallaxClient.from_env()


def test_fallback_identity_when_context_is_absent(api):
    api.tools.get_job("WO-1042")
    assert api.calls[0].headers["X-Parallax-User"] == "gemini-enterprise-supervisor"


def test_token_audience_is_normalized_service_url_without_trailing_slash():
    seen = []
    api = ParallaxClient(
        "https://parallax.invalid/",
        token_provider=lambda audience: seen.append(audience) or "",
        transport=httpx.MockTransport(lambda request: httpx.Response(200, json=[])),
    )
    api.list_orders()
    assert seen == ["https://parallax.invalid"]


def test_forwarded_user_is_truncated_to_200_characters_for_get_and_post(api):
    user = "u" * 240
    api.client.get_order("WO-1042", user)
    api.client.command("WO-1042", "return_job", {"reason": "Recheck"}, 7, "key", user)
    assert all(call.headers["X-Parallax-User"] == "u" * 200 for call in api.calls)


def test_invalid_order_summaries_are_rejected():
    api = ParallaxClient(
        "https://parallax.invalid",
        token_provider=lambda audience: "",
        transport=httpx.MockTransport(
            lambda request: httpx.Response(200, json=[{"message": "oops"}])
        ),
    )
    with pytest.raises(ClientError, match="summaries"):
        api.list_orders()
