#!/usr/bin/env python3
"""Qoder Cloud Agents 最小可用性探测 v2。
只依赖 Python 标准库。自动探测可用模型，不写死模型名。

用法：
  export QODER_API_BASE_URL="https://api.qoder.com.cn"
  export QODER_ACCESS_TOKEN="你的PAT"
  python cloud_probe.py

可选：export QODER_MODEL="模型名"  （已知模型时直接指定，跳过自动探测）
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = os.environ.get("QODER_API_BASE_URL", "https://api.qoder.com.cn").rstrip("/")
TOKEN = os.environ.get("QODER_ACCESS_TOKEN", "").strip()
FORCE_MODEL = os.environ.get("QODER_MODEL", "").strip()
API = BASE + "/api/v1/cloud"


def call(method, path, body=None, strict=True):
    url = API + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": "Bearer " + TOKEN,
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:600]
        if strict:
            print(f"  [FAIL] {method} {path} -> HTTP {e.code}")
            print(f"         {detail}")
            raise SystemExit(1)
        return {"__error__": e.code, "__detail__": detail}
    except urllib.error.URLError as e:
        if strict:
            print(f"  [FAIL] 网络错误：{e.reason}")
            raise SystemExit(1)
        return {"__error__": "network", "__detail__": str(e.reason)}


def pick_model():
    if FORCE_MODEL:
        print(f"  使用环境变量指定：{FORCE_MODEL}")
        return FORCE_MODEL

    for path in ("/models", "/model/list", "/models/available"):
        r = call("GET", path, strict=False)
        if "__error__" in r:
            continue
        data = r.get("data") or r.get("models") or []
        if isinstance(data, list) and data:
            ids = []
            for m in data:
                if isinstance(m, str):
                    ids.append(m)
                elif isinstance(m, dict):
                    mid = m.get("id") or m.get("name") or m.get("model")
                    if mid:
                        ids.append(mid)
            if ids:
                print(f"  端点 {path} 返回 {len(ids)} 个模型")
                for x in ids[:10]:
                    print(f"    - {x}")
                return ids[0]

    print("  自动探测失败，需要手动指定模型名。")
    print("  做法：在 Qoder 控制台查看 Cloud Agents 可用模型，然后执行：")
    print('    export QODER_MODEL="模型名"')
    print("  再重跑本脚本。")
    raise SystemExit(2)


def main():
    if not TOKEN:
        print("未设置 QODER_ACCESS_TOKEN")
        sys.exit(1)

    print(f"API：{API}\n")

    print("[1/5] 云端环境")
    envs = call("GET", "/environments").get("data", [])
    if envs:
        env_id = envs[0]["id"]
        print(f"  复用已有环境：{env_id}")
    else:
        env_id = call("POST", "/environments", {"name": "default"})["id"]
        print(f"  新建环境：{env_id}")

    print("[2/5] 可用模型")
    model = pick_model()

    print("[3/5] 创建 Agent")
    agent = call(
        "POST",
        "/agents",
        {
            "name": "minus3-probe",
            "model": model,
            "system": "你是探测助手，只按指令返回极简结果，不要多余解释。",
            "tools": [{"type": "agent_toolset_20260401", "enabled_tools": ["Bash"]}],
        },
    )
    agent_id = agent.get("id")
    if not agent_id:
        print(f"  返回异常：{json.dumps(agent, ensure_ascii=False)[:400]}")
        sys.exit(1)
    print(f"  Agent：{agent_id}")

    print("[4/5] 创建 Session 并发送消息")
    sess = call("POST", "/sessions", {"agent": agent_id, "environment_id": env_id})
    sid = sess.get("id")
    print(f"  Session：{sid}  状态={sess.get('status')}")
    call(
        "POST",
        f"/sessions/{sid}/events",
        {
            "events": [
                {
                    "type": "user.message",
                    "content": [{"type": "text", "text": "只回复四个字符：OK01"}],
                }
            ]
        },
    )
    print("  消息已发送")

    print("[5/5] 等待回复（最多 120 秒）")
    deadline = time.time() + 120
    texts = []
    while time.time() < deadline:
        time.sleep(5)
        r = call("GET", f"/sessions/{sid}/events?order=desc&limit=30", strict=False)
        if "__error__" in r:
            continue
        for ev in r.get("data", []):
            if ev.get("type") == "agent.message":
                for part in ev.get("content", []):
                    t = part.get("text")
                    if t and t not in texts:
                        texts.append(t)
        if texts:
            break

    print()
    if texts:
        print("=" * 52)
        print("链路可用。Agent 回复：")
        for t in texts:
            print("  " + t.strip()[:300])
        print("=" * 52)
        print(f"记录：model={model}")
        print(f"      env={env_id}")
        print(f"      agent={agent_id}")
        print(f"      session={sid}")
    else:
        print("超时未收到 agent.message。可能模型排队，或 Agent 未执行。")
        print(f"session={sid}，去控制台看它的状态。")


if __name__ == "__main__":
    main()
