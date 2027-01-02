# 工程日志 | Engineering Log

本文记录技术细节、基准结论、已知限制和变更历史。项目介绍见 [README.md](README.md)，协作约束见 [AGENTS.md](AGENTS.md)。

## 当前快照（2027-01-02）

- 引擎回归 16/16，战术回归 32/32（0%、50%、100% 均通过），距离回归 6/6。
- hard tier 8/8；mutation 检查通过，保留 4 个 known gap。
- 导出记录升级为 `gomoku-game-record` v2。
- 应用新用户默认进攻强度 50%，自对弈双方默认 50%；已有 `localStorage` 偏好优先。引擎和基准默认仍为中性 0%。
- 最新记录 `records/gomoku-2027-01-02T08-11-00-935Z.json`：AI 黑、人类白、D10、100% 棋风，白 48 手 `(7,3)` 胜。第 39 手黑 `(6,11)` 现已判为 `WIN_SCORE - 12` 败势；第 45 手按新引擎会改走 `(6,4)`/`(2,8)`，比实际的 `(11,6)` 多拖 4 手。
- 新旧引擎直接对局（D10、根着 8、0%、6 开局交换黑白共 12 局）：旧引擎 7 胜、新引擎 5 胜；11/12 局黑胜，样本受先手优势主导。

## 引擎

### 规则与棋形

- 15×15，黑先；无禁手（freestyle）。
- 棋形按每个方向落点两侧各 4 格识别：5 格窗口识别连五、连四、冲四、跳四；6 格 base-3 模板识别活三和跳三。
- `fivePoints` 按不同空点去重，共用成五点不算双四。
- `analyzePlacement` 会落子/撤销，使用共享 `LINE_CELLS` 缓冲，不能嵌套调用。
- `levelOf`：5=成五；4=活四/双四/四三/双活三；3=冲四或活三。

### 评估

- 双方各取前三威胁分，按 `1 / 0.2 / 0.05` 加权；再加 4 级点奖励和“四/活三”级威胁点广度（每点 1,500，上限 20）。结果夹在 `±WIN_SCORE / 2`。
- 换色反对称：`raw = own - threat`，双方系数都是 1.0。`searchRootMove` 永远返回白方视角分。
- 风格滑杆只改变静态落点评分的对手权重、4 级奖励和进攻 VCT 预算；搜索内部候选排序固定为 1.0。引擎/基准默认 0%；应用新用户默认 50%，已有偏好优先。
- 立即成五/挡五、强制候选、VCF/VCT 防守不随棋风变化。风格变化会清 TT。

### 搜索

- Alpha-Beta + PVS + Zobrist 双键 TT（`2^17`）；白方最大化、黑方最小化。
- 分支数 4，强制候选最多 6；根着 8 个。根着前 2 层额外保留 level-3 候选（可用 `gomoku-level3` 关闭）。
- 根着若造出四（`rootAnalysis.fivePoints > 0`），额外加深 2 层，用来看见“对手被迫挡四点后形成 VCF 反杀”。
- 叶子评估绝对值达到冲四量级时进入静止搜索：先处理成五，再做一层“四”，且必须先补对手被迫的成五挡点。
- 终局杀棋分使用真实 ply：白胜 `WIN_SCORE - plies`，黑胜 `-WIN_SCORE + plies`。TT 只缓存静态范围分数，不缓存依赖 ply 的杀棋分。
- 混合档：基础 D10；最高/次高分差不超过 1000 时，把距最高分不超过 1000 的根着统一复搜到 D12，最终只比较深复搜结果。标准档固定 D10，深度档固定 D12。

### VCF / VCT

- VCF 只走造四；VCT 把造活三也算作逼着。
- 两者先做有界存在性探测，再用迭代加深返回**最短证明**，并附带真实 `plies`（包含被迫应手和最后的成五手）。
- 根着若让对手仍有 VCF，按 `1 + plies` 判负；VCT 同理。根着后对手直接成五按 2 手计，与 Alpha-Beta mate 分采用同一标尺。
- `chooseAiMove` 同时取 VCF/VCT 最短证明；证明不超过 3 手直接采用，更长时与并行搜索比较真实杀棋手数，只有更短才覆盖证明。
- 单线程回退也比较 VCF/VCT 的 `plies`，取更短者。
- 默认 VCT 仍是保守证明：防守方已有成五/造四就放弃这条线。根着造出四/活三时使用 `handleDefenderThreats` 模式，允许对手先有单个成五点或造四威胁，但必须先应手或保持先手。

### 开局库

