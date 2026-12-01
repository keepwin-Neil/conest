# CoNest (共栖) 分阶段重构与问题追踪清单

本清单将已定位的所有架构债、实现冗余、代码缺陷与工程缺口按**四个独立可验收阶段**固定下来。
执行规则见根目录 [AGENTS.md](../AGENTS.md)：**每次只推进 1–2 个明确条目，每完成一条跑完验证门禁并在此勾选更新。**

---

## Stage 1 — Vue 3 前端接口层与基础缺陷修复（低风险，优先打通前后端边界）

> **阶段目标**：不破坏任何现有功能与 962 个测试，先把前后端契约、Vite 宿主支持、模型流式与真实报错透传、CI/硬编码尾债全部修干净，让 Vue 3 前端可以随时平行开工。

- [ ] **IPC-01：建立统一 IPC Registry 并自动产出类型契约 `studio-api.d.ts`**
  - **现状问题**：`app/desktop/commands/` 内有 124 个命令，`app/desktop/main.mjs`、`review-main.mjs`、`review-policy.mjs` 又分散拦截数十个动作；`app/desktop/preload.cjs` 仅裸暴露 `window.studio.invoke(action, args)`，无单一动作清单和类型声明。
  - **落地动作**：在 `app/desktop/ipc/` 建统一注册与分发层，收口所有 `studio:command` 动作的元信息（所属域、权限模式、安全模式守卫、输入/输出类型），并生成 `app/desktop/ipc/studio-api.d.ts` 供 `app/web/`（Vue 3）直接引用。
  - **验收标准**：所有现有 IPC 动作 100% 兼容通过测试；`studio-api.d.ts` 与运行时注册表一致且有单测校验无漂移。

- [ ] **HOST-01：升级 `app/desktop/window-shell.mjs` 支持 Vite Dev HMR 与生产 `dist/` 加载**
  - **现状问题**：当前 `window-shell.mjs` 仅支持直接加载 `app/ui/index.html` 静态文件，无法接入 Vue 3 + Vite 开发热更新与构建产物。
  - **落地动作**：支持通过显式开发环境变量（仅限 `127.0.0.1` 本地端口）加载 Vite dev server，并仅在开发态按需放行 localhost HMR CSP；生产态严格加载 `app/web/dist/`（或过渡期回退 `app/ui/`），保持 `connect-src 'none'` 与零 Node 暴露。
  - **验收标准**：`window-shell` 单测覆盖 dev/prod CSP 差异、禁止非 localhost URL、生产态绝不放宽 CSP。

- [ ] **MODEL-01：修复 `app/core/model.mjs` 提交前吞错并增加可选流式输出通道**
  - **现状问题**：
    1. `app/core/model.mjs:86-96` 的 `catch {}` 把真实错误（`请先在设置里配置模型`、`远程模型请使用 HTTPS`、URL 非法、序列化异常）全部吞成泛化的 `模型请求在提交前未通过本地检查`。
    2. `app/core/model.mjs:79` 硬编码 `stream: false`，前端只能死等整段回复生成。
  - **落地动作**：保留 `ModelCallError('LOCAL_NOT_SUBMITTED', ...)` 错误码，同时透传真实可读原因；在 `complete()` 增加可选 `onDelta` SSE 流式解析通道（仍严格遵守取消信号、超时、重定向禁止与落盘前核对，未知结果不自动重试）。
  - **验收标准**：新增单测验证各类提交前校验错误消息准确透传，且 SSE 流式分片、取消与错误回退测试全绿。

- [ ] **DEBT-01：清理剩余硬编码个人路径、补全 CI 门禁与清理无用后端导出**
  - **现状问题**：
    1. `tools/verify-continuity.mjs:17` 硬编码 `const expectedRoot = 'E:\\共栖_整合版'`。
    2. `tools/verify-review-window.mjs:33` 硬编码 `assert.match(root, /^E:\\/iu)`。
    3. `.github/workflows/ci.yml` 缺少 `npm run format:check` 以及 `package-review.py` / `package-friend-complete.py` 预检。
    4. Knip 检出约 34 处未使用后端导出（含大量 `V1..V11_TABLE_COLUMNS`）以及 `app/core/turn-repair-state.mjs :: explainTurnIssue`（全库最后一个 CC ≥ 60 函数，CC=70）。
  - **落地动作**：改为参数化/相对路径检查；补全 CI workflow；拆分 `explainTurnIssue` 至 CC ≤ 25；清理确认无外部引用的死导出。
  - **验收标准**：全仓库搜索 `E:\\` 与 `共栖_整合版` 为 0 命中；全库 JS max CC < 60；CI 覆盖格式/Lint/架构/测试/Python 全链路。

