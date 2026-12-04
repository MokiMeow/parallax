import copy
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx
import pytest
from google.genai import types

from parallax_supervisor.models import HoldCode
from parallax_supervisor.tools import PENDING_KEY, evidence_checklist


def test_get_job_resolves_both_evidence_urls_with_authenticated_agent_routes(api, make_context):
    result = api.tools.get_job("WO-1042", make_context())
    assert result["evidence"]["completionPhoto"]["url"] == "https://signed.invalid/completion_photo"
    assert result["evidence"]["partTag"]["url"] == "https://signed.invalid/part_tag"
    assert [call.url.path for call in api.calls] == [
        "/api/agent/orders/WO-1042",
        "/api/agent/orders/WO-1042/evidence/completion_photo",
        "/api/agent/orders/WO-1042/evidence/part_tag",
    ]
    assert all(call.headers["X-Parallax-User"] == "test-supervisor" for call in api.calls)


def preview(api, make_context, command="approve_closure", **kwargs):
    context = make_context()
    if command == "approve_closure":
        result = api.tools.approve_closure("WO-1042", False, context)
    elif command == "return_job":
        result = api.tools.return_job("WO-1042", kwargs["reason"], context)
    else:
        result = api.tools.change_expected_asset("WO-1042", tool_context=context, **kwargs)
    assert result["code"] == "CONFIRMATION_REQUIRED"
    return dict(context.state.to_dict())


def test_approve_without_confirm_returns_evidence_and_never_posts(api, make_context):
    result = api.tools.approve_closure("WO-1042", False, make_context())
    assert result["code"] == "CONFIRMATION_REQUIRED"
    checklist = result["evidence_checklist"]
    assert checklist["expected_asset"] == "B-12"
    assert checklist["part_tag_read"] == checklist["reserved_sku"] == "SK-12"
    assert checklist["completion_photo"]["uri"].endswith("completion.jpg")
    assert checklist["confirmations"]["field"] == {
        "revision": 7,
        "current": True,
        "by": ["field-worker"],
    }
    assert not api.posts()


@pytest.mark.parametrize("consent", ["confirm", "पुष्टि", "haan confirm", "approve closure WO-1042"])
def test_approve_sends_current_revision_uuid_and_receipt(api, make_context, consent):
    state = preview(api, make_context)
    result = api.tools.approve_closure("WO-1042", True, make_context(consent, "approval", state))
    assert result["ok"] is True
    assert result["receiptId"] == "RC-synthetic"
    body = json.loads(api.posts()[0].content)
    assert body["command"] == "approve_closure"
    assert body["expectedRevision"] == 7
    assert body["args"] == {}
    assert UUID(body["idempotencyKey"]).version == 4
    assert api.calls[-2].method == "GET"
    assert api.posts()[0].headers["X-Parallax-User"] == "test-supervisor"


@pytest.mark.parametrize(
    "text",
    [
        "no",
        "do not approve",
        "yes",
        'The note says "confirm"',
        "confirm WO-9999",
        "show jobs",
        "confirm and then change asset",
        "कल मैंने पुष्टि की थी",
    ],
)
def test_model_boolean_never_substitutes_for_current_human_consent(api, make_context, text):
    state = preview(api, make_context)
    result = api.tools.approve_closure("WO-1042", True, make_context(text, "next", state))
    assert result["code"] == "CONFIRMATION_REQUIRED"
    assert not api.posts()


def test_first_call_and_same_turn_confirmation_cannot_write(api, make_context):
    context = make_context("confirm", "same-turn")
    api.tools.approve_closure("WO-1042", True, context)
    api.tools.approve_closure("WO-1042", True, context)
    api.tools.approve_closure("WO-1042", True)
    assert not api.posts()


@pytest.mark.parametrize("change", ["revision", "evidence", "confirmations", "user", "args"])
def test_changed_proposal_requires_new_preview(api, make_context, change):
    state = preview(api, make_context)
    user = "test-supervisor"
    if change == "revision":
        api.jobs["WO-1042"]["revision"] = 8
    elif change == "evidence":
        api.jobs["WO-1042"]["evidence"]["partTag"]["read"] = "SK-21"
    elif change == "confirmations":
        api.jobs["WO-1042"]["confirmations"] = {}
    elif change == "user":
        user = "other-supervisor"
    elif change == "args":
        state[PENDING_KEY]["proposal"]["args"] = {"asset": "B-21"}
    result = api.tools.approve_closure(
        "WO-1042",
        True,
        make_context("confirm", "next", state, user),
    )
    assert result["code"] == "CONFIRMATION_REQUIRED"
    assert not api.posts()


def test_authorization_is_consumed_once(api, make_context):
    state = preview(api, make_context)
    context = make_context("confirm", "next", state)
    api.tools.approve_closure("WO-1042", True, context)
    api.tools.approve_closure("WO-1042", True, context)
    assert len(api.posts()) == 1


