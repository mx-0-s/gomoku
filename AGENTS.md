# AGENTS.md — 工程约束与交接摘要

开始前先读 `README.md`、本文件、`git status` / `git diff`。工作区可能有未提交改动，不要覆盖。

## 1. 项目定位

纯前端、零运行时依赖的 15×15 五子棋。玩家可选执黑/执白，AI 执另一方；也可自对弈。黑先。
引擎是 UMD，浏览器 `<script>`、Worker `importScripts`、Node `require` 都能加载。设计目标：AI 执任意一方都能防住 VCF/VCT/双三并抓住失误，不追求理论必胜。

```powershell
python -m http.server 8000
# 打开 http://localhost:8000/
```

`serve.py` 是本地可选的记录服务器（静态文件 + `POST /api/records`），和 `start.bat` 一样被 git 忽略；只有其 ping 成功时才显示导出选项。直接 `file://` 会失去 Worker 并行，棋力下降。

## 2. 常用命令

```powershell
node test/gomoku-engine.test.mjs          # 15 条引擎回归
node test/gomoku-tactics.test.mjs         # 32 条战术回归，硬门槛
node bench/tactics.mjs --verbose          # 32 条逐条输出
node bench/tactics-hard.mjs --verbose     # 手动 hard tier，应保持 8/8
node bench/mutations.mjs                  # 32 条的 mutation 覆盖检查
node bench/match.mjs --positions 12 --ref-depth 10
node bench/match.mjs --positions 12 --tactical
node bench/records.mjs --plies 16,18,20
node test/selfplay.mjs --help
node --check js/gomoku-engine.js
node --check js/gomoku-app.js
node --check js/gomoku-worker.js
```

- **32/32 是回归门槛，不是棋力评分。** `bench/tactics-hard.mjs` 和 `bench/mutations.mjs` 是手动诊断，不进入 `node --test`。
- 某些受限环境里 `node --test test/` 会因 spawn 被拒；直接跑两个测试文件等价。
- 默认 0% 和 100% 进攻强度下 32 条都是 32/32；50% 下 opening-reply 质量用例会红（VCT/Worker 修复前已如此）。

## 3. 目录

| 路径 | 职责 |
| --- | --- |
| `index.html` / `css/gomoku.css` | 页面、棋盘 canvas、控制区、响应式样式 |
| `js/gomoku-engine.js` | 规则、棋形评分、评估、Alpha-Beta/TT/PVS、VCF/VCT |
| `js/gomoku-app.js` | Canvas、对局状态、Worker 池、UI、速度/棋风路由 |
| `js/gomoku-worker.js` | Worker 入口，执行根着搜索，回包带 `id` |
| `test/gomoku-engine.test.mjs` | 引擎回归（15 条） |
| `test/gomoku-tactics.test.mjs` | 战术回归，读取 `bench/cases.mjs` |
| `test/selfplay.mjs` | 手动自对弈模板，不进入自动化测试 |
| `bench/cases.mjs` | 32 条快速回归用例 |
| `bench/cases-hard.mjs` | 手动 hard tier：两盘记录的 quiet-setup 局面 |
| `bench/tactics.mjs` / `bench/tactics-hard.mjs` | 两档用例的 bench 入口 |
| `bench/mutations.mjs` | 运行时生成破坏版引擎，检查 32 条的覆盖 |
| `bench/match.mjs` / `bench/positions.mjs` | 选点质量裁判 / 确定性中盘生成器 |
| `bench/records.mjs` | 对战记录回放，守 ±WIN_SCORE/2 假分 |
| `records/` | 本地对局 JSON（git 忽略） |
| `serve.py` | 本地可选记录服务器（git 忽略） |

## 4. 引擎要点

- 棋形识别：每个方向取落点两侧各 4 格，5 格窗口“4 子 + 1 空”识别连四/冲四/跳四；6 格 base-3 模板识别活三/跳三。`fivePoints` 按不同空点去重，共用成五点不算双四。
- `analyzePlacement` 会落子/撤销，使用共享 `LINE_CELLS` 缓冲，**不要嵌套调用**。
- `levelOf`：5=成五；4=活四/双四/四三/双活三；3=冲四或活三。
- `evaluateBoard`：双方各取前三威胁分 `1 / 0.2 / 0.05`，加上 4 级点奖励和威胁点广度（1,500/点，上限 20）；结果夹在 ±`WIN_SCORE/2`。
- **换色反对称**：`raw = own - threat`，双方系数都是 1.0。不要给对手乘 >1 的系数；`searchRootMove` 永远返回白方视角分。
- `searchRootMove`：白方最大化、黑方最小化；Zobrist 双键 TT（`2^17`）、PVS、TT move 优先；分支 4（强制着最多 6），根着 8。根着前 2 层对双方额外保留 level-3 着法（`LEVEL_THREE_PLIES = 2`），用来看见“quiet setup → 下一手 VCF”；`setLevelThreeExpansion(false)` 可恢复旧版 4 候选，默认开启。
- `leafScore`：`|eval| >= 10,000` 进 `resolveThreats`。静止搜索先处理成五，再做一层“四”，且必须先补对手被迫的成五挡点，否则会夹到 ±`WIN_SCORE/2`。
- `findVcfWin` 只走造四；`findVctWin` 把活三也当逼着。默认 VCT 是保守证明：防守方已有成五/造四就放弃这条线。根着 VCT 防守对安静根着用默认模式；根着若造出四/活三，则用 `handleDefenderThreats` 模式，允许对手先有单个成五点或造四威胁，但必须先应手或用冲四保持先手。`VCT_DEFENSE_NODES = 1000`。
- 风格：`setAttackIntensity(0..1)` 改 `moveOpponent`、`levelFour`、进攻 VCT 预算；**不改**立即成五/挡五、强制候选、VCF/VCT 防守。风格变化必须 `ttFlag.fill(0)`。
- 开局库只有黑方第三手花月/浦月；白方没有开局库。

