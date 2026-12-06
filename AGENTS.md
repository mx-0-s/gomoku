# AGENTS.md — 跨 Session 开发指南

本文件给后续接手本项目的 agent / 开发者使用。开始改代码前，先读：

1. `README.md`（用户文档与算法说明）
2. 本文件（工程约束与当前状态）
3. `git status` + `git diff`（当前工作区可能有未提交的改动，不要覆盖）

---

## 1. 项目定位

纯前端、零运行时依赖的 15×15 五子棋。玩家可选择执黑或执白，AI 执另一方；也可切换到自对弈演示，双方均由标准 D10 AI 执子、棋风分别可调。黑方先行。

- 无构建步骤、无 npm 依赖、无 CDN；
- 引擎同时支持浏览器 `<script>` / Worker `importScripts` / Node `require`（UMD）；
- 全部逻辑在浏览器本地运行；
- 设计目标：AI 执任意一方时都能防住 VCF/VCT/双三，并抓住对手失误，而不是追求理论必胜（五子棋先手理论必胜）。

启动：

```powershell
python -m http.server 8000
# 浏览器打开 http://localhost:8000/
```

直接 `file://` 打开会失去 Worker 并行，只剩单线程回退，棋力明显下降。

---

## 2. 常用命令

```powershell
# 引擎回归
node test/gomoku-engine.test.mjs

# 战术回归（当前 31 条，硬门槛）
node test/gomoku-tactics.test.mjs

# 战术基准 / 逐条输出
node bench/tactics.mjs
node bench/tactics.mjs --verbose

# 裁判基准：两个配置在同一局面上的选点质量
node bench/match.mjs --positions 12 --ref-depth 10
node bench/match.mjs --positions 12 --tactical

# 对战记录回放（守 ±WIN_SCORE/2 假分回归，表格同时报告是否送 VCF）
node bench/records.mjs --plies 16,18,20
node bench/records.mjs

# 语法检查
node --check js/gomoku-engine.js
node --check js/gomoku-app.js
node --check js/gomoku-worker.js
```

注意：在某些沙箱/受限环境里，`node --test test/` 会因为测试 runner 需要 spawn 子进程而被拒绝（`spawn EPERM`）。直接运行两个测试文件即可，效果等价。

**硬门槛：任何改动都不能让 `test/gomoku-tactics.test.mjs` 低于 31/31。** 目前 0% / 50% / 100% 进攻强度下都是 31/31。

---

## 3. 目录与职责

| 路径 | 职责 |
| --- | --- |
| `index.html` | 页面结构、棋盘 canvas、控制区（速度 / 进攻强度 / 操作） |
| `css/gomoku.css` | 响应式样式；滑杆样式在 `.intensity-control` |
| `js/gomoku-engine.js` | 规则、棋形评分、评估、Alpha-Beta/TT/PVS、VCF/VCT |
| `js/gomoku-app.js` | Canvas 绘制、对局状态、Worker 池、UI 事件、速度/棋风路由 |
| `js/gomoku-worker.js` | Worker 任务入口，执行根着搜索，回包带 `id` |
| `test/gomoku-engine.test.mjs` | 引擎回归（15 条） |
| `test/gomoku-tactics.test.mjs` | 战术回归，自动读取 `bench/cases.mjs` |
| `test/selfplay.mjs` | 手动自对弈模板；检测 `NODE_TEST_CONTEXT`，`node --test` 下不会执行 `main()` |
| `bench/cases.mjs` | 共享战术用例；新增用例加这里，测试与 bench 同时生效 |
| `bench/tactics.mjs` | 战术通过率基准 |
| `bench/match.mjs` | 配置对比基准（judge / play） |
| `bench/positions.mjs` | 确定性随机中盘生成器 |
| `bench/records.mjs` | 对战记录回放；冷 TT 重算 AI 每一手，退出码守假分回归 |

自对弈模板见 `test/selfplay.mjs`；它只做手动评估，不进入自动化测试。

---

## 4. 引擎架构

### 4.1 规则与棋形

核心函数：

- `createBoard` / `checkWin` / `listCandidateMoves`
- `analyzePlacement(board,row,col,player)`：在空点试落，返回 `{score, five, fivePoints, openFour, four, openThree}`；内部会落子/撤销，使用共享 `LINE_CELLS` 缓冲，**不要嵌套调用**。
- `evaluatePattern`：`analyzePlacement(...).score`。
- `levelOf(analysis)`：
  - 5 级：直接成五
  - 4 级：活四/双四、四三、双活三（`fivePoints >= 2` 或 `fivePoints >= 1 && openThree >= 1` 或 `openThree >= 2`）
  - 3 级：普通冲四或活三

