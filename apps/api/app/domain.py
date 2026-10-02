from datetime import datetime, timezone
from pydantic import BaseModel, Field, ConfigDict, model_validator, StrictInt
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
    presentationId: str | None = None
    revision: int | None = Field(default=None, ge=1)


class Login(BaseModel):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=256)


class Join(BaseModel):
    code: str = Field(min_length=1, max_length=10)
    nickname: str | None = Field(default=None, max_length=40)


class PollDefinition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["choice", "word_cloud", "rating", "open_text", "ranking"] = "choice"
    prompt: str = Field(min_length=1, max_length=2000)
    options: list[str] = Field(default_factory=list, max_length=20)
    multiple: bool = False
    minSelections: int = Field(default=1, ge=1, le=20)
    maxSelections: int | None = Field(default=None, ge=1, le=20)
    minimum: int = Field(default=1, ge=0, le=100)
    maximum: int = Field(default=5, ge=1, le=100)
    visibility: Literal["live", "after_close", "manual", "never"] = "live"
    correctAnswer: StrictInt | list[StrictInt] | None = None
    explanation: str | None = Field(default=None, max_length=4000)
    timeLimit: int | None = Field(default=None, ge=1, le=7200)

    @model_validator(mode="after")
    def validate_definition(self):
        if self.type in ["choice", "ranking"] and (
            len(self.options) < 2
            or len(set(self.options)) != len(self.options)
            or any(not x.strip() or len(x) > 500 for x in self.options)
        ):
            raise ValueError("INVALID_OPTIONS")
        if (
            self.type == "choice"
            and self.multiple
            and not self.minSelections
            <= (self.maxSelections or len(self.options))
            <= len(self.options)
        ):
            raise ValueError("INVALID_SELECTION_RANGE")
        if self.minimum >= self.maximum:
            raise ValueError("INVALID_RANGE")
        if self.correctAnswer is not None:
            values = (
                self.correctAnswer
                if isinstance(self.correctAnswer, list)
                else [self.correctAnswer]
            )
            if (
                self.type != "choice"
                or not values
                or len(set(values)) != len(values)
                or any(
                    isinstance(x, bool) or not 0 <= x < len(self.options)
                    for x in values
                )
                or (not self.multiple and len(values) != 1)
            ):
                raise ValueError("INVALID_CORRECT_ANSWER")
        return self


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
        "qa.configure",
        "drawing.create",
        "drawing.commit",
        "drawing.undo",
        "drawing.redo",
        "drawing.clear",
        "chat.configure",
        "chat.send",
    ]
    sessionId: str | None = None
    baseVersion: int | None = Field(default=None, strict=True, ge=0)
    payload: dict = Field(default_factory=dict)