## 5. 应用层要点

- 速度：标准 D10、深度 D12；自对弈固定 D10；旧 `gomoku-speed=fast` 迁移到标准；存档键 `gomoku-speed`、`gomoku-color`、`gomoku-mode`。
- 颜色：`player === 1` 才是黑；不要用 `HUMAN`/`AI` 判断黑白。`evaluateInParallel` 白方降序、黑方升序。
- 强度滑杆：单人 `#attackIntensity`；自对弈 `#blackIntensity` / `#whiteIntensity`；默认 0%。存档键 `gomoku-attack`、`gomoku-selfplay-black`、`gomoku-selfplay-white`。
- 候选扩展：`#levelThreeExpansion` 复选框，默认开，存档键 `gomoku-level3`；只影响并行搜索，单线程回退不受影响。
- Worker 池：`POOL_SIZE = max(1, min(8, hardwareConcurrency - 1))`；常驻、任务队列 + 动态领取；任务 `{ id, board, player, candidates, depth, style|intensity, levelThreeExpansion }`，回包 `{ id, results }`；主线程用 `id` 丢弃过期结果。失败 worker 必须从 idle 移除；补池失败时 `rejectAll`，由 AI 走单线程回退。不要退回每个任务 new Worker。
- 根着：主线程 `scoreMove` 全盘评分，根着 = 强制着 + 静态高分共 8 个；同分随机选。
- 记录导出：`gomoku-game-record` v1；仅含格式版本、导出时间、棋盘尺寸、双方身份、结果和每手序号/颜色/坐标。只有本地 `serve.py` 的 ping 成功才显示导出按钮并走 `POST /api/records`；改字段同步 bench + README。

## 6. 不可破坏的约束

1. **不加超时/时间预算**：不要 `timeMs`、deadline、iterative-deepening 超时中断；搜索算完为止。要加先得到用户明确同意。
2. **零依赖**：不引入 npm 包、CDN、构建工具。
3. **UMD/Worker 兼容**：引擎必须能被 `require`、`<script>`、`importScripts` 加载。
4. **32 条是硬门槛**：任何改动不能低于 32/32；新增回归用例加 `bench/cases.mjs`。hard tier 应保持 8/8，不计入 32。
5. **安全阀不能弱化**：立即成五、挡五、强制四/4 级候选、VCF/VCT 防守，不能因棋风或评估调参删除。
6. **默认保持均衡**：进攻强度默认 0%；除非用户明确要求，不要改成进攻。
7. **分数视角**：`searchRootMove` 永远白方视角；黑方选点按升序取。
8. **TT 与风格**：风格变化清 TT；TT 键只含棋盘，不含风格；根深度变化也清 TT（level-3 扩展依赖根深度）。
9. **不要提交 commit**，除非用户明确要求。

## 7. 修改指南

- 加战术用例：快速回归放 `bench/cases.mjs`；真实记录/深度局面放 `bench/cases-hard.mjs`。两处都跑 `node bench/tactics.mjs` 和 `node bench/tactics-hard.mjs`。
- 改评估：只改 `evaluateBoard` / `scoreMove` 聚合，不动 `SCORES` 和 5/6 格识别，除非同步 README + 测试。跑 0/50/100 战术、`bench/match.mjs`、`bench/records.mjs`、小样本自对弈。
- 改搜索：先记录 `bench/match.mjs` 基线；跑 `bench/records.mjs`；PVS/TT 改动要验证冷/热 TT 同分；不要增加每节点分配，瓶颈是 `analyzePlacement`。
- 改 UI：同步 `updateStatus()`、`syncOptionAvailability()`、`localStorage`、README；可用假 DOM + 假 Worker 验证。
- 改记录字段：同步 `bench/records.mjs` 和 README。

## 8. 性能参考

Node 单线程、冷 TT、3 个随机中盘、8 个根着：

| 深度 | 总耗时 | 最慢单根着 | 节点数 |
| ---: | ---: | ---: | ---: |
| D10 | ~6.1 s | ~0.74 s | ~62k |
| D12 | ~26.5 s | ~3.1 s | ~252k |

