# CoNest (共栖) 分阶段重构与问题追踪清单

本清单将已定位的所有架构债、实现冗余、代码缺陷与工程缺口按**四个独立可验收阶段**固定下来。
执行规则见根目录 [AGENTS.md](../AGENTS.md)：**每次只推进 1–2 个明确条目，每完成一条跑完验证门禁并在此勾选更新。**

---

## Stage 1 — Vue 3 前端接口层与基础缺陷修复（低风险，优先打通前后端边界）

> **阶段目标**：不破坏任何现有功能与 962 个测试，先把前后端契约、Vite 宿主支持、模型流式与真实报错透传、CI/硬编码尾债全部修干净，让 Vue 3 前端可以随时平行开工。

- [x] **IPC-01：建立统一 IPC Registry 并自动产出类型契约 `studio-api.d.ts`**
  - **现状问题**：`app/desktop/commands/` 内有 124 个命令，`app/desktop/main.mjs`、`review-main.mjs`、`review-policy.mjs` 又分散拦截数十个动作；`app/desktop/preload.cjs` 仅裸暴露 `window.studio.invoke(action, args)`，无单一动作清单和类型声明。
  - **落地动作**：在 `app/desktop/ipc/` 建立统一动作目录（`catalog.mjs` 收口全部 192 个 `studio:command` 动作的域/入口面/权限/安全模式守卫/入出参类型）、运行时注册与分发层（`registry.mjs`，`commands.mjs` 退为薄门面）及类型生成器（`typegen.mjs` + `npm run ipc:types`），产出 `app/desktop/ipc/studio-api.d.ts` 供 `app/web/`（Vue 3）直接引用。
  - **验收标准**：所有现有 IPC 动作 100% 兼容通过测试；`app/test/ipc-registry.test.mjs` 校验 `studio-api.d.ts` 与运行时注册表、`safe-mode.mjs`、`preload.cjs`、UI 调用点零漂移且所有引用类型完整声明。

- [x] **HOST-01：升级 `app/desktop/window-shell.mjs` 支持 Vite Dev HMR 与生产 `dist/` 加载**
  - **现状问题**：当前 `window-shell.mjs` 仅支持直接加载 `app/ui/index.html` 静态文件，无法接入 Vue 3 + Vite 开发热更新与构建产物。
  - **落地动作**：新增 `parseDevServerUrl`、`buildAppCsp`、`buildDistFileMap`、`resolveWebTarget`、`installRendererSecurity` 并在 `main.mjs` 与 `pet-policy.mjs` 接通；仅在非打包非强化开发态允许 `CONEST_WEB_DEV_URL`（严格限制 `http://127.0.0.1:<port>` / `http://localhost:<port>`）并按需放行对应端口 HMR CSP；生产态自动优先加载 `app/web/dist/`（过渡期回退 `app/ui/`），始终锁死 `script-src 'self'`、`connect-src 'none'` 与零 Node 暴露。
  - **验收标准**：`app/test/window-shell.test.mjs` 覆盖 dev/prod CSP 差异、禁止非 localhost URL、打包/强化模式永不放宽 CSP、`dist/` 静态白名单与 `ownedFrame` 帧边界校验。

- [x] **MODEL-01：修复 `app/core/model.mjs` 提交前吞错并增加可选流式输出通道**
  - **现状问题**：
    1. `app/core/model.mjs:86-96` 的 `catch {}` 把真实错误（`请先在设置里配置模型`、`远程模型请使用 HTTPS`、URL 非法、序列化异常）全部吞成泛化的 `模型请求在提交前未通过本地检查`。
    2. `app/core/model.mjs:79` 硬编码 `stream: false`，前端只能死等整段回复生成。
  - **落地动作**：保留 `ModelCallError('LOCAL_NOT_SUBMITTED', ...)` 错误码，同时透传真实可读原因（并对报错中意外出现的凭证脱敏）；在 `complete()` 增加可选 `onDelta` SSE 流式解析通道（支持跨分片 UTF-8/CRLF、跨分片凭证防泄漏回溯缓存、JSON 回退、取消/超时清理与未知结果不自动重试）。
  - **验收标准**：新增 `app/test/model-complete.test.mjs` 10 个单测验证各类提交前校验错误消息准确透传，且 SSE 流式分片、凭证防泄漏、取消、超时与错误回退测试全绿。

