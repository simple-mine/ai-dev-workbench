"""主数据中心接线客户端：单位/字典等主数据只允许从这里取，本地禁止建副本表。"""
import os

import httpx

_BASE = os.getenv("MASTER_DATA_BASE_URL", "http://mdm.example.com")
_APP_KEY = os.getenv("MASTER_DATA_APP_KEY", "")


def _headers() -> dict:
    return {"x-app-key": _APP_KEY}


def get_org(org_code: str) -> dict:
    """查单位主数据：GET /api/v1/orgs/{orgCode}"""
    resp = httpx.get(f"{_BASE}/api/v1/orgs/{org_code}", headers=_headers(), timeout=10)
    resp.raise_for_status()
    return resp.json()


def list_dict_entries(dict_type: str) -> list:
    """查字典项：GET /api/v1/dicts/{dictType}/entries"""
    resp = httpx.get(
        f"{_BASE}/api/v1/dicts/{dict_type}/entries", headers=_headers(), timeout=10
    )
    resp.raise_for_status()
    return resp.json().get("data", [])
