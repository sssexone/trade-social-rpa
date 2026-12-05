# Trade Social RPA — 外贸社媒 RPA 浏览器工作台 & WhatsApp 聚合客服

基于本地 Node.js + Playwright + Baileys + React 构建的纯浏览器版外贸社媒矩阵与私域客服系统。

## 核心功能
- **社媒 RPA 浏览器多开**：支持 TikTok / Facebook / Instagram / X 独立 Chrome Profile 持久化登录与代理隔离，一键读取私信、评论及帖子浏览量/互动数据。
- **WhatsApp 多号聚合客服**：支持 Baileys 协议扫码挂载多个 WhatsApp 账号，WebSocket 实时收发、双向自动翻译、客户标签与云端防丢跟进记录。
- **AI 客服知识库与自动接管**：兼容 OpenAI / DeepSeek 等标准接口，支持自定义人设 Prompt、产品知识库、沙盒演练与全自动接管/推荐回复。
- **子客服分配与防飞单**：管理员创建子客服账号并派单，子客服端所有接口强制执行客户手机号后端脱敏（防抓包飞单），管理员可一键关停。

## 环境要求
- Node.js `>= 24.0.0`（使用原生内置 `node:sqlite`）
- pnpm `>= 10`
- Google Chrome 浏览器

## 快速启动
```bash
pnpm install
pnpm build
pnpm start
```
启动后浏览器访问 `http://localhost:3456`。

- 默认管理员账号：`admin` / `admin123`
- 默认演示子客服：`agent01` / `123456`