---

## Stage 2 — `app/core/` 微内核化与业务垂直切片解耦（保 100% 功能，清零内核泄漏）

> **阶段目标**：彻底打断 `Studio`（28 import）上帝类耦合，把 14 条 `core-kernel-no-optional-feature-leak` 架构警告降至 **0**，并把 `core-kernel-no-optional-feature-leak` 从 `warn` 升级为 `error` 锁死防回退。

- [ ] **ARCH-01：在 `app/core/` 引入 `FeatureRegistry` 与回合生命周期钩子**
  - **现状问题**：`app/core/service.mjs`（1,309 行，28 local imports）构造函数直接 `new` 14 个子系统，且回合流程内嵌大量可选功能分支。
  - **落地动作**：定义标准 `FeatureModule` 契约（`migrations` / `backupTables` / `createService` / `taskHandlers` / `turnHooks` / `commands`），让 `Studio` 退化为精简容器 + 回合编排器（保持既有实例属性兼容代理，确保老测试无缝通过）。
  - **验收标准**：核心框架就绪且 962 个测试零回归。

- [ ] **ARCH-02：将 5 个可选业务功能剥离为独立垂直切片（清零 14 条内核泄漏警告）**
  - **现状问题**：`depcruise` 报告 14 条 `core-kernel-no-optional-feature-leak`：
    - `core/service.mjs` → `bili-storyboard`, `bili-feedback`, `web-study`, `study-drafts`, `reading-plans`, `onebot`, `group-simulation`, `proactive-contact`, `contact-answer`（9 条）
    - `core/schema.mjs` → `study-draft-schema`, `reading-plan-schema`, `group-simulation-schema`（3 条）
    - `core/task-runner.mjs` → `onebot`（1 条）
    - `core/backup.mjs` → `reading-plan-schema`（1 条）
  - **落地动作**：按切片逐一迁移至 `app/core/features/{bili,web-study,qq-onebot,groups,proactive-contact}/` 并通过 `FeatureRegistry` 注册；由装配入口注入启用集合。
  - **验收标准**：`npm run arch:check` 报告 **0 条 `core-kernel-no-optional-feature-leak`**；将该规则在 `app/.dependency-cruiser.cjs` 升级为 `severity: 'error'`；`service.mjs` 直接依赖降至 ≤ 10。

- [ ] **ARCH-03：拆分巨石核心模块 `memory-store.mjs` 与消除 `schema.mjs` 重复迁移块**
  - **现状问题**：
    1. `app/core/memory-store.mjs` 达 2,075 行，职责涵盖作用域解析、来源核对、记忆核对、上下文装配与诊断。
    2. `app/core/schema.mjs`（455 行）含 V1–V11 大量重复的表列校验模板代码。
  - **落地动作**：将 `memory-store.mjs` 按内聚职责拆为 `memory/` 子模块（保留原导出门面）；将 `schema.mjs` 的 V1–V11 列校验提炼为声明式表定义 + 通用校验器。
  - **验收标准**：单文件 ≤ 500 行、单函数 CC ≤ 25、记忆/撤回/迁移全套测试 100% 通过。

---

## Stage 3 — 桌面层与核心 API “N 合 1”大瘦身（彻底砍掉平行实现）

> **阶段目标**：消除 4 套桌面入口、23 个历史阶段补丁壳、3 套对话回合接口、9 条 `desktop-no-tools-dependency` 警告，并在 Vue 3 透明桌宠就绪后移除冗余桌宠栈。

- [ ] **CONSOL-01：合并 4 套桌面入口与 23 个历史阶段外壳 → 1 套 `main.mjs` + `Capabilities`**
  - **现状问题**：`app/desktop/main.mjs`、`review-main.mjs`、`friend-complete-main.mjs`、`app/trial/main.mjs` 四套入口并存，外加 `review-*` / `friend-*` / `integration-*` / `original-trial-*` / `daily-candidate.mjs` 共 23 个历史阶段壳文件，以及 9 条 `desktop -> ../tools/verify-*.mjs` 依赖警告。
  - **落地动作**：提炼统一的 `Profile / Capabilities` 模型（`standard`、`rehearsal`、`readonly-recovery`），收敛启动流程与窗口壳；把验证脚本改为反向测试驱动（由 `tools/` 启动应用，而非 `desktop/` 反向 `import ../tools/`）。
  - **验收标准**：桌面入口收敛为 1 个；`desktop-no-tools-dependency` 警告清零并升级为 `error`；所有启动模式与恢复安全测试全绿。