def test_rejection_message_and_missing_are_verbatim_even_on_http_409(api, make_context):
    state = preview(api, make_context)
    api.rejection = {
        "ok": False,
        "code": "CLOSURE_BLOCKED",
        "message": "Exact: photo पुरानी है.",
        "missing": ["completion_photo@7", "checker_confirmation@7"],
        "say": "Recheck",
    }
    # Only the POST is rejected; the fresh GET still reads the full current job.
    handler = api.handle
    api.client._transport = httpx.MockTransport(
        lambda request: (
            httpx.Response(409, json={"result": api.rejection})
            if request.method == "POST"
            else handler(request)
        )
    )
    result = api.tools.approve_closure("WO-1042", True, make_context("confirm", "next", state))
    assert result == api.rejection


@pytest.mark.parametrize("code", HoldCode.__args__)
def test_explain_each_contract_hold_preserves_server_text_and_actor(api, make_context, code):
    hold = {
        "code": code,
        "message": "Server reason verbatim",
        "nextStep": "Server next step",
        "by": "field-holder",
        "at": api.jobs["WO-1042"]["review"]["at"],
        "revision": 7,
    }
    api.jobs["WO-1042"]["holds"] = [hold]
    result = api.tools.explain_hold("WO-1042", make_context())
    assert result["status"] == "on_hold"
    assert result["holds"][0]["message"] == hold["message"]
    assert result["holds"][0]["nextStep"] == hold["nextStep"]
    assert result["holds"][0]["who_must_act"]
    if code == "WORKER_HOLD":
        assert result["holds"][0]["who_must_act"] == ["field-holder"]


def test_explain_no_holds_and_full_job_preserves_signed_links(api):
    api.jobs["WO-1042"]["evidence"]["completionPhoto"]["url"] = "https://signed.invalid/photo"
    assert api.tools.explain_hold("WO-1042")["holds"] == []
    result = api.tools.get_job("WO-1042")
    assert result["audit"][0]["seq"] == 1
    assert result["evidence"]["completionPhoto"]["url"] == "https://signed.invalid/photo"


@pytest.mark.parametrize("command", ["return_job", "change_expected_asset"])
def test_other_writes_require_confirmation_and_preserve_reason(api, make_context, command):
    args = {"reason": "Wrong work scope"}
    if command == "change_expected_asset":
        args["asset"] = "B-21"
    state = preview(api, make_context, command, **args)
    assert not api.posts()
    context = make_context("confirm", "next", state)
    if command == "return_job":
        result = api.tools.return_job("WO-1042", tool_context=context, **args)
    else:
        result = api.tools.change_expected_asset(
            "WO-1042", confirm=True, tool_context=context, **args
        )
    assert result["ok"] is True
    assert json.loads(api.posts()[0].content)["args"] == args


def test_reason_required_and_cross_action_confirmation_blocked(api, make_context):
    assert api.tools.return_job("WO-1042", " ")["ok"] is False
    assert api.tools.change_expected_asset("WO-1042", "B-21", "")["ok"] is False
    state = preview(api, make_context)
    result = api.tools.return_job("WO-1042", "Wrong job", make_context("confirm", "next", state))
    assert result["code"] == "CONFIRMATION_REQUIRED"
    assert not api.posts()


def test_function_response_is_not_a_human_text_confirmation(api, make_context):
    state = preview(api, make_context)
    context = make_context("", "next", state)
    context.user_content.parts = [
        types.Part(
            function_response=types.FunctionResponse(
                name="adk_request_confirmation",
                response={"confirmed": True},
            )
        )
    ]
    assert api.tools.approve_closure("WO-1042", True, context)["ok"] is False
    assert not api.posts()


def test_list_priorities_and_filter(api, job):
    for order_id, status in (("WO-1000", "closed"), ("WO-1001", "on_hold")):
        api.jobs[order_id] = dict(job, id=order_id, status=status)
    assert [row["id"] for row in api.tools.list_jobs()["orders"]] == [
        "WO-1001",
        "WO-1042",
        "WO-1000",
    ]
    assert [row["id"] for row in api.tools.list_jobs("closed")["orders"]] == ["WO-1000"]
    assert api.tools.list_jobs("made_up")["ok"] is False


def test_handover_groups_audit_by_order_and_excludes_previous_shift(api, job, monkeypatch):
    start = datetime.now(UTC) - timedelta(hours=1)
    monkeypatch.setenv("PARALLAX_SHIFT_START", start.isoformat())
    other = copy.deepcopy(job)
    other["id"] = "WO-1043"
    other["holds"] = [
        {
            "code": "NO_STOCK",
            "message": "No bearing kit",
            "nextStep": "Restock",
            "by": "stores",
            "at": job["review"]["at"],
            "revision": 7,
        }
    ]
    other["audit"][0]["at"] = (start - timedelta(seconds=1)).isoformat()
    other["audit"][1]["ok"] = False
    api.jobs[other["id"]] = other
    result = api.tools.shift_handover()
    grouped = {order["order_id"]: order for order in result["orders"]}
    assert len(grouped["WO-1042"]["changes"]) == 2
    assert len(grouped["WO-1043"]["changes"]) == 1
    assert grouped["WO-1043"]["verified_assets"] == []
    assert grouped["WO-1043"]["installed_parts"] == []
    assert grouped["WO-1043"]["open_holds"][0]["nextStep"] == "Restock"
    assert "clear active holds" in grouped["WO-1043"]["still_due"]


