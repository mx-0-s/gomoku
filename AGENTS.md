# AGENTS.md

开始前读 [README.md](README.md)、[LOG.md](LOG.md)，并看 `git status` / `git diff`；工作区可能有未提交改动，不要覆盖。

## 必守

- 零运行时依赖；引擎必须保持 UMD，能被 `require`、`<script>`、`importScripts` 加载。
- 不加超时或时间预算，搜索算完为止。
- 回归门槛：引擎 16/16、战术 32/32、距离回归 6/6；hard tier 8/8。mutation 的 known gap 不等于引擎失败。
- 安全阀不能弱化：立即成五/挡五、强制候选、VCF/VCT 防守。
- 分数视角：`searchRootMove` 永远白方视角；白节点取最大、黑节点取最小。这与 AI/人类身份和是否自对弈无关，黑白互换由 `player` / `humanColor` 处理。
- 默认棋风：应用新用户默认 50%，已有 `localStorage` 偏好优先；引擎和基准保持中性 0%。
- 不改 `SCORES` 和 5/6 格识别，除非同步 LOG 和测试。
- 风格变化、根深度变化要清 TT；TT 键只含棋盘。
- 记录格式为 v2；改字段同步 `bench/records.mjs`、[LOG.md](LOG.md)、[README.md](README.md)。
- 不提交 commit，除非用户明确要求。

## 常用命令

```powershell
node test/gomoku-engine.test.mjs
node test/gomoku-tactics.test.mjs
node test/gomoku-mate.test.mjs
node bench/tactics-hard.mjs
node bench/mutations.mjs
node bench/records.mjs --plies 16,18,20
node test/selfplay.mjs --help
node --check js/gomoku-engine.js
node --check js/gomoku-app.js
node --check js/gomoku-worker.js
```

技术细节、基准、已知限制和更新记录在 [LOG.md](LOG.md)；项目介绍在 [README.md](README.md)。