棋形识别方式（不要退回“只数连续子”）：

- 每个方向取落点两侧各 4 格，共 9 格；
- 5 格窗口内“4 枚己方 + 1 空点”= 一个成五点，因此连四、冲四、跳四都能识别；
- 6 格模板（base-3 编码）识别活三/跳三：`011100`、`001110`、`010110`、`011010`；
- `fivePoints` 按**不同空点**去重：两个四共用同一个成五点只算一个威胁，不能算双四。

### 4.2 静态评估

`evaluateBoard(board, player)`：

- 双方各取前三威胁分，按 `1 / 0.2 / 0.05` 加权；
- 每个 4 级威胁点加 `activeStyle.levelFour`（默认 10,000，最高 14,000）；
- 每个 `score >= SCORES.openThree`（10,000，即四/活三级）的威胁点再加 `THREAT_BREADTH`（1,500，最多 20 个），双方对称。这是 top3 在多威胁点局面下饱和的修正；仍是点级统计，不是按线去重。
- **换色反对称**：`raw = own - threat`，双方用同一个系数 1.0。不要给对手乘大于 1 的系数 —— `searchRootMove` 只返回白方视角分，黑方靠取最小来用，非对称系数会让黑方实际变成「自攻 1.1、防白 1.0」，两色不再是同一个棋手（minimax 本身自洽，坏在缺少镜像）。`test/selfplay.mjs` 之外的对称性验证方法见第 9 节；
- 结果夹在 `±WIN_SCORE/2`，保证真实连五分永远高于静态分。

风格权重集中在 `STYLE_PRESETS` 和 `setAttackIntensity(0..1)`。`moveOpponent` 只用于根着/节点的着法排序，按各自视角计算，对双方等价。风格变化必须清空置换表（`ttFlag.fill(0)`），否则旧权重下的缓存分数会串用。

### 4.3 搜索

- `searchRootMove(board, move, player, depth)`：根着搜索；**分数始终是白方视角**。
- `alphaBeta(...)`：白方最大化、黑方最小化；Zobrist 双键 + 直接映射 TT（`2^17`）；PVS 零窗口探测；TT move 优先排序。
- `getSearchMoves`：强制着法优先（成五、挡五、任意造四、4 级威胁、对手 4 级点），再按棋形分补足到 4 个，强制着最多 6 个。
- `SEARCH_BRANCH_LIMIT` 默认 4。试过 5：同机 3 个中盘 × 12 根着 D10，节点/时间约 2.4×；4 局 D8 自对弈 2–2 且全部黑胜，没有可辨收益，已回退。再想加宽，先补一个能分辨小改动的裁判。
- `leafScore`：`|eval| >= 10,000` 时进入 `resolveThreats` 静止搜索。
- 静止搜索的「四」层在静态评估前必须先补上对手被迫的成五挡点（`fivePointsThrough`）。缺这一步时，未挡的成五点会让 `evaluateBoard` 夹到 `±WIN_SCORE/2`，假分沿 `leafScore → alphaBeta → searchRootMove` 一路传到根节点；`bench/records.mjs` 直接守这条。
- `searchDepthForMoves` 仍保留“≤20 手 8 层、>20 手 10 层”，但**应用层已不再使用**；现在应用用标准 D10 / 深度 D12 固定档。

### 4.4 VCF / VCT

- `findVcfWin`：只走造四着法，对手被迫单点挡；用于进攻和根着防守。
- `findVctWin`：把活三也作为逼着；防线点由 `OPEN_THREE_DEFENSE` 给出（连三两端，跳三端点+断点）。
- VCT 是**保守证明**：如果防守方已有成五点或造四点，直接放弃这条线；找不到不代表不存在，找到则应是真必胜。
- VCT 防守只在**安静根着**上运行（根着自己造出四/活三时，对手必须先应这手，VCT 前提不成立）。安静根着额外用 `VCT_DEFENSE_NODES`（1,000）检查对手 VCT；400→1000 实测约 +17% 时间（VCT 搜索不计入 alpha-beta 节点）。
- 不要在没有新测试的情况下删除这些保守检查，否则会把“看起来像胜”的线路当成必胜。

### 4.5 黑方第三手小开局库

- `findOpeningMove(board, player)`：只在黑方第三手、棋盘恰好两子（黑天元 + 白第二手）时生效；
- 白第二手在正交邻位 → 花月（Kagetsu）：黑第三手取白子旁的对角点；
- 白第二手在对角邻位 → 浦月（Ugetsu）：黑第三手取与白子同列、以中心行镜像的点；
- 这是连珠定式的简化版；本项目是 freestyle 无禁手，**只借第三手，不套后续必胜树**；
- 不在定式内、白第二手更远、或棋盘已超过两子时返回 `null`，回到正常搜索。

