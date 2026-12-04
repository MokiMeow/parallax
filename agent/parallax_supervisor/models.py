"""Wire fields from docs/CONTRACT.md section 3, with no invented server fields."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

HoldCode = Literal[
    "ASSET_MISMATCH",
    "TAG_UNCLEAR",
    "NO_STOCK",
    "EVIDENCE_MISSING",
    "PART_TAG_MISMATCH",
    "ASSET_CHANGED_AFTER_RESERVATION",
    "RETURNED_BY_SUPERVISOR",
    "WORKER_HOLD",
]
Status = Literal[
    "closed",
    "on_hold",
    "awaiting_review",
    "in_progress",
    "awaiting_stores",
    "verified",
    "verifying",
]


class WireModel(BaseModel):
    # Preserve server-provided additions, including signed evidence URLs, verbatim.
    model_config = ConfigDict(extra="allow", strict=True)


class OrderSummary(WireModel):
    id: str
    status: Status


class Observation(WireModel):
    asset: str
    source: Literal["speech", "camera", "speech+camera", "scan"]
    at: str
    revision: int
    by: str


class Evidence(WireModel):
    uri: str
    at: str
    revision: int
    by: str


class PartTag(Evidence):
    read: str
    matches: bool


class JobEvidence(WireModel):
    completionPhoto: Evidence | None = None
    partTag: PartTag | None = None


class Reservation(WireModel):
    sku: str
    qty: Literal[1]
    state: Literal["proposed", "reserved", "held_for_review", "consumed", "released"]
    proposedBy: str
    proposedAt: str
    proposedRevision: int
    readback: dict[str, Any] | None = None
    reservedBy: str | None = None
    reservedAt: str | None = None
    reservedRevision: int | None = None


class Hold(WireModel):
    code: HoldCode
    message: str
    nextStep: str
    by: str
    at: str
    revision: int


class Actor(WireModel):
    role: Literal["field", "checker", "stores", "supervisor"]
    userId: str
    displayName: str
    via: Literal["live", "web", "enterprise", "system"]
    sessionId: str | None = None


class AuditEvent(WireModel):
    seq: int
    at: str
    actor: Actor
    command: str
    args: dict[str, Any]
    ok: bool
    code: str
    message: str
    revisionBefore: int
    revisionAfter: int
    idempotencyKey: str


class WorkOrder(WireModel):
    id: str
    title: str
    site: str
    task: str
    expectedAsset: str
    approvedSku: str
    revision: int = Field(ge=1)
    observations: dict[Literal["field", "checker"], Observation]
    confirmations: dict[Literal["field", "checker"], int]
    reservation: Reservation | None = None
    notes: list[dict[str, Any]]
    evidence: JobEvidence
    holds: list[Hold]
    review: dict[str, Any] | None = None
    closure: dict[str, Any] | None = None
    audit: list[AuditEvent]


def status_of(order: WorkOrder) -> str:
    """CONTRACT derived status priority, used only for read-side presentation."""
    if order.closure:
        return "closed"
    if order.holds:
        return "on_hold"
    if order.review and order.review.get("state") == "pending":
        return "awaiting_review"
    if order.reservation and order.reservation.state == "reserved":
        return "in_progress"
    if order.reservation and order.reservation.state == "proposed":
        return "awaiting_stores"
    if all(order.confirmations.get(role) == order.revision for role in ("field", "checker")):
        return "verified"
    return "verifying"