浏览器 7–8 Worker：标准 D10 约 0.8–1.5 s/手，深度 D12 约 3–6 s/手；自对弈 D10 约 118 s/局（历史样本）。只做同机改前/改后对比。

level-3 候选扩展后，D10 的 8 根着时间约 1.2–1.5×，节点约 1.1–2.0×（个别战术局面接近 2×）；G2 的复杂中盘从 1.5 s 量级升到 1.8 s 量级（同机样本）。

## 9. 测试方法

- **裁判基准**：`bench/match.mjs` 默认 judge 模式，报告 mean loss / median / best / blunders。`--mode play` 受先手优势主导，接近 50% 只说明分不出；随机中盘常选同一手，用 `--tactical` 或更多样本拉开差距。棋风对比用 `--ref-intensity` 把参考放中立档。
- **自对弈**：`test/selfplay.mjs`，profile 支持 `name / engine / depth / roots / vcf / vct / intensity`；两个 profile 独立加载引擎（清 `require.cache`），避免共享 TT；样本至少 6–20 局，分执黑/执白看。
- **换色对称**：构造 `B' = 3 - B`，`searchRootMove(B, move, 2, d) === -searchRootMove(B', move, 1, d)`；先清 TT 再比冷分。
- **DOM**：Node `vm` + 假 `document`/`canvas`/`Worker`，假 Worker 同步回包；可验证两档、滑杆、重开后的池重建。
- **hard tier / mutations**：`bench/tactics-hard.mjs` 应保持 8/8；变红说明 quiet-setup 候选扩展回归。`bench/mutations.mjs` 会报告 root VCF 防守、leaf quiescence 集成等已知覆盖缺口，不要把 known gap 当成引擎失败。

## 10. 已知限制 / 下一步

- 默认进攻 VCT 仍是保守版，不模拟“安静准备手 → 下一手 VCF”的完整 threat-space；根着 VCT 防守已能处理造四/活三根着，但仍不是完整双向 VCT。
- 白方没有开局库，固定开局下容易重演；静态评估是点级 top3 + 4 级点计数 + 广度，不是按线去重。
- 静止搜索的“四”层只有一层；TT 直接映射、无 aging；没有时间预算；自对弈样本偏小。
- **已修（2026-12）**：对手的 quiet setup（如两条记录里的 `(4,6)` / `(6,6)`）原本排第 5/7，被 4 候选裁剪掉。现在 `searchRootMove` 在根着前 2 层对双方额外保留 level-3 着法，hard tier 8/8；记录回放中 G2 白 18 的 `(8,10)` 已判 `LOSS`，`(10,11)` 成为非 `LOSS` 的最佳根着。
- 下一步优先级：① 补 root VCF 防守和 leaf quiescence 的集成用例；② 完整双向 VCT/线级评估；③ 白方开局库；④ 再调默认进攻强度。

## 11. 交接检查清单

开始：

- [ ] `git status` / `git diff` 看清未提交改动
- [ ] 读 `README.md` + 本文件
- [ ] 跑 `node test/gomoku-engine.test.mjs` 和 `node test/gomoku-tactics.test.mjs`

提交前（如果用户要求提交）：

- [ ] 32/32（至少 0% 和 100% 两档）
- [ ] 引擎 15/15
- [ ] `node bench/tactics-hard.mjs` 8/8
- [ ] `node bench/mutations.mjs` 的 known gap 已复核
- [ ] `node --check` 三个 JS 文件
- [ ] `git diff --check`
- [ ] 用户可见行为变化同步 README
- [ ] 不引入依赖、不加超时

## 12. 给下一个 Session

- 本轮修改：根着 VCT 防守对造四/活三根着改用 `handleDefenderThreats` 模式；Worker 池错误处理移除 idle 中的失败 worker，补池失败时回退单线程。新增 1 条根着 VCT 用例（32 条），mutation 新增 root VCT 覆盖。评估、静止搜索、开局库未动。
- 状态：15/15、32/32、hard 8/8；D10 100% 对 HEAD 自对弈 4 局是 1–1–2（本轮后未重跑），不能据此说新版更强。HEAD 有一局执白靠 VCF 赛跑获胜，新版在第 59 手误判 `WIN−16`。
- 不要把 hard case 当优化目标。先做聚合基准/错误分类，再做根着级统一强制线/赛跑裁决；不要继续按单局加特例。
- mutation 仍报两个缺口：root VCF 防守、leaf quiescence 集成；补集成用例优先于继续调参。
- UI 有“候选扩展”复选框（`gomoku-level3`）；新导出记录仅含对局核心字段，`bench/records.mjs` 仍兼容旧记录中的 `levelThreeExpansion`。
- 测试只用 D10（用户明确说 D12 太慢）；`serve.py` 本地可选且 git 忽略，启动用 `python -m http.server`。
- 保持 32/32 + hard 8/8；不加时间预算、不引依赖、默认进攻强度 0%。
