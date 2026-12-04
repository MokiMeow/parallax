"""Read-side explanations and typed, human-authorized API command wrappers."""

import hashlib
import json
import os
from datetime import UTC, datetime, timedelta
from typing import Any, get_args
from uuid import uuid4

from google.adk.tools import ToolContext

from .client import FALLBACK_USER, ClientError, ParallaxClient, valid_id
from .models import AuditEvent, HoldCode, Status, WorkOrder, status_of

PENDING_KEY = "parallax_pending_action"
HOLD_ACTORS: dict[HoldCode, list[str]] = {
    "ASSET_MISMATCH": ["field", "checker"],
    "TAG_UNCLEAR": ["field", "checker"],
    "NO_STOCK": ["stores"],
    "EVIDENCE_MISSING": ["field", "checker"],
    "PART_TAG_MISMATCH": ["field", "checker"],
    "ASSET_CHANGED_AFTER_RESERVATION": ["field", "checker", "stores"],
    "RETURNED_BY_SUPERVISOR": ["field", "checker"],
    "WORKER_HOLD": [],  # The holder, not an inferred role, must resume this job.
}


def _identity(context: ToolContext | None) -> str:
    # https://github.com/google/adk-python/blob/main/docs/guides/tools/tool_context/index.md
    return (context.user_id if context else None) or FALLBACK_USER


def _dump(value: Any) -> Any:
    return value.model_dump(exclude_none=True) if value is not None else None


def evidence_checklist(order: WorkOrder) -> dict[str, Any]:
    """Show evidence and provenance; the server alone decides whether closure is allowed."""
    confirmations = {}
    for role in ("field", "checker"):
        revision = order.confirmations.get(role)
        confirmations[role] = {
            "revision": revision,
            "current": revision == order.revision,
            "by": [
                event.actor.userId
                for event in order.audit
                if event.ok
                and event.command == "confirm"
                and event.actor.role == role
                and event.revisionAfter == revision
            ],
        }
    reservation = order.reservation
    evidence = order.evidence
    missing = []
    for role in ("field", "checker"):
        if not confirmations[role]["current"]:
            missing.append(f"{role} confirmation at revision {order.revision}")
    if not reservation or reservation.state != "reserved":
        missing.append("reserved spare")
    elif reservation.reservedRevision != order.revision:
        missing.append("reservation at current revision")
    if not evidence.completionPhoto or evidence.completionPhoto.revision != order.revision:
        missing.append("completion photo at current revision")
    if (
        not evidence.partTag
        or evidence.partTag.revision != order.revision
        or not evidence.partTag.matches
        or not reservation
        or evidence.partTag.read != reservation.sku
    ):
        missing.append("matching part tag at current revision")
    if not order.review or order.review.get("state") != "pending":
        missing.append("pending supervisor review")
    if order.holds:
        missing.append("clear active holds")
    return {
        "order_id": order.id,
        "revision": order.revision,
        "expected_asset": order.expectedAsset,
        "observations": {role: _dump(obs) for role, obs in order.observations.items()},
        "confirmations": confirmations,
        "reserved_sku": reservation.sku if reservation else None,
        "reservation": _dump(reservation),
        "part_tag_read": evidence.partTag.read if evidence.partTag else None,
        "part_tag": _dump(evidence.partTag),
        "completion_photo": _dump(evidence.completionPhoto),
        "holds": [_dump(hold) for hold in order.holds],
        "review": order.review,
        "still_due": missing,
        "authority": "Informational checklist. The Parallax server enforces every closure check.",
    }


def _fingerprint(order: WorkOrder) -> str:
    # Signed URL expiry must not invalidate a proposal; the underlying evidence must.
    snapshot = order.model_dump(exclude={"audit"}, exclude_none=True)
    snapshot["evidence"] = {
        name: value.model_dump(include={"uri", "at", "revision", "by", "read", "matches"})
        for name, value in (
            ("completionPhoto", order.evidence.completionPhoto),
            ("partTag", order.evidence.partTag),
        )
        if value is not None
    }
    return hashlib.sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest()


def _user_confirmed(context: ToolContext | None, command: str, order_id: str) -> bool:
    if context is None:
        return False
    # Read only the message that started THIS invocation, never model tool args or history.
    # https://github.com/google/adk-python/blob/main/docs/guides/tools/tool_context/index.md
    content = context.user_content
    if not content or content.role != "user" or not content.parts:
        return False
    if any(part.text is None for part in content.parts):
        return False
    text = " ".join(" ".join(part.text for part in content.parts).split())
    text = text.casefold().strip(" .!।")
    accepted = {
        "confirm",
        "i confirm",
        "yes, confirm",
        "पुष्टि",
        "पुष्टि करता हूँ",
        "हाँ पुष्टि",
        "haan confirm",
        "confirm karo",
    }
    if command == "approve_closure":
        accepted |= {
            f"approve closure {order_id}".casefold(),
            f"confirm closure {order_id}".casefold(),
        }
    return text in accepted