- [ ] **CONSOL-02：收敛 3 套对话/回合提交 API → 统一 `TurnService`**
  - **现状问题**：`chat.send`、`core.turn.*`、`review.turn.*` 与 `private.draft.*` 并行维护各自的校验与读取逻辑。
  - **落地动作**：以统一 `TurnService` 承载私聊提交、幂等去重、草稿续写、状态查询与撤回重算；旧动作名可短期作为薄别名过渡，Vue 3 全量对接后移除别名。
  - **验收标准**：回合提交核心路径只有 1 套实现；幂等性、单写锁、崩溃恢复与草稿连续性测试全部通过。

- [ ] **CONSOL-03：外部可选能力统一适配器化（语音 / 向量检索 / Godot 世界 / 媒体）**
  - **现状问题**：`friend-voice.mjs`、`integration-recall.mjs`、`friend-world*.mjs`、`friend-qq.mjs` 散落在 `desktop/` 中与宿主紧耦合；设置里仍残留对外部 `ffmpeg` 的历史心智负担（实际 GIF 已由内置 `sharp` 支持）。
  - **落地动作**：统一收口至 `app/desktop/adapters/`，定义标准接口（`IVoiceAdapter`、`IRecallAdapter`、`IWorldAdapter`）与健康探测/优雅降级策略；评估语音改用更稳的本机/Web Speech 或轻量异步队列，避免 PowerShell SAPI 频繁超时。
  - **验收标准**：无外部依赖时主应用零报错启动并明确回报可用能力列表；外部依赖就绪时即插即用。

- [ ] **CONSOL-04：桌面宠物 4 合 1（Vue 透明窗接管后砍掉 Python 桌宠与第三方外挂壳）**
  - **前置条件**：Vue 3 前端（`app/web/`）完成轻量透明桌宠子页面。
  - **现状问题**：同时维护 `pets.mjs`、`native-companion/`（3000+ 行 Python/Win32）、`coop-motion-window.mjs`（读 Coopanion 第三方目录）、`friend-pets.mjs`。
  - **落地动作**：`app/desktop/pets.mjs` 加载 Vue 透明桌宠入口；完整删除 `native-companion/`、`app/desktop/native-companion.mjs`、`app/desktop/coop-motion-window.mjs`、`app/desktop/coop-motion-preload.cjs`、`app/desktop/friend-pets.mjs` 及对应旧脚本。
  - **验收标准**：桌面宠物交互功能保持完整，代码仓库移除全部 Python 桌宠与 Win32 ctypes 依赖。

---

## Stage 4 — 构建与分发体系现代化（消灭手写白名单打包器）

> **阶段目标**：告别 5 个手写 150 个文件清单的 Python 打包脚本，回归标准 Electron 工程构建体系。

- [ ] **BUILD-01：用 `electron-builder` + 轻量安全预检脚本替换 5 个 `tools/package-*.py`**
  - **现状问题**：`tools/package-{friend-trial,review,friend-full,standalone,friend-complete}.py` 各自手工维护文件白名单，维护成本高且强耦合旧目录结构。
  - **落地动作**：引入标准 `electron-builder` 配置产出 Windows 绿色免安装包/安装包；保留 1 个独立的 `tools/preflight-security.mjs`（约 150 行），负责执行原打包器中最有价值的审计项（禁止明文密钥、禁止个人路径、生成文件清单 SHA-256、校验生产 CSP 与沙箱配置）。
  - **验收标准**：单条命令完成 `app/web` 构建 + 安全预检 + Electron 打包；下线 5 个旧 Python 打包脚本并更新 CI。

---

## 归档：已完成基线（Phase 1–3，提交 `1c68151`..`b537c7e`）

- [x] **BASE-01**：内置 `sharp` GIF 分镜回退，消除 `ffmpeg` 硬依赖；测试临时目录全部迁移至 `os.tmpdir()`（`1c68151`）。
- [x] **BASE-02**：清理 9 个过期脚本与 50 个历史一次性失效测试，修复 65 处 Ruff 告警（`00cd8cf`）。
- [x] **BASE-03**：建立 ESLint、Prettier、`dependency-cruiser`、Ruff、`.editorconfig` 与 GitHub Actions CI（`b6f2fd9`）。
- [x] **BASE-04**：Prettier 展开并统一格式化 157 个单行压缩前端/后端文件（`1db6bbf`）。
- [x] **BASE-05**：拆分 `desktop/commands.mjs`（CC 200 → 10）、`Studio.generate`（162 → 22）、`review-policy.mjs`（134 → 22）、`memory-store.mjs`（107 → 37）、`ui/app.js`（8,909 行拆为 9 个零环视图模块，max CC → 34）、`native-companion/bridge.py` 与 `tools/_friend_check_common.py`（`4ebce5d`..`b537c7e`）。