- [x] **DEBT-01：清理剩余硬编码个人路径、补全 CI 门禁与清理无用后端导出**（4/4 已全部完成）
  - **进展**：
    - [x] `tools/verify-continuity.mjs` 与 `tools/verify-review-window.mjs` 移除硬编码 `E:\` / `共栖_整合版` 路径
    - [x] `.github/workflows/ci.yml` 补全 `npm run format:check` 与 `package-friend-complete.py --plan`
    - [x] 拆分 `app/core/turn-repair-state.mjs :: explainTurnIssue`（原 CC=70），消除全库最后一个 CC ≥ 60 函数
    - [x] 清理 18 个后端模块中 33 处无外部引用的死导出（含 `V1..V11_TABLE_COLUMNS`、`checkVersion` 等）
  - **验收标准**：全仓库业务/验证脚本零硬编码个人盘符路径；全库 JS max CC < 60；CI 覆盖格式/Lint/架构/测试/Python 全链路；无用后端导出清零。

---

## Stage 2 — `app/core/` 微内核化与业务垂直切片解耦（保 100% 功能，清零内核泄漏）

> **阶段目标**：彻底打断 `Studio`（28 import）上帝类耦合，把 14 条 `core-kernel-no-optional-feature-leak` 架构警告降至 **0**，并把 `core-kernel-no-optional-feature-leak` 从 `warn` 升级为 `error` 锁死防回退。

- [x] **ARCH-01：在 `app/core/` 引入 `FeatureRegistry` 与回合生命周期钩子**
  - **现状问题**：`app/core/service.mjs`（1,309 行，28 local imports）构造函数直接 `new` 14 个子系统，且回合流程内嵌大量可选功能分支。
  - **落地动作**：在 `app/core/kernel/feature-registry.mjs` 定义标准 `FeatureModule` 契约（`migrations` / `backupTables` / `onRestoreSanitize` / `serviceBindings` / `createService` / `taskHandlers` / `turnHooks` / `commands` / `onSnapshot` / `onShutdown`）与 `FeatureRegistry`；在 `Studio` 接入 `this.features` 与 7 个回合生命周期钩子（`onUserActivity` / `beforeTurn` / `buildContext` / `beforeSubmit` / `validateResponse` / `commitTurn` / `afterTurn`），保持既有实例属性完全兼容。
  - **验收标准**：`app/test/feature-registry.test.mjs` 覆盖契约校验、同步钩子防误用、逆序关闭隔离与 `Studio` 端到端回合钩子链路，全量测试零回归。

- [x] **ARCH-02：将 5 个可选业务功能剥离为独立垂直切片（清零 14 条内核泄漏警告）**
  - **现状问题**：`depcruise` 报告 14 条 `core-kernel-no-optional-feature-leak`：
    - `core/service.mjs` → `bili-storyboard`, `bili-feedback`, `web-study`, `study-drafts`, `reading-plans`, `onebot`, `group-simulation`, `proactive-contact`, `contact-answer`（9 条）
    - `core/schema.mjs` → `study-draft-schema`, `reading-plan-schema`, `group-simulation-schema`（3 条）
    - `core/task-runner.mjs` → `onebot`（1 条）
    - `core/backup.mjs` → `reading-plan-schema`（1 条）
  - **落地动作**：
    - 建立纯内核 IoC 扩展槽 `app/core/kernel/kernel-hooks.mjs` 与内置核心切片 `app/core/kernel/builtin-features.mjs`；
    - 剥离 5 个可选业务至 `app/core/features/{bili,web-study,qq-onebot,groups,proactive-contact}/index.mjs`，统一由组合根 `app/core/features/index.mjs` 装配注册；
    - 彻底切断 `service.mjs`、`schema.mjs`（同步转为声明式 V1–V12 迁移循环与顺序无关 `TABLE_COLUMNS` Proxy）、`task-runner.mjs` 与 `backup.mjs` 对可选业务的静态依赖。
  - **验收标准**：`npm run arch:check` 报告 **0 条 `core-kernel-no-optional-feature-leak`**（总警告 23 → 9）；规则在 `app/.dependency-cruiser.cjs` 升级为 `severity: 'error'` 并覆盖 `^core/features/`；`service.mjs` 直接本地依赖由 29 降至 **10**；新增 `app/test/kernel-isolation.test.mjs` 验证洁净进程零可选业务加载与纯微内核可运行。

- [x] **ARCH-03：拆分巨石核心模块 `memory-store.mjs` 与消除 `schema.mjs` 重复迁移块**
  - **现状问题**：
    1. `app/core/memory-store.mjs` 达 2,074 行，含 6 处 CC > 25 热点（最高 CC=40），职责涵盖作用域解析、设定历史、来源/记忆溯源核对、记录写入/撤回、召回与上下文装配验证。
    2. `app/core/schema.mjs`（原 455 行）含 V1–V11 大量重复的表列校验模板代码。
  - **落地动作**：
    - 将 `app/core/memory-store.mjs` 拆分为 `app/core/memory/` 下 9 个高内聚单向模块（`shared.mjs` 45 行、`scope.mjs` 185 行、`persona.mjs` 293 行、`provenance.mjs` 393 行、`record-writes.mjs` 301 行、`record-lifecycle.mjs` 225 行、`recall.mjs` 276 行、`context-build.mjs` 329 行、`context-verify.mjs` 179 行），`memory-store.mjs` 保留 36 行 `MemoryStore` 兼容门面（非枚举原型绑定 + 重复方法防御），并将全部 6 处 CC > 25 热点降至 max CC = 20；
    - `app/core/schema.mjs`（406 行，max CC = 21）已收敛为声明式 V1–V12 迁移循环与通用表列校验器；
    - 同步更新 `tools/package-friend-trial.py` 的 `CORE` 白名单。
  - **验收标准**：全部拆分文件 ≤ 400 行（`schema.mjs` 406 行 ≤ 500 行）、全部函数 CC ≤ 25（`memory/` max CC = 20、`schema.mjs` max CC = 21）、零循环依赖与零新增死导出、记忆/撤回/迁移全套测试 100% 通过。

---

## Stage 3 — 桌面层与核心 API “N 合 1”大瘦身（彻底砍掉平行实现）

> **阶段目标**：消除 4 套桌面入口、23 个历史阶段补丁壳、3 套对话回合接口、9 条 `desktop-no-tools-dependency` 警告，并在 Vue 3 透明桌宠就绪后移除冗余桌宠栈。

- [x] **CONSOL-01：合并 4 套桌面入口与历史阶段外壳 → 1 套 `main.mjs` + `Capabilities`**
  - **现状问题**：`app/desktop/main.mjs`、`review-main.mjs`、`friend-complete-main.mjs`、`app/trial/main.mjs` 四套入口并存，以及 7 条剩余 `desktop/trial -> ../tools/verify-*.mjs` 依赖警告。
  - **落地动作**：
    - 提炼纯 ESM 声明式配置 `app/desktop/host-profile.mjs`（零 Electron 依赖，覆盖 `standard` / `rehearsal` / `readonly-recovery` / `review` / `friend` / `friend-complete` / `standalone` / `daily` / `core-edition` / `origin-trial` / `trial` 全档位与 `capabilities`、`resolveEarlyWindowData`）；
    - 将 4 套桌面入口收敛为单一 `app/desktop/main.mjs`（`startDesktopHost`，同步完成协议注册、AppUserModelId、安全开关与早期 `userData` 绑定，再按 `runtime` 路由至 `desktop/hosts/standard-host.mjs`、`desktop/hosts/rehearsal-host.mjs`、`trial/host.mjs` 与可选 `desktop/hosts/complete-extensions.mjs`），删除 `review-main.mjs`、`friend-complete-main.mjs`、`trial/main.mjs`；
    - 实窗验收全部改为控制反转（IoC）：新增 `tools/run-host-verify.mjs` 由 `tools/` 主动导入 `../app/desktop/main.mjs` 并注入 `loadDriver`，彻底消除 `app/desktop/` 与 `app/trial/` 对 `../tools/` 的全部反向依赖，将 `desktop-no-tools-dependency` 从 `warn` 升级为 `error`（全仓库 `depcruise` 达成 **0 errors, 0 warnings**）；
    - 同步更新 `app/package.json`、5 个历史打包白名单与实窗验收脚本，新增 `app/test/host-profile.test.mjs`。
  - **验收标准**：桌面入口收敛为 1 个；`desktop-no-tools-dependency` 警告清零并升级为 `error`；所有启动模式、恢复安全测试与打包校验全绿。

- [x] **CONSOL-02：收敛 3 套对话/回合提交 API → 统一 `TurnService`**
  - **现状问题**：`chat.send`、`core.turn.*`、`review.turn.*` 与 `private.draft.*` 并行维护各自的校验与读取逻辑。
  - **落地动作**：
    - 新增唯一事实来源 `app/core/turn-service.mjs`（`TurnService` 注册为内核内建服务 `studio.turns`），统一承载私聊发送（`send`）、私有会话作用域核对（`verifyPrivateScope`）、编号回合幂等去重与冲突检测（`bind` / `submitScoped`）、草稿原子消费、状态查询（`statusScoped`）、撤回校验输出读取（`readScoped`）与停止（`stop`），并统一通过微内核 `onUserActivity` 钩子通知可选业务；
    - `app/core/core-turn-api.mjs` 收敛为 2 行兼容转发门面；`Studio.chat`、桌面 `commands/conversation.mjs` 与 `review-policy.mjs` 全部移除重复校验/路由逻辑并下沉至 `studio.turns`；新增标准 IPC 动作 `turn.submit` / `turn.status` / `turn.read` / `turn.stop`（`chat.send` / `chat.stop` / `core.turn.*` / `review.turn.*` 保留为薄别名）；
    - 同步修复 `TurnStatusArgs` / `TurnReadArgs` 类型契约并重生成 `studio-api.d.ts`，`createIpcDispatcher` 透传结构化领域错误码，新增 `app/test/turn-service.test.mjs`。
  - **验收标准**：回合提交核心路径只有 1 套实现；幂等性、单写锁、崩溃恢复、安全模式与草稿连续性测试全部通过。

- [x] **CONSOL-03：外部可选能力统一适配器化（语音 / 向量检索 / Godot 世界 / 媒体）**
  - **现状问题**：`friend-voice.mjs`、`integration-recall.mjs`、`friend-world*.mjs`、`friend-qq.mjs` 散落在 `desktop/` 中与宿主紧耦合；设置里仍残留对外部 `ffmpeg` 的历史心智负担（实际 GIF 已由内置 `sharp` 支持）。
  - **落地动作**：
    - 在 `app/desktop/adapters/` 统一建立 `createAdapterRegistry` 标准健康探测契约（`index.mjs`）及 5 个标准外部能力适配器：`media-adapter.mjs`（`IMediaAdapter`）、`recall-adapter.mjs`（`IRecallAdapter`）、`voice-adapter.mjs`（`IVoiceAdapter`，并发 `probe()` 合并去重避免重复冷启动 PowerShell）、`world-adapter.mjs`（`IWorldAdapter`）与 `qq-adapter.mjs`（`IQqAdapter`），全部支持缺失依赖零报错优雅降级；
    - 接入 `standard-host.mjs`、`rehearsal-host.mjs`、`complete-extensions.mjs`、`friend-extensions.mjs` 与 `review-policy.mjs`，新增只读 IPC `adapters.health`（安全模式可读）并在 `snapshot.integration.adapters` 与 Vue 3 `SettingsView.vue` 实时回报能力状态；
    - `app/core/media.mjs` 将默认 GIF 分镜调整为优先走内置 `sharp`（仅在显式配置自定义路径时尝试外部 FFmpeg），并更新旧设置页提示与评审说明文档；新增 `app/test/desktop-adapters.test.mjs`。
  - **验收标准**：无外部依赖时主应用零报错启动并明确回报可用能力列表；外部依赖就绪时即插即用。

- [x] **CONSOL-04：桌面宠物 4 合 1（Vue 透明窗接管后砍掉 Python 桌宠与第三方外挂壳）**
  - **前置条件**：Vue 3 前端（`app/web/`）完成轻量透明桌宠子页面（`app/web/pet.html` + `PetApp.vue` 已就绪）。
  - **现状问题**：原同时维护 `pets.mjs`、`native-companion/`（3000+ 行 Python/Win32）、`coop-motion-window.mjs`（读 Coopanion 第三方目录）、`friend-pets.mjs`。
  - **落地动作**：
    - `app/desktop/pets.mjs` 统一承载透明桌宠窗口，支持 Vite 开发态 `pet.html` 与生产态 `app/web/dist/pet.html`（缺省回退 `app/ui/pets.html`），收敛 `main.mjs`、`review-main.mjs`、`review-policy.mjs`、`friend-complete-main.mjs`、`friend-extensions.mjs` 全部桌宠命令至单一 `DesktopPets`；
    - 完整删除 `native-companion/`、`app/ui/coop-motion/`、`app/desktop/native-companion.mjs`、`app/desktop/coop-motion-window.mjs`、`app/desktop/coop-motion-preload.cjs`、`app/desktop/friend-pets.mjs` 及对应旧验证/暂存脚本（顺带消除了 2 条 `desktop-no-tools-dependency` 警告，9 → 7）；
    - 同步更新 IPC 契约目录、Ruff/CI、打包白名单并新增 `app/test/desktop-pets.test.mjs`。
  - **验收标准**：桌面宠物交互功能完整，仓库移除全部 Python/Win32 桌宠与第三方 Coopanion 外挂壳，全量前后端与打包校验全绿。

---

## Stage 4 — 构建与分发体系现代化（消灭手写白名单打包器）

> **阶段目标**：告别 5 个手写 150 个文件清单的 Python 打包脚本，回归标准 Electron 工程构建体系。

- [x] **BUILD-01：用 `electron-builder` + 轻量安全预检脚本替换 5 个 `tools/package-*.py`**
  - **现状问题**：`tools/package-{friend-trial,review,friend-full,standalone,friend-complete}.py` 各自手工维护文件白名单，维护成本高且强耦合旧目录结构。
  - **落地动作**：
    - 引入 `electron-builder` 与声明式配置 `app/electron-builder.yml`（启用 ASAR 并自动解包 `sharp`/`@img` 原生二进制，产出 Windows x64 免安装目录与便携 ZIP），在 `app/package.json` 提供单命令 `npm run preflight` / `preflight:release` / `build:dir` / `build:win`；
    - 新增独立安全预检与清单脚本 `tools/preflight-security.mjs`（含 `app/test/preflight-security.test.mjs` 回归测试），守住明文密钥/个人路径扫描、Electron 沙箱与生产 CSP 不变量校验、禁止状态文件入包检查与确定性 SHA-256 `build-manifest.json` + `SHA256SUMS.txt` 生成；
    - 解耦 `tools/stage-friend-recall.py`，正式下线 5 个手写白名单 Python 打包器（`package-{friend-trial,review,friend-full,standalone,friend-complete}.py`）及 2 个绑定旧打包器的归档验收脚本，同步更新 `.github/workflows/ci.yml`、`README.md`、`AGENTS.md` 与项目技能文档。
  - **验收标准**：单条命令完成 `app/web` 构建 + 安全预检 + Electron 打包 + SHA-256 清单生成；5 个旧 Python 打包脚本下线且 CI / 测试全绿。

---

## 归档：已完成基线（Phase 1–3，提交 `1c68151`..`b537c7e`）

- [x] **BASE-01**：内置 `sharp` GIF 分镜回退，消除 `ffmpeg` 硬依赖；测试临时目录全部迁移至 `os.tmpdir()`（`1c68151`）。
- [x] **BASE-02**：清理 9 个过期脚本与 50 个历史一次性失效测试，修复 65 处 Ruff 告警（`00cd8cf`）。
- [x] **BASE-03**：建立 ESLint、Prettier、`dependency-cruiser`、Ruff、`.editorconfig` 与 GitHub Actions CI（`b6f2fd9`）。
- [x] **BASE-04**：Prettier 展开并统一格式化 157 个单行压缩前端/后端文件（`1db6bbf`）。
- [x] **BASE-05**：拆分 `desktop/commands.mjs`（CC 200 → 10）、`Studio.generate`（162 → 22）、`review-policy.mjs`（134 → 22）、`memory-store.mjs`（107 → 37）、`ui/app.js`（8,909 行拆为 9 个零环视图模块，max CC → 34）、`native-companion/bridge.py` 与 `tools/_friend_check_common.py`（`4ebce5d`..`b537c7e`）。
