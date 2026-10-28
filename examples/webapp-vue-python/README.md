# asset-web（夹具：Vue3 前端 + FastAPI 后端）

AI 开发平台的栈无关验证夹具之二：非 React、非 Java 的前后端项目。
- fe/：Vue3 + Vite + vant，组件在 src/components，公共方法在 src/common/format.ts，HTTP 出站统一走 src/api/http.ts
- be/：FastAPI，统一信封 app/common/envelope.py，主数据/通知接线在 app/clients/
