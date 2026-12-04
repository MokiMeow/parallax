"""Synthetic contract fixtures. Tests cannot use the network or real credentials."""

import copy
import json
import socket
from datetime import UTC, datetime

import httpx
import pytest
from google.adk.agents.invocation_context import InvocationContext
from google.adk.sessions import InMemorySessionService, Session
from google.adk.tools import ToolContext
from google.genai import types

from parallax_supervisor.agent import root_agent
from parallax_supervisor.client import ParallaxClient
from parallax_supervisor.tools import SupervisorTools


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    monkeypatch.delenv("PARALLAX_DEV_TOKEN", raising=False)
    original_connect = socket.socket.connect
    original_socketpair = socket.socketpair

    def socketpair(*args, **kwargs):
        # Windows implements asyncio's private wakeup pipe with a loopback socket pair.
        # Allow only this synchronous stdlib primitive, never an HTTP/API connection.
        with monkeypatch.context() as local:
            local.setattr(socket.socket, "connect", original_connect)
            return original_socketpair(*args, **kwargs)

    def blocked(*args, **kwargs):
        raise AssertionError("Tests must not use the network.")

    monkeypatch.setattr(socket.socket, "connect", blocked)
    monkeypatch.setattr(socket, "create_connection", blocked)
    monkeypatch.setattr(socket, "socketpair", socketpair)
    monkeypatch.setattr(socket, "getaddrinfo", blocked)


@pytest.fixture
def job():
    at = datetime.now(UTC).isoformat()
    order = {
        "id": "WO-1042",
        "title": "Replace seal",
        "site": "Unit 3",
        "task": "Replace seal",
        "expectedAsset": "B-12",
        "approvedSku": "SK-12",
        "revision": 7,
        "observations": {
            role: {"asset": "B-12", "source": "scan", "at": at, "revision": 7, "by": role}
            for role in ("field", "checker")
        },
        "confirmations": {"field": 7, "checker": 7},
        "reservation": {
            "sku": "SK-12",
            "qty": 1,
            "state": "reserved",
            "proposedBy": "field",
            "proposedAt": at,
            "proposedRevision": 7,
            "reservedBy": "stores",
            "reservedAt": at,
            "reservedRevision": 7,
        },
        "notes": [],
        "holds": [],
        "review": {"state": "pending", "at": at, "revision": 7},
        "evidence": {
            "completionPhoto": {
                "uri": "https://evidence.invalid/completion.jpg",
                "at": at,
                "revision": 7,
                "by": "field",
            },
            "partTag": {
                "uri": "https://evidence.invalid/tag.jpg",
                "at": at,
                "revision": 7,
                "by": "checker",
                "read": "SK-12",
                "matches": True,
            },
        },
        "audit": [],
    }
    for seq, role in enumerate(("field", "checker"), start=1):
        order["audit"].append(
            {
                "seq": seq,
                "at": at,
                "actor": {
                    "role": role,
                    "userId": role + "-worker",
                    "displayName": role,
                    "via": "live",
                },
                "command": "confirm",
                "args": {"asset": "B-12"},
                "ok": True,
                "code": "OK",
                "message": "Confirmed",
                "revisionBefore": 7,
                "revisionAfter": 7,
                "idempotencyKey": "synthetic-confirm-" + role,
            }
        )
    return order


@pytest.fixture
def make_context():
    def make(text="show closure", turn="preview", state=None, user="test-supervisor"):
        session = Session(
            id="synthetic-session",
            app_name="parallax_supervisor",
            user_id=user,
            state=copy.deepcopy(state or {}),
        )
        invocation = InvocationContext(
            agent=root_agent,
            session=session,
            session_service=InMemorySessionService(),
            invocation_id=turn,
            user_content=types.Content(role="user", parts=[types.Part(text=text)]),
        )
        return ToolContext(invocation)

    return make


@pytest.fixture
def api(job):
    class API:
        def __init__(self):
            self.jobs = {job["id"]: copy.deepcopy(job)}
            self.calls = []
            self.status = 200
            self.rejection = None
            self.transport_error = None

        def handle(self, request):
            self.calls.append(request)
            if self.transport_error:
                raise self.transport_error
            if request.method == "GET":
                if "/evidence/" in request.url.path:
                    return httpx.Response(
                        self.status,
                        json={"url": "https://signed.invalid/" + request.url.path.split("/")[-1]},
                    )
                if request.url.path == "/api/agent/orders":
                    return httpx.Response(
                        self.status,
                        json=[
                            {"id": order["id"], "status": order.get("status", "awaiting_review")}
                            for order in self.jobs.values()
                        ],
                    )
                return httpx.Response(self.status, json=self.jobs[request.url.path.split("/")[-1]])
            if self.rejection:
                return httpx.Response(self.status, json={"result": self.rejection})
            body = json.loads(request.content)
            order = copy.deepcopy(self.jobs[request.url.path.split("/")[-2]])
            if body["command"] == "approve_closure":
                order["closure"] = {
                    "receiptId": "RC-synthetic",
                    "by": "test-supervisor",
                    "at": job["review"]["at"],
                    "revision": 7,
                }
            return httpx.Response(
                self.status,
                json={
                    "result": {"ok": True, "code": "OK", "message": "Accepted", "say": "Accepted"},
                    "order": order,
                },
            )

        def posts(self):
            return [call for call in self.calls if call.method == "POST"]

    fixture = API()
    fixture.client = ParallaxClient(
        "https://parallax.invalid",
        token_provider=lambda audience: "",
        transport=httpx.MockTransport(fixture.handle),
        sleep=lambda seconds: None,
    )
    fixture.tools = SupervisorTools(fixture.client)
    return fixture
