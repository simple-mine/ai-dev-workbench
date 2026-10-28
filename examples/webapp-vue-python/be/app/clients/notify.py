"""通知中心接线客户端：所有出站通知必须经本模块，禁止在业务代码里直连。

接线约定：POST {NOTIFY_BASE_URL}/openapi/v3/message/send
鉴权：Authorization: Bearer {NOTIFY_TOKEN}；幂等头 x-request-id
"""
import hashlib
import hmac
import os
import time

import httpx

_BASE = os.getenv("NOTIFY_BASE_URL", "http://notify-mid.example.com")


def _sign(ts: str) -> str:
    secret = os.getenv("NOTIFY_APP_SECRET", "")
    return hmac.new(secret.encode(), ts.encode(), hashlib.sha256).hexdigest()


def send_message(user_id: str, title: str, content: str) -> dict:
    ts = str(int(time.time()))
    resp = httpx.post(
        f"{_BASE}/openapi/v3/message/send",
        json={"userId": user_id, "title": title, "content": content},
        headers={
            "Authorization": f"Bearer {os.getenv('NOTIFY_TOKEN', '')}",
            "x-timestamp": ts,
            "x-sign": _sign(ts),
            "x-request-id": f"{user_id}-{ts}",
        },
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()


def query_message(msg_id: str) -> dict:
    """查询通知送达状态：GET {NOTIFY_BASE_URL}/openapi/v3/message/{msg_id}"""
    resp = httpx.get(
        f"{_BASE}/openapi/v3/message/{msg_id}",
        headers={"Authorization": f"Bearer {os.getenv('NOTIFY_TOKEN', '')}"},
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()
