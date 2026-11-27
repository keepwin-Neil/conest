# 测试入口

## 默认测试

```powershell
cd E:\共栖_整合版\app
node scripts/run-tests.mjs default
```

当前基线：921 项，917 通过，4 跳过，0 失败。

默认套件覆盖核心回合、记忆与撤回、家与房间、故事续稿、插件防护、只读模式、备份恢复、队列与预算。

## 全量测试

```powershell
node scripts/run-tests.mjs all
```

## 历史兼容测试

```powershell
node --test test/contact-compatibility.test.mjs test/memory-candidate-compatibility.test.mjs test/story-compatibility.test.mjs
```

这三份测试依赖 `app/reports/.../candidate-beta1/app.asar` 和旧版 `source/core` 快照。当前工作树没有这些历史夹具，因此默认套件跳过它们；补齐夹具后再纳入默认。

## 规则

- 默认套件必须保持 0 失败。
- 新增测试先放进默认套件，再决定是否归入历史兼容。
- 测试临时目录统一用 `fs.mkdtempSync(path.join(os.tmpdir(), ...))`，不写进 `reports/`。