---

## 5. 应用层

### 5.1 速度档

- 标准：全程 D10；
- 深度：全程 D12；
- 快速 D8 已移除；旧的 `gomoku-speed=fast` 会迁移为标准 D10；
- 自对弈演示固定标准 D10，速度切换在该模式下禁用；
- 默认标准 D10；
- 选择存在 `localStorage` 的 `gomoku-speed`。

### 5.2 执子颜色与自对弈

- UI：`input[name="human-color"]`，1=你执黑，2=你执白，`self`=自对弈演示；AI 执另一方，黑方永远先行；
- 单人对局的执子颜色存在 `localStorage` 的 `gomoku-color`；对局/演示模式存在 `gomoku-mode`（`human` / `self`），切回单人对局时恢复原执子颜色；
- `HUMAN` / `AI` 是动态变量，`currentPlayer` 初始为 1（黑方）；
- AI 执黑时首手直接下天元，并在 `resetGame` / 初始化后调度 `aiMove`；
- 自对弈中 `isAiPlayer(player)` 对黑白双方都为真，`makeMove` 后连续调度 `aiMove`；点击与悬停只走 `isHumanPlayer`；
- **所有颜色相关 UI 用实际颜色判断**（`player === 1` 才是黑），不要用 `HUMAN`/`AI` 判断黑白；
- `evaluateInParallel` 排序：白方降序，黑方升序（`searchRootMove` 是白方视角）；
- 悔棋后按剩余手数奇偶恢复轮到谁：`history.length` 偶数轮黑、奇数轮白。

### 5.3 进攻强度滑杆

- 单人对局 UI：`#attackIntensity`，范围 0–100，步长 5；
- 自对弈 UI：`#blackIntensity` / `#whiteIntensity`，同样 0–100、步长 5，按当前行棋方取 `intensityFor(player)`；
- 0% = 原均衡；100% = 原进攻；
- 插值参数见 README 的“棋风”表；
- 单人对局值存在 `localStorage` 的 `gomoku-attack`，自对弈两色分别存在 `gomoku-selfplay-black` / `gomoku-selfplay-white`；
- 旧 `gomoku-style=attack` 会迁移为 100%；
- 自对弈滑杆在思考期间仍可调，新值从该方下一手生效；
- 滑杆只改静态聚合、根着排序、VCT 进攻预算；**不改**立即成五/挡五、强制候选、VCF/VCT 防守。

### 5.4 Worker 池

- `POOL_SIZE = max(1, min(8, hardwareConcurrency - 1))`；
- 常驻 Worker，任务队列 + 动态领取；不要退回“每个任务 new Worker/terminate”；
- 任务消息：`{ id, board, player, candidates, depth, style|intensity }`；
- 回包：`{ id, results }`，主线程用 `id` 丢弃过期结果；
- `cancelAnalysis()` 会关闭池并把 `workerPool` 置空；下一次分析重建；
- Worker 报错会替换；不要在多处同时创建池。

### 5.5 根着

- 主线程先算全盘空位分（`scoreMove`）；
- 根着 = `getSearchMoves(...)` 的强制着法 + 静态高分，共 **8 个**（`ROOT_LIMIT`）；8 个正好在 7–8 个 Worker 上跑一轮，judge 实测 12 与 8 选点质量相同、12 多花约 39% CPU；
- 每个根着一个 Worker 任务，池动态调度；
- 同分根着随机选一个，避免每局完全重演。

---

## 6. 不可破坏的约束

1. **不添加超时/时间预算**：用户明确要求“不做超时限制”。不要引入 `timeMs`、deadline、iterative-deepening 超时中断；搜索算完为止。若要加，先得到用户明确同意。
2. **零依赖**：不引入 npm 包、CDN、构建工具；浏览器直接可跑。
3. **UMD/Worker 兼容**：引擎必须同时能被 `require`、`<script>`、`importScripts` 加载；Worker 依赖全局 `GomokuEngine`。
4. **战术用例是硬门槛**：至少 31/31；新增战术逻辑应先在 `bench/cases.mjs` 加用例。
5. **安全阀不能弱化**：立即成五、挡五、强制四/4 级候选、VCF/VCT 防守，不能因为棋风滑杆或评估调参而删除。
6. **默认行为保持均衡**：进攻强度默认 0%；除非用户明确要求，不要把默认改成进攻。
7. **分数视角**：`searchRootMove` 永远返回白方视角分数；给黑方写选点逻辑时按升序取（越小对黑方越好）。
8. **TT 与风格**：风格变化必须清空 TT；TT 键只含棋盘，不含风格。
9. **不要提交 commit**，除非用户明确要求。工作区可能包含多轮未提交改动。

