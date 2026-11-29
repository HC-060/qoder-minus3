import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator, ValidationError

from .result import compute_result


_SCHEMAS = Path(__file__).resolve().parents[2] / "contracts" / "v0.1" / "schemas"


def _validate(name: str, instance: object) -> None:
    schema = json.loads((_SCHEMAS / f"{name}.schema.json").read_text(encoding="utf-8"))
    try:
        Draft202012Validator(schema).validate(instance)
    except ValidationError as error:
        path = "/".join(map(str, error.absolute_path))
        raise ValueError(f"{name}/{path} 未通过 v0.1 契约校验（{error.validator}）。") from None


def main() -> int:
    try:
        request = json.load(sys.stdin.buffer)
        if not isinstance(request, dict):
            raise ValueError("计算请求须为 JSON 对象。")
        _validate("scene", request["scene"])
        if request.get("weather_series") is not None:
            _validate("weather-series", request["weather_series"])
        result = compute_result(**request)
        _validate("result", result)
        payload = json.dumps(result, ensure_ascii=False, allow_nan=False)
    except (KeyError, TypeError, ValueError, OverflowError) as error:
        sys.stderr.buffer.write(f"B02 计算失败。{error}\n".encode("utf-8"))
        return 2
    sys.stdout.buffer.write((payload + "\n").encode("utf-8"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
