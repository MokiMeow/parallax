"""Reviewable Agent Engine deployment entry point. Never runs on import."""

import argparse
import os
import re
from contextlib import chdir
from functools import partial
from importlib.metadata import version
from pathlib import Path

from parallax_supervisor.client import validate_base_url

PROJECT = "parallax-gemini-2026"


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(description=__doc__)
    result.add_argument("--project", default=os.environ.get("GOOGLE_CLOUD_PROJECT", PROJECT))
    result.add_argument("--region", default="us-central1")
    result.add_argument("--staging-bucket", required=True, help="Existing gs:// bucket")
    result.add_argument("--service-account", required=True, help="Existing runtime service account")
    result.add_argument("--update", default="", help="Existing reasoningEngines name to update")
    result.add_argument("--model-location", default="global", help="Gemini location")
    result.add_argument("--model", default=os.environ.get("PARALLAX_MODEL", "gemini-3.8-flash"))
    return result


def deploy(args: argparse.Namespace) -> str:
    url = validate_base_url(os.environ.get("PARALLAX_URL", ""))
    if not url.startswith("https://"):
        raise ValueError("Deployment requires an HTTPS PARALLAX_URL.")
    if not re.fullmatch(r"gs://[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]", args.staging_bucket):
        raise ValueError("--staging-bucket must name an existing gs:// bucket without a path.")
    if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", args.project):
        raise ValueError("--project must be a Google Cloud project ID.")
    if not re.fullmatch(r"[a-z]+-[a-z]+[0-9]", args.region):
        raise ValueError("--region must be a Google Cloud region.")
    if not re.fullmatch(r"[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com", args.service_account):
        raise ValueError("--service-account must be a runtime service-account email.")
    if not re.fullmatch(r"gemini-[a-z0-9.-]+flash[a-z0-9.-]*", args.model):
        raise ValueError("--model must identify a Gemini Flash model.")

    import vertexai
    from vertexai import agent_engines

    from parallax_supervisor.agent import model_for, root_agent

    # Avoid capturing a stale import-time model when --model is used.
    root_agent.model = model_for(args.model, args.model_location, args.project)
    # https://docs.cloud.google.com/python/docs/reference/vertexai/latest/vertexai.init
    vertexai.init(project=args.project, location=args.region, staging_bucket=args.staging_bucket)
    # https://docs.cloud.google.com/python/docs/reference/vertexai/latest/vertexai.agent_engines.AdkApp
    app = agent_engines.AdkApp(agent=root_agent, enable_tracing=False)
    requirements = [
        f"google-adk=={version('google-adk')}",
        f"google-cloud-aiplatform[adk,agent_engines]=={version('google-cloud-aiplatform')}",
        f"cloudpickle=={version('cloudpickle')}",
        f"google-auth[requests]=={version('google-auth')}",
        f"httpx=={version('httpx')}",
        f"pydantic=={version('pydantic')}",
    ]
    # Package source only, never the worktree, credentials, tests or local virtualenv.
    root = Path(__file__).resolve().parent
    source = [
        path.relative_to(root).as_posix()
        for path in sorted((root / "parallax_supervisor").glob("*.py"))
    ]
    # The SDK tar preserves relative paths. Absolute Windows paths break cloud imports.
    with chdir(root):
        # https://docs.cloud.google.com/python/docs/reference/vertexai/latest/vertexai.agent_engines.AgentEngine#create
        # Update in place keeps the engine ID, so a Gemini Enterprise registration stays valid.
        action = (
            partial(agent_engines.update, resource_name=args.update)
            if args.update
            else agent_engines.create
        )
        remote = action(
            agent_engine=app,
            display_name="Parallax supervisor",
            description="Evidence-led maintenance supervisor assistant for Parallax.",
            requirements=requirements,
            extra_packages=source,
            service_account=args.service_account,
            env_vars={
                "PARALLAX_URL": url,
                "PARALLAX_MODEL": args.model,
                "PARALLAX_MODEL_LOCATION": args.model_location,
                "PARALLAX_MODEL_PROJECT": args.project,
                "GOOGLE_GENAI_USE_VERTEXAI": "TRUE",
            },
            min_instances=0,
            max_instances=1,
            resource_limits={"cpu": "2", "memory": "2Gi"},  # 1Gi: workers OOM, engine returns 429
            container_concurrency=4,
        )
    return remote.resource_name


def main() -> None:
    args = parser().parse_args()
    try:
        print(deploy(args))
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    except Exception:
        # SDK/HTTP exception text can contain request headers. Keep it out of stdout/stderr.
        raise SystemExit("Deployment failed. Inspect restricted Cloud logs for details.") from None


if __name__ == "__main__":
    main()