- 仅黑方第三手：白 2 在正交邻位走花月，白 2 在对角邻位走浦月；之后立即回到正常搜索。
- 白方没有开局库。

## 应用层

- 三档速度：`standard`（固定 D10）、`hybrid`（D10→D12 选择性加深）、`deep`（固定 D12）；自对弈固定 `standard`。
- 颜色：`player === 1` 是黑，不要用 `HUMAN`/`AI` 判断黑白。
- 强度滑杆：单人 `#attackIntensity`；自对弈 `#blackIntensity` / `#whiteIntensity`。
- Worker 池：常驻、任务队列、动态领取；任务带 `id`，主线程丢弃过期结果。失败 worker 要从 idle 移除；补池失败时回退单线程。不要退回每个任务 `new Worker`。
- 根着：主线程全盘评分，强制着 + 静态高分共 8 个；并行搜完后按白方视角排序（白方降序、黑方升序），同分随机。
- 导出按钮仅在内嵌 `serve.py` 的 `/api/records/ping` 成功时显示，POST 写入 `records/gomoku-*.json`。

## 导出记录 v2

顶层字段：

| 字段 | 内容 |
| --- | --- |
| `format`, `version` | `gomoku-game-record`、`2` |
| `exportedAt`, `startedAt` | 导出时间、对局开始时间 |
| `boardSize`, `mode` | 15；`human-vs-ai` 或 `self-play` |
| `players` | 黑白身份及 `humanColor`（自对弈为 `null`） |
| `settings` | 速度、深度、进攻强度、自对弈强度、候选扩展、根着数、Worker 数、搜索类型 |
| `engine` | 引擎名称、搜索类型、根着数、Worker 数 |
| `result` | 胜负、完成原因、成五线、成五长度、总手数、耗时 |
| `summary` | AI/人类/搜索手数、杀棋搜索数、来源计数、总节点、总搜索耗时、平均耗时、最大深度 |
| `moves` | 每手 `ply`、`color`、`row`、`col`、`source`，以及可选 `search` |

`source` 可为 `human`、`center`、`book`、`win`、`block`、`vcf`、`vct`、`search`、`fallback`。

`search` 可含 `score`、`depth`、`baseDepth`、`roots`、`deepRoots`、`nodes`、`totalNodes`、`cutoffs`、`ms`、`rank`、`ties`、`intensity`、`plies`、`levelThreeExpansion`、`line`、`rootScores`。`score` 仍是白方视角；`WIN_SCORE - |score|` 是杀棋真实手数。

`bench/records.mjs` 同时兼容 v1/v2，并按 `settings` 回放速度、棋风、level-3；旧记录缺失字段按默认值处理。

## 性能参考

Node 单线程、冷 TT、3 个随机中盘、8 个根着：

| 深度 | 总耗时 | 最慢单根着 | 节点数 |
| ---: | ---: | ---: | ---: |
| D10 | ~6.1 s | ~0.74 s | ~62k |
| D12 | ~26.5 s | ~3.1 s | ~252k |

- 浏览器 7–8 Worker：标准 D10 约 0.8–1.5 s/手，深度 D12 约 3–6 s/手。
- level-3 候选扩展后，D10 的 8 根着时间约 1.2–1.5×，节点约 1.1–2.0×。
- 以上为历史同机参考；改动后应只做同机改前/改后对比。

## 测试与基准

```powershell
node test/gomoku-engine.test.mjs       # 16 条
node test/gomoku-tactics.test.mjs      # 32 条，硬门槛
node test/gomoku-mate.test.mjs         # 6 条
node bench/tactics-hard.mjs            # 手动 hard tier，8/8
node bench/mutations.mjs               # 32 条 mutation 检查
node bench/records.mjs --plies 16,18,20
node bench/match.mjs --positions 12 --ref-depth 10
node test/selfplay.mjs --help
node bench/hybrid-match.mjs --openings 3 --depth 10 --extra 2 --margin 1000
node bench/root-screening.mjs --positions 4 --colors both --verbose
```

- 裁判基准 `bench/match.mjs` 默认报告 mean loss / median / best / blunders；`--mode play` 受先手优势主导，接近 50% 只说明分不出。
- 自对弈样本至少 6–20 局，必须分执黑/执白看；D12 太慢，测试默认用 D10。
- hard tier 守住 quiet-setup 候选扩展；变红应视为回归。
- mutation 的 4 个 known gap：root VCF 防守、leaf quiescence 集成、root VCT 防守、root VCT defender-threat 处理。后两项现在被根着强制四延伸兜底，旧浅层用例无法单独隔离 VCT 防守。
- `bench/records.mjs` 重放记录，守 `±WIN_SCORE / 2` 假分；表格同时诊断记录着法是否送对手 VCF。

