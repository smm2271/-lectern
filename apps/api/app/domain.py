from datetime import datetime, timezone
from pydantic import BaseModel, Field, ConfigDict
from typing import Literal


class Slide(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=100)
    revealSteps: int = Field(ge=0, le=1000)


class Manifest(BaseModel):
    schemaVersion: Literal[1] = 1
    id: str
    revision: str
    slides: list[Slide] = Field(min_length=1, max_length=1000)
    capabilities: dict[str, bool]

    def checked(self):
        if len({s.id for s in self.slides}) != len(self.slides):
            raise ValueError("DUPLICATE_SLIDE")
        return self.model_dump()


class CreateClassroom(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    identityMode: Literal["anonymous", "nickname"] = "anonymous"
    manifest: Manifest | None = None


class Login(BaseModel):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=256)


class Join(BaseModel):
    code: str = Field(min_length=1, max_length=10)
    nickname: str | None = Field(default=None, max_length=40)


class PollDefinition(BaseModel):
    prompt: str = Field(min_length=1, max_length=2000)
    options: list[str] = Field(min_length=2, max_length=20)
    visibility: Literal["live", "after_close", "manual", "never"] = "live"
    correctAnswer: int | None = Field(default=None, ge=0)
    explanation: str | None = Field(default=None, max_length=4000)
    timeLimit: int | None = Field(default=None, ge=1, le=7200)


class DomainError(Exception):
    def __init__(self, code, status=400):
        self.code = code
        self.status = status


def navigation(manifest, state, intent):
    slides = manifest["slides"]
    index = next((i for i, s in enumerate(slides) if s["id"] == state["slideId"]), None)
    if index is None:
        raise DomainError("INVALID_SLIDE")
    if intent["type"] == "goto":
        slide = next((s for s in slides if s["id"] == intent.get("slideId")), None)
        step = intent.get("revealStep", 0)
        if (
            not slide
            or isinstance(step, bool)
            or not isinstance(step, int)
            or not 0 <= step <= slide["revealSteps"]
        ):
            raise DomainError("INVALID_POSITION")
        return {"slideId": slide["id"], "revealStep": step}
    if intent["type"] == "next":
        if state["revealStep"] < slides[index]["revealSteps"]:
            return {**state, "revealStep": state["revealStep"] + 1}
        if index + 1 < len(slides):
            return {"slideId": slides[index + 1]["id"], "revealStep": 0}
    elif intent["type"] == "previous":
        if state["revealStep"] > 0:
            return {**state, "revealStep": state["revealStep"] - 1}
        if index > 0:
            return {
                "slideId": slides[index - 1]["id"],
                "revealStep": slides[index - 1]["revealSteps"],
            }
    else:
        raise DomainError("INVALID_COMMAND")
    return state


def initial_state(id, manifest):
    return {
        "schemaVersion": 1,
        "sessionId": id,
        "version": 0,
        "status": "live",
        "presentation": {"slideId": manifest["slides"][0]["id"], "revealStep": 0}
        if manifest
        else None,
        "navigationPolicy": "LOCKED",
        "tools": {"offered": [], "forced": None},
        "timer": {"status": "idle", "deadlineAt": None, "remainingMs": 0},
    }


def effective_timer(timer):
    timer = timer.copy()
    if timer["status"] == "running" and timer["deadlineAt"]:
        remaining = max(
            0,
            int(
                (
                    datetime.fromisoformat(timer["deadlineAt"])
                    - datetime.now(timezone.utc)
                ).total_seconds()
                * 1000
            ),
        )
        timer["remainingMs"] = remaining
        if remaining == 0:
            timer["status"] = "finished"
    return timer


class CommandEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    protocol: int = Field(strict=True, ge=1, le=1)
    commandId: str = Field(min_length=1, max_length=100)
    type: Literal[
        "presentation.next",
        "presentation.previous",
        "presentation.goto",
        "presentation.set_policy",
        "session.end",
        "timer.start",
        "timer.pause",
        "timer.resume",
        "timer.reset",
        "tool.offer",
        "tool.force",
        "tool.close",
        "question.open",
        "question.close",
        "question.reveal",
        "response.submit",
        "qa.submit",
        "qa.vote",
        "qa.moderate",
        "qa.highlight",
    ]
    sessionId: str | None = None
    baseVersion: int | None = Field(default=None, strict=True, ge=0)
    payload: dict = Field(default_factory=dict)
