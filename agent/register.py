"""Register, list or delete an ADK agent in an existing Gemini Enterprise app."""

import argparse
import json
import os
import re
from typing import Any

import google.auth
import requests
from google.auth.transport.requests import AuthorizedSession

PROJECT = "parallax-gemini-2026"
ROUTER_DESCRIPTION = (
    "Maintenance supervisor for Parallax work orders. Use for questions about held jobs, "
    "asset observations and confirmations, reserved spare versus installed part tag, completion "
    "photos, closure evidence and receipts, returning work with a reason, correcting the expected "
    "asset, and what the next shift needs to know. Supports English, Hindi and mixed speech. "
    "Changes require explicit supervisor confirmation and server validation."
)


def _segment(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}", value):
        raise ValueError("Invalid resource ID.")
    return value


def collection_url(project: str, location: str, app_id: str) -> str:
    if location not in {"global", "us", "eu"}:
        raise ValueError("Gemini Enterprise app location must be global, us or eu.")
    # https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-adk-agent#register_your_adk_agent
    return (
        f"https://{location}-discoveryengine.googleapis.com/v1alpha/projects/{_segment(project)}"
        f"/locations/{location}/collections/default_collection/engines/{_segment(app_id)}"
        "/assistants/default_assistant/agents"
    )


def registration_body(reasoning_engine: str, display_name: str, location: str) -> dict[str, Any]:
    match = re.fullmatch(
        r"projects/([A-Za-z0-9_-]+)/locations/([a-z0-9-]+)/reasoningEngines/([A-Za-z0-9_-]+)",
        reasoning_engine,
    )
    if not match:
        raise ValueError("--reasoning-engine must be a full reasoningEngines resource name.")
    region = match[2]
    if (location == "us" and not region.startswith("us-")) or (
        location == "eu" and not region.startswith("europe-")
    ):
        raise ValueError("Reasoning Engine region is incompatible with the app location.")
    if not display_name.strip():
        raise ValueError("--display-name must not be empty.")
    return {
        "displayName": display_name,
        "description": ROUTER_DESCRIPTION,
        "adkAgentDefinition": {
            "provisionedReasoningEngine": {"reasoningEngine": reasoning_engine},
        },
    }


def execute(args: argparse.Namespace, session: AuthorizedSession) -> dict[str, Any]:
    url = collection_url(args.project, args.location, args.app_id)
    headers = {"X-Goog-User-Project": args.project}
    if args.list:
        agents, page = [], None
        while True:
            # https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/list
            response = session.get(
                url,
                headers=headers,
                params={"pageToken": page} if page else {},
                timeout=10,
                allow_redirects=False,
            )
            response.raise_for_status()
            data = response.json()
            agents.extend(data.get("agents", []))
            page = data.get("nextPageToken")
            if not page:
                return {"agents": agents}
    if args.delete:
        # https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/delete
        response = session.delete(
            url + "/" + _segment(args.delete), headers=headers, timeout=10, allow_redirects=False
        )
    else:
        body = registration_body(args.reasoning_engine, args.display_name, args.location)
        # https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/create
        response = session.post(url, headers=headers, json=body, timeout=10, allow_redirects=False)
    response.raise_for_status()
    return response.json() if response.content else {}


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(description=__doc__)
    result.add_argument("--project", default=os.environ.get("GOOGLE_CLOUD_PROJECT", PROJECT))
    result.add_argument("--app-id", "--engine-id", dest="app_id", required=True)
    result.add_argument("--location", choices=["global", "us", "eu"], default="global")
    result.add_argument("--display-name", default="Parallax supervisor")
    action = result.add_mutually_exclusive_group(required=True)
    action.add_argument("--reasoning-engine")
    action.add_argument("--list", action="store_true")
    action.add_argument("--delete", metavar="AGENT_ID")
    return result


def main() -> None:
    args = parser().parse_args()
    try:
        # Validate inputs before resolving credentials or touching the network.
        collection_url(args.project, args.location, args.app_id)
        if args.reasoning_engine:
            registration_body(args.reasoning_engine, args.display_name, args.location)
        if args.delete:
            _segment(args.delete)
        # https://google-auth.readthedocs.io/en/latest/reference/google.auth.html#google.auth.default
        credentials, _ = google.auth.default(
            scopes=["https://www.googleapis.com/auth/cloud-platform"]
        )
        # https://google-auth.readthedocs.io/en/latest/reference/google.auth.transport.requests.html#google.auth.transport.requests.AuthorizedSession
        with AuthorizedSession(credentials, max_refresh_attempts=0) as session:
            session.trust_env = False
            print(json.dumps(execute(args, session), ensure_ascii=False))
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    except (requests.RequestException, google.auth.exceptions.GoogleAuthError):
        raise SystemExit(
            "Registration request failed; check IAM, app location and API access."
        ) from None


if __name__ == "__main__":
    main()
