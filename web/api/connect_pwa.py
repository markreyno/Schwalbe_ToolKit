import json
import ssl
import urllib.error
import urllib.request

HUB_URL = "https://127.0.0.1:48734/api/hub"
HUB_TIMEOUT_SECONDS = 12
_SSL = ssl._create_unverified_context()

UNAVAILABLE = {
    "desktopAvailable": False,
    "running": False,
    "port": 0,
    "error": "Start the Schwalbe ToolKit desktop app on this computer to show Connect PWA.",
    "addresses": [],
    "useTailscale": False,
    "tailscale": {"available": False},
    "phoneTls": None,
    "qrUrl": "",
    "qr": "",
    "devices": [],
    "reachability": {"freight": False, "palletvision": False},
    "manualAddress": "",
}


class HubRequestError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def fetch_hub(action: str = "status", data: dict | None = None) -> dict:
    payload = None if action == "status" and data is None else json.dumps({"action": action, "data": data or {}}).encode()
    request = urllib.request.Request(
        HUB_URL,
        data=payload,
        method="POST" if payload is not None else "GET",
        headers={"Accept": "application/json", **({"Content-Type": "application/json"} if payload is not None else {})},
    )
    try:
        with urllib.request.urlopen(request, context=_SSL, timeout=HUB_TIMEOUT_SECONDS) as response:
            body = json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        message = "Connect PWA could not complete that request."
        try:
            parsed = json.loads(exc.read().decode())
            if isinstance(parsed, dict) and isinstance(parsed.get("error"), str):
                message = parsed["error"]
        except Exception:
            pass
        if exc.code == 404:
            state = dict(UNAVAILABLE)
            state["error"] = "Restart the Schwalbe ToolKit desktop app so the website can read Connect PWA."
            if action != "status":
                raise HubRequestError(state["error"], 503) from None
            return state
        raise HubRequestError(message, 400 if exc.code < 500 else 503) from None
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        if action != "status":
            raise HubRequestError(UNAVAILABLE["error"], 503) from None
        return dict(UNAVAILABLE)
    if not isinstance(body, dict):
        return dict(UNAVAILABLE)
    body["desktopAvailable"] = True
    return body


def fetch_overview():
    try:
        with urllib.request.urlopen(HUB_URL + "/overview", context=_SSL, timeout=1.5) as response:
            data = json.loads(response.read(1024))
        keys = ("photos", "frames", "cpu", "disk")
        if isinstance(data, dict) and all(data.get(key) is None or type(data[key]) is int for key in keys):
            return {key: data.get(key) for key in keys}
    except (ValueError, OSError):
        pass
    return None