---

## 7. 修改指南

### 加战术用例

在 `bench/cases.mjs` 的 `cases` 数组里加对象：

```js
{
    name: '...',
    check(engine) {
        const current = board(engine, [[7, 6, 2], ...]);
        const result = engine.findVctWin(current, 2);
        return result ? true : 'no VCT found';
    }
}
```

同时自动进入 `test/gomoku-tactics.test.mjs` 和 `bench/tactics.mjs`。不要只改其中一处。

### 改评估权重

- 只改 `evaluateBoard` / `scoreMove` 的聚合逻辑，不要动棋形基础分（`SCORES`）和 5 格/6 格识别，除非同时更新 README 和测试。
- 改完至少跑：
  - 0% / 50% / 100% 三档战术用例；
  - `bench/match.mjs --positions 12 --ref-depth 10`；
  - 小样本自对弈。
- 注意 TT 缓存：权重变化后要清表（`setAttackIntensity` 已做）。

### 改搜索

- 先跑 `bench/match.mjs` 记录改前基线；
- 改静止搜索/叶评估时同时跑 `bench/records.mjs --plies 16,18,20`（本地有记录时）；它直接指出根着被夹到 ±WIN/2 的假分，并在表格里报告记录着法是否送对手 VCF，比平均损失更早暴露回归；
- 任何 PVS/TT 改动都要验证冷/热 TT 分数一致（同一局面同深度重复搜索应得到相同分数）；
- 不要增加每个节点的分配；当前性能瓶颈是 `analyzePlacement`，历史上一次朴素重写让 D10 慢了 5 倍。

### 改 UI

- 控制区编号目前：01 对局、02 强度与棋风、03 操作；
- 新增控件后要同步：
  - `updateStatus()` 的禁用逻辑；
  - `syncOptionAvailability()`；
  - `localStorage` 读写；
  - README 的操作说明。
- 现有交互：落子前 `hoverPoint` 半透明预览（`mousemove`/`mouseleave`）、`R` 重开、`U` 悔棋；AI 完成后 `searchStatus` 显示 `D10 · 8R · 62kN · 0.8s` 形式的搜索统计（`lastSearchMeta`）。
- DOM 级验证可以用假 DOM + 假 Worker（见第 9 节），避免依赖真实浏览器。

---

## 8. 性能与基准（参考值）

Node 单线程、冷 TT、3 个随机中盘、**8 个根着**：

| 深度 | 总耗时 | 最慢单根着 | 节点数 |
| ---: | ---: | ---: | ---: |
| D10 | ~6.1 s | ~0.74 s | ~62k |
| D12 | ~26.5 s | ~3.1 s | ~252k |

浏览器 7–8 个 Worker、8 个根着一轮后，大致：

- 标准 D10：0.8–1.5 秒/手（冷 TT，热起来会快）；
- 深度 D12：3–6 秒/手（同机 D12 最慢单根着约 3.1 s）；
- 自对弈固定标准 D10：约 118 秒/局、64 手（历史样本）。

性能判断以“同机改前/改后对比”为准，不要拿不同机器/不同局面的绝对数字下结论。

---

## 9. 测试与自对弈方法

### 裁判基准

`bench/match.mjs` 默认用深度 10 的参考搜索给两个配置的选点打分，报告 mean loss / median / best-move / blunders / ms per move。

注意：

- `--mode play` 受先手优势主导，接近 50% 只说明分不出，不代表一样强；
- 随机中盘里两个配置经常选同一手，全 0 是正常结果；用 `--tactical` 或更多样本拉开差距；
- `bench/match.mjs` 的 profile 支持 `depth=`、`roots=`、`vcf=`、`engine=`、`intensity=`；参考搜索和局面池固定用仓库引擎，所以不同 `engine=` 副本的分差可比。比较两个都不同于仓库引擎的变体时，用 `--ref-engine` 指向一个固定副本，避免“谁正好是参考引擎谁占便宜”。要测棋风用 `intensity=`，并用 `--ref-intensity` 把参考放在中立档（0 vs 100 用 50）。

### 自对弈 harness（`test/selfplay.mjs`）

仓库里已有模板，手动运行：

```powershell
node test/selfplay.mjs --help
node test/selfplay.mjs --openings 6
node test/selfplay.mjs `
  --a "name=attack,depth=8,roots=12,intensity=100" `
  --b "name=weak,depth=6,roots=8,vct=0" `
  --openings 6
