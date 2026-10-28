"""资产管理系统后端入口：FastAPI 应用装配。"""
import os

from fastapi import FastAPI

from app.api.users import router as users_router
from app.common.envelope import ok, fail

app = FastAPI(title="asset-be", version="0.3.0")
app.include_router(users_router, prefix="/api/v1")


@app.get("/api/health")
def health() -> dict:
    return ok({"status": "up", "ver": os.getenv("APP_VERSION", "dev")})


@app.get("/api/env-check")
def env_check() -> dict:
    """演示环境变量读取（不要在真实接口暴露敏感键）"""
    missing = [k for k in ("NOTIFY_BASE_URL", "MASTER_DATA_BASE_URL") if not os.getenv(k)]
    if missing:
        return fail(50001, f"未配置: {','.join(missing)}")
    return ok({})
