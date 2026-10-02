"""檢查協定 Schema 是否與後端型別一致。"""

import json, sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "apps/api"))
from app.domain import CommandEnvelope

expected = json.loads((root / "packages/contracts/protocol-v1.schema.json").read_text())
assert expected == CommandEnvelope.model_json_schema(), "協定 Schema 已過期，請重新產生"
print("Protocol schema matches API types")
