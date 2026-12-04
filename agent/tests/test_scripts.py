import inspect
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import cloudpickle
import pytest
import vertexai
from vertexai import agent_engines

import deploy
import register
from parallax_supervisor.agent import root_agent

ENGINE = "projects/parallax-gemini-2026/locations/us-central1/reasoningEngines/test-engine"


def test_deployment_uses_installed_sdk_signatures_and_packages_importable_source(monkeypatch):
    monkeypatch.setenv("PARALLAX_URL", "https://parallax.invalid")
    initialized = Mock()
    created = Mock(return_value=SimpleNamespace(resource_name=ENGINE))
    init_signature = inspect.signature(vertexai.init)
    create_signature = inspect.signature(agent_engines.create)
    cwd = Path.cwd()

    def initialize(**kwargs):
        init_signature.bind(**kwargs)
        initialized(**kwargs)

    def create(**kwargs):
        create_signature.bind(**kwargs)
        assert Path.cwd() == Path(deploy.__file__).parent
        assert kwargs["extra_packages"]
        for package in kwargs["extra_packages"]:
            assert not Path(package).is_absolute()
            assert package.startswith("parallax_supervisor/")
            assert Path(package).is_file()
            assert package.endswith(".py")
        restored = cloudpickle.loads(cloudpickle.dumps(kwargs["agent_engine"]))
        assert restored is not None
        return created(**kwargs)

    monkeypatch.setattr(vertexai, "init", initialize)
    monkeypatch.setattr(agent_engines, "create", create)
    args = deploy.parser().parse_args(
        [
            "--staging-bucket",
            "gs://synthetic-staging",
            "--service-account",
            "supervisor@parallax-gemini-2026.iam.gserviceaccount.com",
        ]
    )
    assert deploy.deploy(args) == ENGINE
    assert Path.cwd() == cwd
    assert initialized.call_args.kwargs["project"] == "parallax-gemini-2026"
    assert initialized.call_args.kwargs["location"] == "us-central1"
    config = created.call_args.kwargs
    assert config["min_instances"] == 0
    assert config["max_instances"] == 1
    assert config["env_vars"]["PARALLAX_URL"] == "https://parallax.invalid"
    assert all("==" in item for item in config["requirements"])


def test_deployment_rejects_missing_url_before_sdk_initialization(monkeypatch):
    monkeypatch.delenv("PARALLAX_URL", raising=False)
    initialize = Mock()
    monkeypatch.setattr(vertexai, "init", initialize)
    args = deploy.parser().parse_args(
        [
            "--staging-bucket",
            "gs://synthetic-staging",
            "--service-account",
            "supervisor@parallax-gemini-2026.iam.gserviceaccount.com",
        ]
    )
    with pytest.raises(ValueError):
        deploy.deploy(args)
    initialize.assert_not_called()


def test_registration_matches_documented_rest_body_and_parent():
    session = Mock()
    session.post.return_value.json.return_value = {"name": "synthetic-registration"}
    args = register.parser().parse_args(
        [
            "--app-id",
            "existing-app",
            "--reasoning-engine",
            ENGINE,
        ]
    )
    assert register.execute(args, session) == {"name": "synthetic-registration"}
    url = session.post.call_args.args[0]
    assert url == (
        "https://global-discoveryengine.googleapis.com/v1alpha/projects/parallax-gemini-2026"
        "/locations/global/collections/default_collection/engines/existing-app"
        "/assistants/default_assistant/agents"
    )
    body = session.post.call_args.kwargs["json"]
    assert body["displayName"] == "Parallax supervisor"
    assert body["adkAgentDefinition"] == {"provisionedReasoningEngine": {"reasoningEngine": ENGINE}}
    assert "closure" in body["description"]
    assert "authorizationConfig" not in body
    assert session.post.call_args.kwargs["timeout"] == 10


def test_registration_list_paginates_and_delete_uses_registration_id():
    session = Mock()
    session.get.side_effect = [
        SimpleNamespace(
            raise_for_status=lambda: None,
            json=lambda: {"agents": [{"name": "first"}], "nextPageToken": "second"},
        ),
        SimpleNamespace(raise_for_status=lambda: None, json=lambda: {"agents": [{"name": "last"}]}),
    ]
    args = register.parser().parse_args(
        ["--engine-id", "existing-app", "--location", "us", "--list"]
    )
    assert len(register.execute(args, session)["agents"]) == 2
    assert session.get.call_args.kwargs["params"] == {"pageToken": "second"}
    args = register.parser().parse_args(
        ["--app-id", "existing-app", "--delete", "registered-agent"]
    )
    session.delete.return_value.json.return_value = {"done": True}
    assert register.execute(args, session) == {"done": True}
    assert session.delete.call_args.args[0].endswith("/agents/registered-agent")
    session.post.assert_not_called()


@pytest.mark.parametrize("location,region", [("us", "europe-west1"), ("eu", "us-central1")])
def test_registration_rejects_incompatible_regions(location, region):
    with pytest.raises(ValueError, match="incompatible"):
        register.registration_body(ENGINE.replace("us-central1", region), "Parallax", location)


def test_registration_rejects_paths_as_ids():
    with pytest.raises(ValueError):
        register.collection_url("parallax-gemini-2026", "global", "../other")


def test_agent_root_has_all_seven_parseable_tool_schemas():
    from google.adk.tools import FunctionTool

    schemas = {
        FunctionTool(tool)._get_declaration().name: FunctionTool(tool)._get_declaration()
        for tool in root_agent.tools
    }
    assert set(schemas) == {
        "list_jobs",
        "get_job",
        "explain_hold",
        "approve_closure",
        "return_job",
        "change_expected_asset",
        "shift_handover",
    }
    assert "tool_context" not in json.dumps(schemas["approve_closure"].model_dump(), default=str)
