"""Validated interaction answers and durable classroom tools."""

import copy, math, json
from datetime import datetime, timezone
from .domain import DomainError
from .models import Board, Participant, uid


def answer_checked(d, answer):
    if not isinstance(answer, dict):
        raise DomainError("INVALID_ANSWER")
    kind = d.get("type", "choice")
    count = len(d.get("options", []))

    def indices(values):
        return (
            isinstance(values, list)
            and bool(values)
            and len(set(values)) == len(values)
            and all(type(v) is int and 0 <= v < count for v in values)
        )

    if kind == "choice":
        if d.get("multiple"):
            values = answer.get("options")
            if not indices(values) or not d.get("minSelections", 1) <= len(values) <= (
                d.get("maxSelections") or count
            ):
                raise DomainError("INVALID_ANSWER")
            return {"options": sorted(values)}
        value = answer.get("option")
        if type(value) is not int or not 0 <= value < count:
            raise DomainError("INVALID_ANSWER")
        return {"option": value}
    if kind == "ranking":
        values = answer.get("ranking")
        if not indices(values) or len(values) != count:
            raise DomainError("INVALID_ANSWER")
        return {"ranking": values}
    if kind == "rating":
        value = answer.get("value")
        if type(value) is not int or not d.get("minimum", 1) <= value <= d.get(
            "maximum", 5
        ):
            raise DomainError("INVALID_ANSWER")
        return {"value": value}
    text = answer.get("text")
    maximum = 80 if kind == "word_cloud" else 4000
    if not isinstance(text, str) or not text.strip() or len(text) > maximum:
        raise DomainError("INVALID_ANSWER")
    return {"text": text.strip()}


def aggregate(d, answers):
    kind = d.get("type", "choice")
    result = {"total": len(answers)}
    if kind == "choice":
        counts = [0] * len(d["options"])
        for answer in answers:
            for index in answer.get("options", [answer.get("option")]):
                counts[index] += 1
        result["counts"] = counts
    elif kind == "ranking":
        scores = [0] * len(d["options"])
        for answer in answers:
            for rank, index in enumerate(answer["ranking"]):
                scores[index] += len(scores) - rank
        result["scores"] = scores
    elif kind == "rating":
        values = [a["value"] for a in answers]
        result.update(
            average=sum(values) / len(values) if values else None,
            counts=[values.count(i) for i in range(d["minimum"], d["maximum"] + 1)],
        )
    elif kind == "word_cloud":
        words = {}
        for answer in answers:
            word = answer["text"].casefold()
            words[word] = words.get(word, 0) + 1
        result["words"] = words
    else:
        result["texts"] = [a["text"] for a in answers]
    return result


def activity_command(db, room, state, role, pid, typ, payload):
    if typ == "qa.configure":
        board = db.get(Board, payload.get("boardId"))
        if not board or board.session_id != room.id:
            raise DomainError("NOT_FOUND", 404)
        if "isOpen" in payload:
            board.is_open = bool(payload["isOpen"])
        if "moderation" in payload:
            board.moderation = bool(payload["moderation"])
        return
    if typ.startswith("chat."):
        chat = state.setdefault("chat", {"enabled": False, "messages": []})
        if typ == "chat.configure":
            chat["enabled"] = bool(payload.get("enabled"))
            return
        if not chat["enabled"]:
            raise DomainError("CHAT_CLOSED", 409)
        text = payload.get("text")
        if not isinstance(text, str) or not text.strip() or len(text) > 2000:
            raise DomainError("INVALID_TEXT")
        now = datetime.now(timezone.utc)
        from .main import throttle

        throttle(("chat", room.id, pid), 10, 30)
        participant = db.get(Participant, pid) if role == "audience" else None
        name = (
            "講師"
            if role == "host"
            else (participant.nickname if room.identity_mode == "nickname" else "匿名")
        )
        chat["messages"] = (
            chat["messages"]
            + [
                {
                    "id": uid(),
                    "name": name,
                    "role": role,
                    "text": text.strip(),
                    "at": now.isoformat(),
                }
            ]
        )[-500:]
        return
    drawings = state.setdefault("drawings", {})
    if typ == "drawing.create":
        if len(drawings) >= 30:
            raise DomainError("BOARD_LIMIT")
        slide_id = payload.get("slideId")
        if slide_id and (
            not room.manifest
            or not any(s["id"] == slide_id for s in room.manifest["slides"])
        ):
            raise DomainError("INVALID_SLIDE")
        bid = payload.get("boardId", uid())
        if not isinstance(bid, str) or len(bid) > 100 or bid in drawings:
            raise DomainError("INVALID_BOARD_ID")
        drawings[bid] = {
            "id": bid,
            "title": str(payload.get("title", "白板"))[:200],
            "slideId": slide_id,
            "revealStep": state["presentation"]["revealStep"]
            if slide_id and state.get("presentation", {}).get("slideId") == slide_id
            else 0,
            "strokes": [],
            "history": [],
            "redo": [],
        }
        return
    board = drawings.get(payload.get("boardId"))
    if not board:
        raise DomainError("NOT_FOUND", 404)
    if typ in ["drawing.undo", "drawing.redo"]:
        source = board["history"] if typ == "drawing.undo" else board["redo"]
        if not source or source[-1]["owner"] != pid:
            raise DomainError("NO_OWN_OPERATION", 409)
        entry = source.pop()
        if entry["kind"] == "clear":
            board["strokes"] = (
                copy.deepcopy(entry["before"]) if typ == "drawing.undo" else []
            )
        elif typ == "drawing.undo":
            board["strokes"] = [
                s for s in board["strokes"] if s["id"] != entry["stroke"]["id"]
            ]
        else:
            board["strokes"].append(copy.deepcopy(entry["stroke"]))
        (board["redo"] if typ == "drawing.undo" else board["history"]).append(entry)
        return
    if typ == "drawing.clear":
        entry = {
            "id": uid(),
            "owner": pid,
            "kind": "clear",
            "before": copy.deepcopy(board["strokes"]),
        }
        board["strokes"] = []
    else:
        points = payload.get("points")
        width = payload.get("width", 4)
        color = payload.get("color", "#153b2c")
        if (
            not isinstance(points, list)
            or not 2 <= len(points) <= 500
            or any(
                not isinstance(p, list)
                or len(p) != 2
                or any(
                    type(v) not in [int, float]
                    or not math.isfinite(v)
                    or not 0 <= v <= 1
                    for v in p
                )
                for p in points
            )
        ):
            raise DomainError("INVALID_STROKE")
        if (
            type(width) not in [int, float]
            or not 1 <= width <= 40
            or not isinstance(color, str)
            or len(color) != 7
            or color[0] != "#"
            or any(c not in "0123456789abcdefABCDEF" for c in color[1:])
        ):
            raise DomainError("INVALID_STROKE")
        if len(board["strokes"]) >= 500:
            raise DomainError("STROKE_LIMIT")
        stroke = {"id": uid(), "points": points, "color": color, "width": width}
        board["strokes"].append(stroke)
        entry = {
            "id": uid(),
            "owner": pid,
            "kind": "add",
            "stroke": copy.deepcopy(stroke),
        }
    board["history"] = (board["history"] + [entry])[-30:]
    board["redo"] = []
    while (
        len(board["history"]) > 1
        and len(json.dumps(board["history"])) > 2 * 1024 * 1024
    ):
        board["history"].pop(0)


def public_tools(state):
    state = copy.deepcopy(state)
    for board in state.get("drawings", {}).values():
        board.pop("history", None)
        board.pop("redo", None)
    return state