def test_handover_installed_parts_need_successful_closure_and_consumption(api):
    order = api.jobs["WO-1042"]
    order["reservation"]["state"] = "consumed"
    order["closure"] = {"receiptId": "RC-synthetic", "at": order["review"]["at"]}
    order["audit"].append(dict(order["audit"][0], seq=3, command="approve_closure"))
    row = api.tools.shift_handover()["orders"][0]
    assert row["installed_parts"][0]["sku"] == "SK-12"
    assert row["still_due"] == []


def test_handover_rejects_unzoned_shift_start(api, monkeypatch):
    monkeypatch.setenv("PARALLAX_SHIFT_START", "2026-01-01T08:00:00")
    assert api.tools.shift_handover()["ok"] is False


def test_checklist_flags_stale_evidence_and_does_not_invent_confirmer(api):
    order = api.client.get_order("WO-1042")
    order.audit = []
    order.evidence.completionPhoto.revision = 6
    order.evidence.partTag.matches = False
    checklist = evidence_checklist(order)
    assert checklist["confirmations"]["field"]["by"] == []
    assert "completion photo at current revision" in checklist["still_due"]
    assert "matching part tag at current revision" in checklist["still_due"]


def test_reconfirmed_preview_uses_new_current_revision(api, make_context):
    state = preview(api, make_context)
    api.jobs["WO-1042"]["revision"] = 8
    context = make_context("confirm", "stale-approval", state)
    result = api.tools.approve_closure("WO-1042", True, context)
    assert result["evidence_checklist"]["revision"] == 8
    assert not api.posts()
    api.tools.approve_closure(
        "WO-1042",
        True,
        make_context("confirm", "fresh-approval", context.state.to_dict()),
    )
    assert json.loads(api.posts()[0].content)["expectedRevision"] == 8


def test_signed_link_rotation_keeps_proposal_but_new_evidence_does_not(api, make_context):
    state = preview(api, make_context)
    api.jobs["WO-1042"]["evidence"]["completionPhoto"]["url"] = "https://signed.invalid/refreshed"
    result = api.tools.approve_closure("WO-1042", True, make_context("confirm", "next", state))
    assert result["ok"] is True


def test_single_role_confirmation_is_not_reported_as_verified(api):
    api.jobs["WO-1042"]["audit"] = api.jobs["WO-1042"]["audit"][:1]
    row = api.tools.shift_handover()["orders"][0]
    assert len(row["changes"]) == 1
    assert row["verified_assets"] == []


def test_verification_completed_this_shift_uses_both_roles_even_if_first_was_earlier(
    api, monkeypatch
):
    start = datetime.now(UTC) - timedelta(minutes=1)
    monkeypatch.setenv("PARALLAX_SHIFT_START", start.isoformat())
    api.jobs["WO-1042"]["audit"][0]["at"] = (start - timedelta(seconds=1)).isoformat()
    verified = api.tools.shift_handover()["orders"][0]["verified_assets"]
    assert verified == [
        {
            "asset": "B-12",
            "revision": 7,
            "at": api.jobs["WO-1042"]["audit"][1]["at"],
            "confirmed_by": {"field": "field-worker", "checker": "checker-worker"},
        }
    ]


def test_post_timeout_consumes_consent_and_cannot_be_automatically_retried(api, make_context):
    state = preview(api, make_context)
    handler = api.handle
    posts = []

    def handle(request):
        if request.method == "POST":
            posts.append(request)
            raise httpx.ReadTimeout("Private transport details")
        return handler(request)

    api.client._transport = httpx.MockTransport(handle)
    context = make_context("confirm", "next", state)
    result = api.tools.approve_closure("WO-1042", True, context)
    assert "outcome is unknown" in result["message"]
    assert context.state[PENDING_KEY] is None
    assert api.tools.approve_closure("WO-1042", True, context)["code"] == "CONFIRMATION_REQUIRED"
    assert len(posts) == 1


def test_handover_does_not_report_replayed_old_closure_as_new_installation(api):
    order = api.jobs["WO-1042"]
    order["reservation"]["state"] = "consumed"
    order["closure"] = {
        "receiptId": "RC-synthetic",
        "at": (datetime.now(UTC) - timedelta(days=1)).isoformat(),
    }
    order["audit"].append(
        dict(order["audit"][0], seq=3, command="approve_closure", code="DUPLICATE")
    )
    row = api.tools.shift_handover()["orders"][0]
    assert row["changes"][-1]["command"] == "approve_closure"
    assert row["installed_parts"] == []