```

profile 字段：`name / engine / depth / roots / vcf / vct / intensity`，文件顶部注释有完整说明。要点：

- 两个 profile 各自**独立加载引擎模块**（清 `require.cache`），避免共享 TT / 全局风格；
- 每步顺序：己方成五 → 挡对方五 → VCF → VCT → 静态前 N 根着 + `searchRootMove`；
- 白方按分数降序，黑方按分数升序（`searchRootMove` 是白方视角）；
- 固定黑中宫 + 固定白方开局，交换执黑，默认最多 80 手；
- 输出总胜负、分执黑/执白胜负、平均手数/耗时、各来源（win/block/vcf/vct/search）计数；
- 样本至少 6–20 局，小样本不要下强结论。

弱黑对照：`--b "name=weak,depth=6,roots=8,vct=0"`。历史结果：进攻 100% 白 vs 弱黑 6–0；均衡白 vs 同一弱黑 1–3–2；进攻白 vs 均衡黑 3–3（都是小样本）。

`node --test` 会递归执行 `test/` 下的所有 `.mjs`，所以模板用 `NODE_TEST_CONTEXT` / `execArgv` 检测测试 runner，在测试环境中不执行 `main()`；它会被当作一个空测试文件加载，但不会跑对局，回归计数仍以 15 条引擎 + 31 条战术为准。它是手动评估工具，不是回归测试。

### 换色对称性验证

叶子评估必须换色反对称，`test/gomoku-engine.test.mjs` 里有一条常驻回归（15 条中的第 8 条）。手工复验的方法：

- 取一个局面 `B`，构造换色局面 `B'`（`B'[r][c] = B[r][c] === 0 ? 0 : 3 - B[r][c]`）；
- 对同一着法，`searchRootMove(B, move, 2, d).score` 应等于 `-searchRootMove(B', move, 1, d).score`；
- `evaluateBoard(B, 2)` 应等于 `-evaluateBoard(B', 2)`。

注意要先把 TT 清掉再比较冷分（`setAttackIntensity(0.37)` 后再 `setAttackIntensity(0)`），否则热 TT 会掩盖失配。曾经 `own - 1.1 * threat` 就是在这里被抓住的：depth 1 就有 24/48 对根着分不满足反对称。

### DOM 级验证

可以用 Node `vm` + 假 `document`/`canvas`/`Worker` 跑 `gomoku-app.js`：

- 假 Worker 收到 `{id, board, player, candidates, depth}` 后同步调用引擎并回包；
- 点击 canvas 中心（600×600 时 margin 27、cell 39，中心 300,300）；
- 轮询 `#moveCount` 是否为 `2`；
- 可验证标准/深度两档、滑杆、重开后的 Worker 池重建。

---

## 10. 已知限制 / 待办

- VCT 是保守版：防守方有反四时直接放弃，可能漏掉一些真实胜；不是完整 threat-space search。
- VCT 防守只查安静根着，不模拟“我方造威胁、对手被迫应”的线路。
- 只有黑方第三手的花月/浦月小开局库；白方前几手仍靠搜索，固定开局下容易重复。
- 静态评估是“点级 top3 + 4 级点计数 + 威胁点广度”，仍会高估同一线上的多个点；还不是按线去重。
- 静止搜索的四层只补一个被迫挡点；若这个挡点本身给防守方造出新的成五点，评估仍可能夹到 ±`WIN_SCORE/2`（少见，但别把这种值当成真分；`bench/records.mjs` 会把夹取值标出来）。
- TT 是直接映射、无 aging；风格切换清表。
- 没有时间预算（产品决定，不要加）。
- 自对弈样本仍偏小，棋力结论要谨慎。

可能的下一步（按价值排序）：

1. 进攻强度 25/50/75/100 各跑一批弱黑/同级，找默认值；
2. 白方开局库（4–6 手）；
3. 按“威胁等级”拆分对手权重，避免进攻模式忽视黑方慢速活三；
4. 完整 VCT 防守 / 线级威胁评估。

---

## 11. 交接检查清单

开始：

- [ ] `git status` / `git diff` 看清未提交改动
- [ ] 读 `README.md` + 本文件
- [ ] 跑 `node test/gomoku-engine.test.mjs` 和 `node test/gomoku-tactics.test.mjs` 确认基线

提交前（如果用户要求提交）：

- [ ] 战术 31/31（至少 0% 和 100% 两档）
- [ ] 引擎测试 15/15
- [ ] `node --check` 三个 JS 文件
- [ ] `git diff --check`
- [ ] 用户可见行为变化同步到 README
- [ ] 不引入依赖、不加超时
