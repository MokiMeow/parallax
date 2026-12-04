"""Exercise real ADK tool dispatch and persistent session deltas, with no model API."""

from collections.abc import AsyncGenerator

from google.adk.agents import Agent
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types

from parallax_supervisor.tools import PENDING_KEY


class ScriptedModel(BaseLlm):
    model: str = "offline-script"

    async def generate_content_async(
        self,
        llm_request: LlmRequest,
        stream: bool = False,
    ) -> AsyncGenerator[LlmResponse, None]:
        last = llm_request.contents[-1]
        if last.role == "user" and any(part.text is not None for part in last.parts):
            yield LlmResponse(
                content=types.Content(
                    role="model",
                    parts=[
                        types.Part(
                            function_call=types.FunctionCall(
                                name="approve_closure",
                                args={"order_id": "WO-1042", "confirm": True},
                            )
                        ),
                    ],
                )
            )
        else:
            yield LlmResponse(
                content=types.Content(role="model", parts=[types.Part(text="Review")])
            )


async def test_real_adk_runner_persists_preview_and_checks_current_user_message(api):
    sessions = InMemorySessionService()
    agent = Agent(
        name="offline_supervisor",
        model=ScriptedModel(),
        instruction="Exercise the tools",
        tools=[api.tools.approve_closure],
    )
    runner = Runner(agent=agent, app_name="offline_supervisor", session_service=sessions)
    await sessions.create_session(
        app_name="offline_supervisor", user_id="runner-supervisor", session_id="offline-session"
    )

    async def turn(text):
        return [
            event
            async for event in runner.run_async(
                user_id="runner-supervisor",
                session_id="offline-session",
                new_message=types.Content(role="user", parts=[types.Part(text=text)]),
            )
        ]

    try:
        await turn("Show me the closure evidence")
        assert not api.posts()
        session = await sessions.get_session(
            app_name="offline_supervisor", user_id="runner-supervisor", session_id="offline-session"
        )
        assert session.state[PENDING_KEY]["proposal"]["user"] == "runner-supervisor"
        await turn("do not approve")
        assert not api.posts()
        events = await turn("पुष्टि")
        assert len(api.posts()) == 1
        assert api.posts()[0].headers["X-Parallax-User"] == "runner-supervisor"
        assert any(
            part.function_response
            and part.function_response.response.get("receiptId") == "RC-synthetic"
            for event in events
            if event.content
            for part in (event.content.parts or [])
        )
        await turn("Show me the job")
        assert len(api.posts()) == 1
    finally:
        await runner.close()
