# Vue 3 前端接管边界与接口约定

本文档用于规范即将新建的 **Vue 3 前端（`app/web/`）** 与现有 Electron 宿主 / Core 后端之间的清晰边界，确保你在重写前端时不再受遗留 `app/ui/` 和后端历史债务拖累。

---

## 1. 新旧前端隔离与平滑切换策略

- **遗留 `app/ui/` 进入维护冻结态**：只做必要回归保活，不再投入新功能开发。
- **新前端独立建在 `app/web/`**：采用 `Vue 3 + TypeScript + Vite + Pinia`（多页面入口同时承载主工作台 `index.html` 与透明桌宠 `pet.html`）。
- **编译产物隔离**：`app/web/dist/` 作为生产态渲染资源；过渡期通过环境变量或配置在 `app/desktop/window-shell.mjs` 中切换加载 `app/web/` 与 `app/ui/`，待 Vue 3 功能覆盖完毕后一次性移除 `app/ui/`。

---

## 2. 宿主加载与 CSP 安全约定（对应 `HOST-01`）

为了不破坏 CoNest 最核心的渲染层零权限边界，开发态与生产态必须严格区分：

| 维度 | 开发态（`CONEST_WEB_DEV_URL` 已设置） | 生产态（默认） |
| :--- | :--- | :--- |
| **加载来源** | 仅允许 `http://127.0.0.1:<port>` 或 `http://localhost:<port>`（拒绝任何远程主机） | 本地 `app/web/dist/index.html`（或过渡期 `app/ui/index.html`） |
| **Electron 安全配置** | `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false` | 同左（永不放宽） |
| **CSP 策略** | 仅对本地 Vite 端口放行 HMR WebSocket 与模块脚本 | 严格 `default-src 'self'; script-src 'self'; connect-src 'none'` |
| **导航与弹窗拦截** | 拦截非允许来源的 `will-navigate` 与 `setWindowOpenHandler` | 严禁任何外链跳转与新窗口逃逸 |

---

## 3. 前后端 IPC 通信契约（对应 `IPC-01` & `MODEL-01`）

### 3.1 告别裸字符串，按业务域暴露类型化客户端
当前 `app/desktop/preload.cjs` 只暴露了无类型的 `window.studio.invoke(action, args)`。Stage 1 完成后，将提供统一生成的 `studio-api.d.ts`（并可按域封装客户端调用），涵盖核心业务域：

- `chat`：会话、历史、统一回合提交（含流式订阅）、撤回与修复、记忆候选
- `roles`：角色 CRUD、人设版本与授权核对
- `memory`：记忆书架、溯源查看、受众与撤回账本状态、导出
- `family`：客厅、同住状态、共同活动
- `story`：故事工坊、续写草案与版本
- `home`：离家/回家、主动联系、插件管理
- `social`：群聊模拟、QQ 接入状态（可选能力）
- `study`：网页学习、阅读计划、学习草稿、B 站分镜与反馈（可选能力）
- `runtime`：模型配置与连通性测试、安全模式、备份/恢复、任务状态、可用适配器能力清单

### 3.2 流式回复事件通道（供 Vue 聊天气泡打字机渲染）
- 保持原有单向命令调用返回 `{ ok: true, value } | { ok: false, code?, error }`。
- 流式增量通过单独的只读事件订阅通道推送（如 `window.studio.onTurnEvent(cb)`，返回 `unsubscribe` 函数）：
  - `turn:start`（`{ turnId, roleId, room }`）
  - `turn:delta`（`{ turnId, text }`）
  - `turn:done`（`{ turnId, message }` — **仅以最终落盘核对后的 `message` 为准**，确保撤回/原子落盘不变量不被破坏）
  - `turn:error`（`{ turnId, code, error }` — 透传真实可读错误原因）

### 3.3 能力探测驱动界面显隐（Feature Capabilities）
前端启动后优先调用一次 `runtime.capabilities`（或初始化快照），根据后端返回的启用能力列表渲染侧边栏与模块入口：
- 若某可选业务（如 `bili` / `qq-onebot` / `groups`）未启用，或某外部适配器（`recall` / `voice` / `world`）未安装，Vue 界面直接优雅隐藏或显示“未启用”，**绝不在前端写死 `isReviewMode` / `isFriendComplete` 等历史版本判断**。

---

## 4. 桌宠多入口约定（对应 `CONSOL-04`）

- `app/web/` 通过 Vite 多入口构建出极轻量的 `pet.html`（无主界面重依赖）。
- `app/desktop/pets.mjs` 创建透明无边框 Electron 窗口加载 `pet.html`，通过同一套受限 `preload` 只订阅桌宠状态与动作事件。
- 该页面验证通过后，即可整体下线 `native-companion/`（Python/Win32 桌宠）和第三方 `coop-motion-window.mjs`。
