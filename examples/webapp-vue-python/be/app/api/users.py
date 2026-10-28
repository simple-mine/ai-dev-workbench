"""用户管理接口：信封/分页必须走 app/common，主数据必须走 app/clients/master_data。"""
from fastapi import APIRouter

from app.clients.master_data import get_org
from app.common.envelope import fail, ok
from app.common.paging import offset, parse_paging

router = APIRouter(tags=["users"])

_DB: list[dict] = [
    {"id": "u001", "name": "张三", "orgCode": "134001", "status": "active"},
    {"id": "u002", "name": "李四", "orgCode": "134002", "status": "frozen"},
]


@router.get("/users")
def list_users(keyword: str = "", page: str = "1", size: str = "20") -> dict:
    p, s = parse_paging(page, size)
    rows = [u for u in _DB if keyword in u["name"]] if keyword else list(_DB)
    window = rows[offset(p, s) : offset(p, s) + s]
    enriched = []
    for u in window:
        org = get_org(u["orgCode"])
        enriched.append({**u, "orgName": org.get("data", {}).get("name", "")})
    return ok({"rows": enriched, "total": len(rows)})


@router.post("/users/{user_id}/freeze")
def freeze_user(user_id: str) -> dict:
    for u in _DB:
        if u["id"] == user_id:
            u["status"] = "frozen"
            return ok()
    return fail(40401, "用户不存在")
