import json, os, urllib.parse, urllib.request

URL = os.environ.get("METOKEN_URL", "http://127.0.0.1:4318")
FAIL_CLOSED = os.environ.get("METOKEN_FAIL_CLOSED") == "1"

def _call(path, data=None):
    req = urllib.request.Request(URL + path, data and json.dumps(data).encode(), {"content-type": "application/json", "x-metoken-token": os.environ.get("METOKEN_TOKEN", "")})
    with urllib.request.urlopen(req, timeout=1) as res:
        return json.load(res)

def report(session_id="", model="", usage=None, api_duration=0, **_):
    if not usage:
        return
    try:
        _call("/v1/usage", {"tool": "hermes", "session": session_id, "model": model,
              "input": usage.get("input_tokens"), "output": usage.get("output_tokens"),
              "cacheRead": usage.get("cache_read_tokens"), "cacheWrite": usage.get("cache_write_tokens"),
              "ms": (api_duration or 0) * 1000})
    except Exception as err:
        print(f"metoken: no se pudo reportar ({err})")

def guard(session_id="", **_):
    try:
        r = _call("/v1/check?" + urllib.parse.urlencode({"tool": "hermes", "session": session_id}))
    except Exception:
        return {"action": "block", "message": "metoken no responde"} if FAIL_CLOSED else None
    if not r["allowed"]:
        return {"action": "block", "message": "Límite de consumo: " + "; ".join(a["message"] for a in r["alerts"] if a["block"])}

def register(ctx):
    ctx.register_hook("post_api_request", report)
    ctx.register_hook("pre_tool_call", guard)