def _error(exc: Exception) -> dict[str, Any]:
    return {"ok": False, "code": "AGENT_ERROR", "message": str(exc)}


def _verified_assets(
    audit: list[AuditEvent], start: datetime, end: datetime
) -> list[dict[str, Any]]:
    """Two successful role confirmations at one revision establish verification."""
    confirmations: dict[int, dict[str, AuditEvent]] = {}
    reported: set[int] = set()
    verified = []
    for event in sorted(audit, key=lambda event: event.seq):
        if (
            not event.ok
            or event.command != "confirm"
            or event.actor.role not in {"field", "checker"}
        ):
            continue
        roles = confirmations.setdefault(event.revisionAfter, {})
        roles[event.actor.role] = event
        if set(roles) != {"field", "checker"} or event.revisionAfter in reported:
            continue
        asset = roles["field"].args.get("asset")
        if not asset or roles["checker"].args.get("asset") != asset:
            continue
        reported.add(event.revisionAfter)
        if start <= datetime.fromisoformat(event.at) <= end:
            verified.append(
                {
                    "asset": asset,
                    "revision": event.revisionAfter,
                    "at": event.at,
                    "confirmed_by": {role: item.actor.userId for role, item in roles.items()},
                }
            )
    return verified


class SupervisorTools:
    """No server state is stored here. Pending proposals live in the ADK session."""

    def __init__(self, client: ParallaxClient | None = None) -> None:
        self._client = client

    def _api(self) -> ParallaxClient:
        # Lazy configuration allows offline root_agent import and safe serialization.
        return self._client if self._client is not None else ParallaxClient.from_env()

    def list_jobs(
        self,
        status: str | None = None,
        tool_context: ToolContext = None,
    ) -> dict[str, Any]:
        """List job summaries, prioritizing on_hold then awaiting_review by default."""
        try:
            if status is not None and status not in get_args(Status):
                raise ValueError("Unknown job status.")
            rows = self._api().list_orders(_identity(tool_context))
            if status is not None:
                rows = [row for row in rows if row.get("status") == status]
            rows.sort(
                key=lambda row: (
                    {"on_hold": 0, "awaiting_review": 1}.get(row.get("status"), 2),
                    str(row.get("id", "")),
                )
            )
            return {"orders": rows}
        except (ClientError, ValueError) as exc:
            return _error(exc)

    def get_job(self, order_id: str, tool_context: ToolContext = None) -> dict[str, Any]:
        """Read a full job, including audit and server-provided signed evidence links."""
        try:
            api = self._api()
            user = _identity(tool_context)
            order = api.get_order(order_id, user)
            output = _dump(order)
            for field, kind in (("completionPhoto", "completion_photo"), ("partTag", "part_tag")):
                if (
                    getattr(order.evidence, field) is not None
                    and not output["evidence"][field].get("url")
                ):
                    output["evidence"][field]["url"] = api.evidence_url(order_id, kind, user)
            return output
        except (ClientError, ValueError) as exc:
            return _error(exc)

    def explain_hold(self, order_id: str, tool_context: ToolContext = None) -> dict[str, Any]:
        """Explain each active hold with the server's exact reason and next step."""
        try:
            order = self._api().get_order(order_id, _identity(tool_context))
            return {
                "order_id": order.id,
                "revision": order.revision,
                "status": status_of(order),
                "holds": [
                    dict(
                        _dump(hold),
                        who_must_act=(
                            [hold.by] if hold.code == "WORKER_HOLD" else HOLD_ACTORS[hold.code]
                        ),
                    )
                    for hold in order.holds
                ],
                "evidence_checklist": evidence_checklist(order),
            }
        except (ClientError, ValueError) as exc:
            return _error(exc)

    def _write(
        self,
        order_id: str,
        command: str,
        args: dict[str, str],
        confirm: bool,
        context: ToolContext | None,
    ) -> dict[str, Any]:
        valid_id(order_id)
        user = _identity(context)
        api = self._api()
        order = api.get_order(order_id, user)
        proposal = {
            "command": command,
            "order_id": order_id,
            "args": args,
            "fingerprint": _fingerprint(order),
            "user": user,
        }
        pending = context.state.get(PENDING_KEY) if context is not None else None
        matches = (
            (
                isinstance(pending, dict)
                and pending.get("proposal") == proposal
                and pending.get("invocation_id") != context.invocation_id
            )
            if context is not None
            else False
        )
        if confirm is not True or not matches or not _user_confirmed(context, command, order_id):
            if context is not None:
                # One outstanding proposal makes a short confirmation unambiguous.
                context.state[PENDING_KEY] = {
                    "proposal": proposal,
                    "invocation_id": context.invocation_id,
                }
            return {
                "ok": False,
                "code": "CONFIRMATION_REQUIRED",
                "message": "Review this evidence and proposed action. Reply 'confirm' or 'पुष्टि' "
                "in your next message to authorize this action only.",
                "proposed_action": {"command": command, "order_id": order_id, "args": args},
                "evidence_checklist": evidence_checklist(order),
            }
        # Consume authorization before I/O. Retrying after an unknown outcome needs a new preview.
        context.state[PENDING_KEY] = None
        response = api.command(order_id, command, args, order.revision, str(uuid4()), user)
        result = response.get("result", response)
        if not isinstance(result, dict) or type(result.get("ok")) is not bool:
            raise ClientError("Parallax returned an invalid command result; inspect the job.")
        # Preserve message and missing verbatim, including on HTTP errors.
        output = dict(result)
        if result["ok"] and command == "approve_closure":
            returned_order = response.get("order")
            closure = returned_order.get("closure") if isinstance(returned_order, dict) else None
            receipt = closure.get("receiptId") if isinstance(closure, dict) else None
            if not isinstance(receipt, str) or not receipt:
                raise ClientError(
                    "Parallax reported ok but returned no closure receipt; inspect the job."
                )
            output["receiptId"] = receipt
        return output

    def approve_closure(
        self,
        order_id: str,
        confirm: bool,
        tool_context: ToolContext = None,
    ) -> dict[str, Any]:
        """Preview evidence first; confirm=True writes only after this turn's human confirmation."""
        try:
            return self._write(order_id, "approve_closure", {}, confirm, tool_context)
        except (ClientError, ValueError) as exc:
            return _error(exc)

    def return_job(
        self,
        order_id: str,
        reason: str,
        tool_context: ToolContext = None,
    ) -> dict[str, Any]:
        """Preview a return and reason; write only after the human confirms the preview."""
        try:
            if not isinstance(reason, str) or not reason.strip():
                raise ValueError("A non-empty reason is required.")
            return self._write(order_id, "return_job", {"reason": reason}, True, tool_context)
        except (ClientError, ValueError) as exc:
            return _error(exc)

    def change_expected_asset(
        self,
        order_id: str,
        asset: str,
        reason: str,
        confirm: bool = False,
        tool_context: ToolContext = None,
    ) -> dict[str, Any]:
        """Preview an asset correction and reason; requires explicit human confirmation to write."""
        try:
            if not isinstance(asset, str) or not asset.strip():
                raise ValueError("A non-empty asset is required.")
            if not isinstance(reason, str) or not reason.strip():
                raise ValueError("A non-empty reason is required.")
            return self._write(
                order_id,
                "change_expected_asset",
                {
                    "asset": asset,
                    "reason": reason,
                },
                confirm,
                tool_context,
            )
        except (ClientError, ValueError) as exc:
            return _error(exc)

    def shift_handover(self, tool_context: ToolContext = None) -> dict[str, Any]:
        """Group this shift's audit, verified assets, installed parts and due work by order."""
        try:
            end = datetime.now(UTC)
            configured = os.environ.get("PARALLAX_SHIFT_START")
            start = datetime.fromisoformat(configured) if configured else end - timedelta(hours=8)
            if start.tzinfo is None or start > end:
                raise ValueError("PARALLAX_SHIFT_START must be a past ISO 8601 time with timezone.")
            api, user = self._api(), _identity(tool_context)
            orders = []
            for summary in api.list_orders(user):
                order = api.get_order(summary["id"], user)
                events = [
                    event
                    for event in order.audit
                    if start <= datetime.fromisoformat(event.at) <= end
                ]
                events.sort(key=lambda event: event.seq)
                checklist = evidence_checklist(order)
                orders.append(
                    {
                        "order_id": order.id,
                        "title": order.title,
                        "status": status_of(order),
                        "changes": [_dump(event) for event in events],
                        "verified_assets": _verified_assets(order.audit, start, end),
                        # Successful closure and consumption establish installed parts.
                        "installed_parts": (
                            [
                                {
                                    "sku": order.reservation.sku,
                                    "qty": order.reservation.qty,
                                    "part_tag": _dump(order.evidence.partTag),
                                    "closure": order.closure,
                                }
                            ]
                            if order.reservation
                            and order.reservation.state == "consumed"
                            and order.closure
                            and start <= datetime.fromisoformat(order.closure["at"]) <= end
                            and any(
                                event.ok and event.command == "approve_closure" for event in events
                            )
                            else []
                        ),
                        "still_due": [] if order.closure else checklist["still_due"],
                        "open_holds": [
                            dict(
                                _dump(hold),
                                who_must_act=(
                                    [hold.by]
                                    if hold.code == "WORKER_HOLD"
                                    else HOLD_ACTORS[hold.code]
                                ),
                            )
                            for hold in order.holds
                        ],
                    }
                )
            return {
                "shift_start": start.isoformat(),
                "shift_end": end.isoformat(),
                "orders": orders,
            }
        except (ClientError, ValueError, KeyError, TypeError) as exc:
            if not isinstance(exc, (ClientError, ValueError)):
                return _error(ClientError("Parallax returned invalid handover data."))
            return _error(exc)


_tools = SupervisorTools()
list_jobs = _tools.list_jobs
get_job = _tools.get_job
explain_hold = _tools.explain_hold
approve_closure = _tools.approve_closure
return_job = _tools.return_job
change_expected_asset = _tools.change_expected_asset
shift_handover = _tools.shift_handover