## 已知限制与下一步

- VCT 仍是保守版，只走逼着，不覆盖“安静准备一手 → 下一手 VCF”的完整 threat-space；最新记录第 37 手的白 `(8,9)` 仍属于这类线路。根着强制四延伸不能替代完整 threat-space。
- 白方没有开局库，固定开局容易重演。
- 静态评估是点级 top3 + 4 级点计数 + 广度，不是按线去重。
- 静止搜索的“四”层只有一层；TT 直接映射、无 aging；没有时间预算。
- D6 根着筛选目前只有实验（`bench/root-screening.mjs`），不保护强制根着，未接入应用。
- 混合档直接对局历史样本（6 局）：纯 D10 4 胜、混合档 2 胜；混合档执黑 2–1、执白 0–3。样本太小，不能据此说混合档更强。
- 下一步优先级：完整 quiet-move threat-space / 双向 VCT、线级评估、白方开局库、更多样的开局库和更大样本对局。

## 变更记录

### 2027-01-02：默认棋风改为 50%

- 应用新用户的单人对局默认进攻强度改为 50%，自对弈黑白默认也改为 50%。旧的 `balanced` / `attack` 偏好仍分别迁移到 0% / 100%；已有的 `gomoku-attack`、`gomoku-selfplay-black`、`gomoku-selfplay-white` 值优先。
- 引擎和基准没有改默认值，仍为中性 0%，避免改变测试和基准基线。
- 50% 只是更主动的产品默认，不代表已验证比 0% 更强；需要用裁判基准和自对弈比较 0/50/100。

### 2027-01-02：P0 / P1 + 记录 v2

- VCF/VCT 改为“有界探测 + 迭代加深”，返回最短证明和真实 `plies`。
- 根着败局罚分统一为 `1 + plies`，直接对手成五按 2 手计。
- 根着造四额外延伸 2 层；应用层比较 VCF/VCT 证明与搜索杀棋分，取更短胜线。
- 新增 `test/gomoku-mate.test.mjs` 6 条。
- 导出记录升级为 v2，含设置、结果成五线、摘要和每手搜索遥测；回放 bench 兼容 v1/v2。
- 新增 `bench/variants/engine-old.js`（git 忽略），用于新旧引擎对照。

### 2027-01-02：最新记录分析

AI 黑 100% 棋风 D10 对白方，白 48 手胜。第 39 手黑 `(6,11)` 被 D10 正确判为 `WIN_SCORE - 12`；按最短证明，`(6,11)`/`(8,13)` 的 12 手延迟优于 `(2,8)` 的 8 手。第 45 手新引擎会改走 `(6,4)`/`(2,8)`（8 手延迟），实际 `(11,6)` 只有 4 手延迟。

### 2027-01-02：新旧引擎 12 局

D10 / 根着 8 / 0% / 6 开局 ×2 色 / seed 1：旧引擎 7–5 新引擎。新执黑 5–1、新执白 0–6；旧执黑 6–0、旧执白 1–5。11/12 局黑胜，唯一非黑胜是 game 11：开局 `(8,6)`，新执黑 52 手负。该局第 43 手新引擎给 `(11,9)` 和 `(7,13)` 同为 `WIN-10`，同分随机选前者；旧引擎给 `(11,9) WIN-8`、`(7,13) WIN-10`。实际验证 `(11,9)` 后白方 VCF 为 9 手，加根着正好 10 手，说明新评分更准确；样本仍受先手优势主导，不能据此判定新引擎更弱或更强。

### 2026-12-31：混合档拆分与对手权重

- 速度单选项拆为标准 D10、混合 D10→D12、深度 D12；自对弈固定标准 D10。
- `HYBRID_CLOSE_MARGIN = 1000`、`HYBRID_EXTRA_PLIES = 2`；只在混合档触发。
- 对手权重改为滑杆控制：默认 0% 为 1.0，100% 为 0.9；搜索内部候选排序固定 1.0。
- 新增 `bench/root-screening.mjs` 实验，未接入正式对局。
- 0/50/100 战术均 32/32，hard 8/8。

### 更早

- quiet setup（如 `(4,6)`、`(6,6)`）曾被四候选裁掉；根着前 2 层保留 level-3 候选后 hard tier 8/8。
- 根着 VCT 防守对造四/活三根着使用 `handleDefenderThreats` 模式。
- Worker 池失败 worker 从 idle 移除；补池失败回退单线程。
- 移除了快速 D8 档；旧 `gomoku-speed` 值迁移到标准档。
