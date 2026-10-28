"""统一响应信封：所有接口必须经 ok()/fail() 返回，禁止裸返回业务对象。"""
from typing import Any


def ok(data: Any = None, message: str = "ok") -> dict:
    return {"code": 0, "message": message, "data": data}


def fail(code: int, message: str) -> dict:
    """code 必须取自 docs/错误码登记表.md，禁止随手编新码。"""
    return {"code": code, "message": message, "data": None}
