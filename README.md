# 五子棋 | Gomoku

一款基于原生 HTML、CSS 与 JavaScript 的 15×15 五子棋。玩家可选择执黑或执白，AI 执另一方；也可以切换到自对弈演示，黑白双方都由标准 D10 AI 执子，两边的棋风分别调节。黑方先行。无需 CDN 或第三方运行时依赖。

A 15×15 Gomoku game built with native HTML, CSS, and JavaScript. The player may take Black or White and the AI takes the other side, or switch to a self-play demo where both colours are driven by the standard D10 AI with independently adjustable styles. Black moves first. No CDN or third-party runtime dependencies are required.

## 启动 | Run

需要 Python 3。进入项目目录并运行：

Python 3 is required. From the project directory, run:

```powershell
python -m http.server 8000
```

浏览器打开 <http://localhost:8000/>。仓库不包含 `serve.py`（它和 `start.bat` 一样被 `.gitignore` 忽略）；如果本地保留了可选的记录服务器，可用 `python serve.py 8000`，对局结束后才会显示“导出记录”并直接写入 `records/`。使用普通静态服务器或直接 `file://` 打开时，该选项不显示。

Open <http://localhost:8000/> in a browser. The repository does not ship `serve.py` (it is git-ignored like `start.bat`); if you keep the optional local record server, run `python serve.py 8000` and the post-game **Export record** button appears and writes straight into `records/`. With a plain static server the game still works, but the export option is hidden. Opening via `file://` loses Worker parallelism and the weaker single-threaded mode takes over.

## 对局操作 | Game Controls

- 对局模式可选择“你执黑”“你执白”或“自对弈演示”。自对弈中黑白双方都由 AI 自动行棋，固定使用标准 D10；黑白双方分别用“黑方棋风 / 白方棋风”两根滑杆独立控制进攻强度。
- 点击棋盘交叉点落子；支持重新开始、悔棋、计时、步数统计和胜负提示。
- “思考速度”可选标准 D10、混合 D10→D12、深度 D12 三档（快速 D8 已移除）。标准与深度为固定深度；混合档先按 D10 搜索，最高分与次高分分差不超过 1000 时，分差在 1000 以内的根着统一再加深 2 层到 D12，再从中选点。自对弈固定使用标准 D10。“进攻强度”是一根 0%–100% 的滑杆，0% 为均衡、100% 为强攻。默认标准档，并记住上次选择。
- 新增“候选扩展”复选框：开启时搜索在根着前两层额外保留 level-3 候选（新版行为）；关闭则回到旧版 4 候选。只影响并行搜索，默认开启，记在 `gomoku-level3`。
- 落子前悬停会显示半透明预览；`R` 重新开始、`U` 悔棋；AI 完成后状态栏显示深度和根着数（混合档加深时显示 `D10→D12 · 8→2R`），以及节点数和耗时。
- 对局结束后，只有检测到本地 `serve.py` 记录服务器时，结算弹窗才显示“导出记录”；导出会写入 `records/gomoku-*.json`。
- 导出的 JSON 保留格式版本、导出时间、棋盘尺寸、双方身份、胜负结果和每手的序号、颜色及坐标，不包含搜索遥测。

- Choose **you play Black**, **you play White**, or **self-play demo**. In self-play both colours move automatically with the standard D10 AI, and separate **Black style / White style** sliders control each side's attack intensity.
- Click an intersection to place a stone. Restart, undo, timer, move count, and win/draw feedback are supported.
- **Speed** offers Standard D10, Hybrid D10→D12 and Deep D12 (Fast D8 was removed). Standard and Deep are fixed; Hybrid searches at D10 first, and when the best and second-best root scores differ by at most 1000, every root within that margin is searched two plies deeper to D12 and the move is chosen from those deeper results. Self-play always uses Standard D10. **Attack intensity** is a 0%–100% slider (0% balanced, 100% all-out attack). The default is Standard, and the last choice is remembered.
- A new **Candidate expansion** checkbox keeps level-3 moves near the root (the new behaviour); clearing it restores the old four-candidate search. It only affects parallel search, defaults to on, and is stored as `gomoku-level3`.
- Hovering shows a translucent placement preview; `R` restarts and `U` undoes; after the AI moves, the status bar shows the depth and root count (Hybrid shows `D10→D12 · 8→2R` when deepened), plus nodes and elapsed time.
- After the game ends, **Export record** appears only when the local `serve.py` record server is detected; exports are written directly to `records/gomoku-*.json`.
- Exported JSON keeps the format version, export time, board size, player identities, outcome, and each move's ply, colour, and coordinates; it omits search telemetry.

## 评估函数与极大极小搜索 | Evaluation and Minimax

评估模式通常分两步：先在主线程对棋盘上的**全部空位**评分，再把强制着法与高分根着（8 个）交给 Worker 池按所选档位运行极大极小搜索。选择混合档时再增加一步：若最高分与次高分分差不超过 1000，就把距最高分不超过 1000 的所有根着（含同分）统一再搜深 2 层，并只在这些复搜结果中选点；标准与深度档不加深。己方立即成五和必须阻挡对手成五的着法会优先处理；两者都不存在时，先尝试一次连续冲四（VCF）强制搜索，见下文。

Evaluation mode normally has two stages: score **every empty point** on the main thread, then search the forcing moves plus the best eight roots with the Worker pool at the selected tier's depth. The Hybrid tier adds a third stage: if the best and second-best scores are within 1000, every root within 1000 of the best (ties included) is re-searched two plies deeper and the move is chosen only among those deeper results; Standard and Deep do not deepen. An immediate win or a move that blocks an opponent's immediate win is handled first; when neither exists, a continuous-four (VCF) search runs before minimax.

### 棋形评分 | Pattern Scores

对一个候选点，程序分别试算己方与对手在该点落子后的棋形。每个方向取落点两侧各 4 格：5 格窗口里“四枚己方子 + 一个空点”即为一个成五点，因此连四、冲四、跳四都能识别；6 格模板再识别活三与跳三（`X_XX`、`XX_X`）。基本分如下；每个方向的分数会累加：

For each candidate, the engine evaluates both players' shapes through the point. Each direction reads four cells on either side: a 5-cell window with four own stones and one empty point is a five point, so contiguous fours, closed fours and broken fours are all recognized; six-cell templates then catch live threes and jump threes (`X_XX`, `XX_X`). Scores below are added across directions:

| 棋形 / Pattern | 分值 / Score |
| --- | ---: |
| 连五及以上 / Five or more | 1,000,000,000 |
| 活四 / Open four | 100,000 |
| 双活四额外奖励 / Double-open-four bonus | +500,000 |
| 双四额外奖励（双冲四，或活四+冲四） / Double-four bonus | +400,000 |
| 四三额外奖励（冲四+活三） / Four-plus-open-three bonus | +300,000 |
| 冲四 / One end blocked, four in a row | 10,000 |
| 活三 / Open three | 10,000 |
| 双活三额外奖励 / Double-open-three bonus | +30,000 |
| 眠三 / One end blocked, three in a row | 1,000 |
| 活二 / Open two | 1,000 |
| 眠二 / One end blocked, two in a row | 100 |

最终落点评分为：己方棋形分 + 对手棋形分 × 当前对手权重 + 原版位置表分。对手权重由棋风滑杆控制，默认 0% 为 1.0，不再额外放大对手威胁；100% 时降到 0.9。位置表提高中心区域的优先级；双活三/双活四/双四/四三奖励在同一落点的多个方向形成相应棋形时触发（双四与四三都是必胜形，因此排在单个活四之上）。`XX_XX` 这类隔空四按冲四计分；若两处四共用同一个成五点，只算一个威胁，不会误判成双四。

Final move score = own pattern score + opponent pattern score × the current opponent weight + the original positional-table score. The slider controls that weight: it is 1.0 at the default 0% and falls to 0.9 at 100%, so the default no longer boosts the opponent's threats. The positional table favors central points. Double-threat bonuses apply when a move creates the corresponding patterns in multiple directions; a double four and a four-plus-open-three are forced wins, so both rank above a lone open four. A gap such as `XX_XX` is scored as a four; when two fours share the same completion point they count as one threat, not a double four.

静态局面评估不再只看“单点最强威胁”：双方各取前三威胁分，按 1 / 0.2 / 0.05 加权，再加上 4 级威胁点计数（每个 10,000）。一个活三的两个延伸点会各自形成活四，只看最高分时它们会饱和；加入计数后，两个独立活三才会明显高于一个活三。双方还各统计“四/活三”级威胁点的个数，每多一个加 1,500（上限 20 个），作为威胁广度的对称项：top3 在多威胁点局面下会饱和，而这一项看的是“有多少个点已经能造四或活三”。它仍然是点级统计，不是按线去重。

The static evaluation no longer reads only the single strongest point threat. Each side's top three threat scores are weighted 1 / 0.2 / 0.05, and every level-4 threat point adds 10,000. Both extension points of one live three score highly and would otherwise saturate the maximum; with the count, two separate live threes clearly outrank one. Each side also counts its four-or-live-three threat points and adds 1,500 per point (capped at 20) as a symmetric breadth term: top three saturates when threats are spread over several points, while this term asks how many points already make a four or a live three. It is still point-level, not deduplicated by line.

### 棋风 | Play Style

“进攻强度”滑杆把对手权重、4 级奖励和 VCT 进攻预算从均衡线性插值到强攻：

The attack-intensity slider interpolates the opponent weight, the L4 bonus and the VCT attack budget from Balanced to all-out Attack:

| 强度 / Intensity | 静态落点对手权重 / Point opp. | 4 级奖励 / L4 bonus | VCT 预算 / VCT nodes |
| ---: | ---: | ---: | ---: |
| 0% | 1.0 | 10,000 | 1,200 |
| 50% | 0.95 | 12,000 | 1,500 |
| 100% | 0.9 | 14,000 | 1,800 |

叶子评估必须换色反对称：`evaluateBoard` 对双方都用「己方威胁 − 对手威胁」，不再给对手乘一个大于 1 的系数。此前的 `own − 1.1 × threat` 只有白方视角成立（白方防 1.1）；`searchRootMove` 永远返回白方视角分，黑方靠最小化同一个数来用，于是黑方实际变成「自己进攻 1.1、防白 1.0」——同一档位下黑白不再是同一个棋手（minimax 本身两种写法都自洽，问题在于两色不再互为镜像）。`moveOpponent` 只用于静态落点评分（根着排序和单线程回退），由双方各自按自己的视角计算，对两色等价；搜索内部的候选排序固定按 1.0 计入对手威胁，不随棋风偏移。默认 0% 时 `moveOpponent` 为 1.0，滑杆升到 100% 时降到 0.9。

The leaf evaluation must be antisymmetric under a colour swap: `evaluateBoard` uses "own threats − opponent threats" for both sides instead of multiplying the opponent by a factor above one. The old `own − 1.1 × threat` only held from White's side; `searchRootMove` always returns White's value and Black minimises that same number, so Black effectively attacked at 1.1 and defended at 1.0 — the two colours stopped being the same player at the same setting (minimax is self-consistent either way; the defect is the missing mirror image). `moveOpponent` is now used only for static point scoring (root ranking and the single-threaded fallback), and each side computes it from its own point of view, so it is equivalent for both colours. Candidate ordering inside the search stays at a fixed 1.0 opponent weight instead of following the style. It is a neutral 1.0 at the default 0% and falls to 0.9 at 100%.

无论滑杆在哪一档，立即成五/挡五、强制候选、VCF 与 VCT 防守都不变；改变的只是静态聚合（4 级奖励）、静态落点评分中的对手权重和进攻 VCT 预算。搜索内部的候选排序固定按 1.0 计入对手威胁。默认 0%，静态落点评分的对手权重为 1.0，不再额外放大对手威胁（旧版的 1.2 已移除）。

自对弈演示模式固定使用标准 D10，并为黑白双方各提供一根棋风滑杆。每一手轮到哪一方，就用哪一方的滑杆值设置引擎权重；两套取值互不影响，分别保存在 `gomoku-selfplay-black` 与 `gomoku-selfplay-white`。演示进行中也可以调整滑杆，新取值从该方的下一手开始生效。

At any slider position, immediate wins/blocks, forced candidates, VCF and VCT defense are unchanged; only the static aggregation (L4 bonus), the opponent weight in static point scoring and the VCT attack budget move. Candidate ordering inside the search uses a fixed opponent weight of 1.0. The default is 0%, with a neutral opponent weight of 1.0 in static point scoring; the old 1.2 boost has been removed.

The self-play demo always runs at Standard D10 and exposes one style slider per colour. When a side is to move, its own slider sets the engine weights, so the two settings never leak into each other; they are stored as `gomoku-selfplay-black` and `gomoku-selfplay-white`. The sliders stay editable during the demo and the new value takes effect from that colour's next move.

进攻强度 100% 目前仍属实验区间：它把对手权重降到 0.9，并给出最高的 4 级奖励和 VCT 预算，更愿意做自己的三/四，但也可能忽视黑方的慢速发展。旧版 100%（对手权重 1.0）在弱黑测试里明显更好（6–0 对 1–3–2），同级对抗大致持平；新的 0.9 档需要重新评估。

100% is still experimental: it lowers the opponent weight to 0.9 and uses the highest L4 bonus and VCT budget, so it prefers building its own threes and fours and may tolerate Black's slower build-up. The old 100% setting (opponent weight 1.0) was clearly better against a weaker Black (6–0 versus 1–3–2), while equal-strength games were roughly even; the new 0.9 setting still needs evaluation.

### 黑方第三手开局库 | Black third-move book

AI 执黑时，黑 1 走天元；如果白 2 在正交邻位，黑 3 走花月（Kagetsu）定式点；如果白 2 在对角邻位，黑 3 走浦月（Ugetsu）定式点。之后立即回到正常搜索，不套用连珠的后续必胜树。

When the AI is Black, it opens at the centre. If White's second stone is orthogonally adjacent, Black 3 follows the Kagetsu pattern; if it is diagonally adjacent, Black 3 follows Ugetsu. The game returns to normal search immediately afterwards; the later renju winning tree is not used.

这是连珠定式的简化版，而本项目是 freestyle 无禁手，所以只借用第三手，不宣称后续必胜。

This is a simplified renju book. The project is freestyle (no forbidden moves), so only the third move is borrowed; no later forced win is claimed.

### 极大极小与 Alpha-Beta | Minimax and Alpha-Beta

应用层提供三档速度，根着也计为一层：

The application offers three speed tiers; the root move also counts as one ply:

| 模式 / Mode | 搜索方式 / Search |
| --- | --- |
| 标准 / Standard | 固定 10 层 / fixed D10 |
| 混合 / Hybrid | 基础 10 层；前两名分差 ≤1000 时相关根着到 12 层 / base D10, close roots to D12 |
| 深度 / Deep | 固定 12 层 / fixed D12 |

引擎内部仍保留 `searchDepthForMoves` 的“≤20 手 8 层、>20 手 10 层”分档，但应用、基准和单线程回退都不再依赖它（仅保留旧接口和单测）。混合档触发加深时，同分或接近最高分的根着全部进入更深复搜，仍同分时再随机挑一个；标准/深度档以及混合档未触发时，直接在对应深度的同分根着中随机，否则同一开局每次都会重演同一盘棋。

The engine still keeps `searchDepthForMoves` ("8 plies up to move 20, 10 after") only as a legacy API and unit test; the app, benchmarks and single-threaded fallback no longer use it. In Hybrid mode, when deepening triggers, every root tied or close to the best is re-searched deeper and remaining ties are picked at random; in Standard/Deep or when Hybrid does not trigger, tied roots at that depth are picked at random so every game does not replay the same line.

白方节点最大化局面分，黑方节点最小化局面分。每层只考虑靠近已有棋子的候选点。候选生成是威胁优先的：能让己方成五的着点只搜索它自己，对手的成五点只搜索挡点；任何能造出成五点的着法（连四、冲四、跳四）、双四/四三/双活三这类 4 级必胜形，以及对手的 4 级威胁点，无论评分排名第几都一定进入候选；根着前两层还会额外保留双方的 level-3 着法，用来看见“安静准备手 → 下一手 VCF”；其余候选按棋形分排序补足到前 4 个，因此分支数通常仍是 4，最多 6。叶节点用「己方前三威胁加权 + 4 级点奖励 − 对手同项」评估，两侧分别只按自己的棋形计算，互不掺入，且对双方严格零和；结果被夹在 ±`WIN_SCORE / 2` 之内，保证任何静态局面都不会超过真实的连五分。

The first two plies also keep level-3 moves for both sides, so a quiet setup that becomes a VCF on the next move is not pruned; the branch is still usually four and at most six.

只要叶节点的评估绝对值达到「冲四」量级（10,000，即棋盘上已经出现三级以上棋形），就进入**静止搜索**：先处理成五威胁——轮走方能成五直接判胜，对手只有一个成五点就必须挡掉（最多延伸 4 手），有两个成五点则判负；没有成五威胁时再看「四」这一层，只在对手的造四点、以及自己的造四点里各挑一到两个，各补一手，并把因此产生的成五点按对手的被迫挡点补上，再静态评估取最优。四这一层只做一层：递归版本实测要贵约 8 倍，而在没有时间预算的前提下付不起。缺了“先挡成五点”这一步，未挡的成五点会让静态评估夹到 ±`WIN_SCORE / 2`，这个假分会一路传到根节点。

没有这层时，被夹到边界的叶子全都等于同一个 −`WIN_SCORE / 2`，搜索在视界边缘分不出"必败"和"还挡得住"，只能按着法顺序瞎选。

A leaf whose score reaches the four level (10,000, i.e. a three or better already exists) runs a **quiescence search**. Five threats come first: a side to move that can complete a five wins, a single opponent five point must be blocked (up to four extra plies), and two opponent five points are a loss. With no five threat left, one four layer follows: the opponent's four-making points and the engine's own are each tried (one or two of them), the forced block of the five point it creates is played, and only then a single static score is taken. The four layer is deliberately one ply deep — the recursive version measured about eight times slower, which is unaffordable without a time budget. Without the forced block, the unblocked five point makes the static evaluation clamp to ±`WIN_SCORE / 2`, and that fake score travels all the way up to the root.

Without this layer every clamped leaf equals the same −`WIN_SCORE / 2`, and the search cannot tell "lost" from "still defendable" at the horizon, so it picks by move order.

Alpha-Beta 维护当前路径上的上界 `alpha` 与下界 `beta`。当 `beta <= alpha` 时，剩余兄弟分支不可能改变已选结果，因此提前停止该分支搜索。搜索还带一张 Zobrist 双键校验的置换表：同层精确值直接返回，下界/上界只在能剪枝时使用；兄弟节点用 PVS 零窗口探测，只有分数落在窗口内才重新全窗口搜索。根着先取强制着法，再按全盘评分补足到 8 个，交给常驻 Worker 池动态领取；Worker 数量受设备并发数约束，最多 8 个。混合档第一批全部返回后，若触发加深，主线程再把接近最高分的根着作为第二批任务送到 Worker 池，按 D12 复搜。

Alpha-Beta tracks the current path's lower bound (`alpha`) and upper bound (`beta`). When `beta <= alpha`, remaining sibling branches cannot change the decision, so that branch is pruned. A Zobrist-keyed transposition table returns exact values at sufficient depth and uses lower/upper bounds only when they prune; PVS probes later siblings with a null window and re-searches only when the score lands inside the window. Root moves are the forcing moves first, then the best full-board scores up to eight, pulled by a persistent Worker pool subject to the device's available concurrency (at most eight). In Hybrid mode, after the first batch returns, a triggered round sends the close roots back to the pool for a D12 re-search.

若浏览器无法创建 Worker（例如直接通过 `file://` 打开），程序会回退到单线程 `chooseEvaluationMove`：先成五/挡五，再 VCF/VCT，最后按全盘评分取最高分；棋力弱于并行搜索，完整并行请通过本地 HTTP 启动。

If the browser cannot create Workers (for example, when opened via `file://`), the game falls back to the single-threaded `chooseEvaluationMove`: immediate wins/blocks first, then VCF/VCT, then the highest full-board score. It is weaker than the parallel search; use the local HTTP server for full parallelism.

### 连续冲四搜索（VCF）| Continuous Fours (VCF)

极大极小在标准/混合档看 10 层基础深度，深度档看 12 层（混合档触发时相关根着也到 12 层），而连续冲四的胜负手经常在这些深度以外。VCF 只走能形成「四」的着法（含跳四），对手每一步都只有一个合法应手，所以整条线全程都是逼着，可以在很窄的分支下看到十几次冲四之后。找到即证明，不是估计。

- **进攻**：轮到 AI 时先跑己方 VCF，找到就按线路第一手下，不再进入极大极小。
- **防守**：每个根着在进入搜索前，先检查这手棋下完之后对手是否仍有 VCF 必胜线；有的话该根着直接判负（按线路长度折算延迟），避免把一手必败的棋排在前面。
- **正确性**：己方落子后若对手仍能直接成五，这手棋不成线（对手会先一步取胜）；对手的被迫应手也不能构成他自己的连五或新连五威胁，否则这条线作废；两个不同的成五点直接判胜。找不到只代表没找到，不代表一定没有。

Minimax uses a ten-ply base in Standard and Hybrid and twelve plies in Deep; Hybrid's triggered roots also reach twelve plies. Forcing sequences often decide the game beyond those depths. VCF plays only moves that create a four (broken fours included), so the opponent has a single legal reply at every step and the line stays forcing; narrow branching makes a dozen consecutive fours reachable. A hit is a proof, not an estimate.

- **Attack**: on the AI's turn White's own VCF runs first; a hit is played immediately without minimax.
- **Defense**: before searching, each root move is checked for whether the opponent still has a VCF win afterwards. If so the root move is scored as a loss (delayed by the line length), so a dead move is not ranked first.
- **Correctness**: a move is not forcing if the opponent can still complete a five afterwards (he would strike first), and the forced reply must neither complete a five for him nor create a new five threat; two distinct five points are an instant win. A miss only means nothing was found, not that nothing exists.

### 连续活三搜索（VCT）| Continuous Threats (VCT)

VCF 只覆盖冲四，很多杀法是“活三 → 冲四 → 活三”的组合。VCT 把造活三也算作逼着：防守方必须落在活三的防线点（连三的两个端点，跳三的端点与断点），否则攻方下一步就是活四。搜索对每个防线点都尝试，全部失败才返回一条证明。默认的进攻 VCT 仍是保守证明：攻方每次落子前先检查防守方是否已有成五点或造四点，有就放弃这条线。单次预算 1200 个节点、12 层。根着防守使用同一搜索的“处理防守方威胁”模式：安静根着仍用保守模式；根着若造出四或活三，则允许对手先有单个成五点或造四威胁，但对手必须占住这个成五点，或用冲四保持先手，之后才能继续进攻。两种根着检查都使用 1000 个节点，不再因为根着造了威胁而跳过 VCT 防守。

VCF covers continuous fours only, while many kills are "live three → four → live three". VCT treats a live three as forcing too: the defender must play one of its defense points (the two ends of a contiguous three, or the ends and gap of a jump three), otherwise the attacker makes an open four next. Every defense is tried and only a clean sweep returns a proof. The default attacking VCT is still a conservative proof: before each attacking move it abandons the line if the defender already has a five or four threat. A run is capped at 1,200 nodes and 12 plies. Root defense uses the same search in a defender-threat-aware mode: a quiet root still uses the conservative mode, while a root that creates a four or live three lets the opponent start with a single five point or a four-creating threat, provided the attacker occupies that five point or keeps forcing with a four first. Both root checks use 1,000 nodes and no longer skip a root just because it creates a threat.

## 项目结构 | Project Structure

| 路径 / Path | 说明 / Description |
| --- | --- |
| `index.html` | 页面结构 / Page markup |
| `css/gomoku.css` | 响应式界面 / Responsive styles |
| `js/gomoku-app.js` | Canvas、对局控制与 Worker 调度 / Canvas, game control, and Worker orchestration |
| `js/gomoku-engine.js` | 规则、评分、Minimax、VCF/VCT / Rules, scoring, minimax, VCF/VCT |
| `js/gomoku-worker.js` | 并行任务入口 / Parallel task entry point |
| `test/gomoku-engine.test.mjs` | 引擎回归测试 / Engine regression tests |
| `test/gomoku-tactics.test.mjs` | 战术测试（用例来自 `bench/cases.mjs`） / Tactics tests driven by `bench/cases.mjs` |
| `test/selfplay.mjs` | 手动自对弈模板（不属于自动化测试） / Manual self-play harness (not part of the test suite) |
| `bench/cases.mjs` | 共享战术用例库 / Shared tactical case list |
| `bench/tactics.mjs` | 战术通过率基准 / Scored tactical benchmark |
| `bench/match.mjs` | 配置对比基准（裁判模式 / 对局模式） / Profile comparison (judge / play) |
| `bench/positions.mjs` | 确定性局面生成器 / Deterministic position generator |
| `bench/root-screening.mjs` | 未接入应用的 D6 根着筛选实验 / Experimental D6 root screening, not used by the app |
| `bench/hybrid-match.mjs` | 纯基础档对混合加深档的直接对局 / Direct games: plain base depth vs hybrid selective deepening |
| `bench/records.mjs` | 对战记录回放与回归 / Record replay and regression |
| `serve.py`（本地可选，git 忽略） | 本地静态服务器 + 记录写入端点 / Local-only record server (git-ignored) |
| `records/` | 本地对局记录（git 忽略） / Local game records (git-ignored) |
| `.gitignore` | 忽略本机启动脚本、记录服务器与记录 / Excludes the local launcher, record server and records |

## 测试 | Tests

需要 Node.js 18 或更新版本。在项目目录运行全部测试：

Node.js 18 or later is required. From the project directory, run the whole suite:

```powershell
node --test test/
```

也可以单独运行某个文件：

A single file can also be run on its own:

```powershell
node test/gomoku-engine.test.mjs
node test/gomoku-tactics.test.mjs
```

`32/32` 是回归门槛，不是棋力评分；手动 hard tier 和 mutation 检查见下面的“基准测试”。

`32/32` is a regression gate, not a strength score; see Benchmarks for the manual hard tier and mutation check.

自对弈评估用 `test/selfplay.mjs`。`node --test` 会递归执行 `test/` 下的所有 `.mjs`，所以模板检测 `NODE_TEST_CONTEXT` / `execArgv`，在测试 runner 中跳过 `main()`；只有直接运行才会真正对局：

Self-play evaluation uses `test/selfplay.mjs`. `node --test` recursively executes every `.mjs` under `test/`, so the template detects `NODE_TEST_CONTEXT` / `execArgv` and skips `main()` inside the test runner; only a direct run actually plays games:

```powershell
node test/selfplay.mjs --help
node test/selfplay.mjs --openings 6
node test/selfplay.mjs `
  --a "name=attack,depth=8,roots=12,intensity=100" `
  --b "name=weak,depth=6,roots=8,vct=0"
```

自对弈结果受先手优势影响很大，应同时看总胜负和分执黑/执白胜负；样本至少 6–20 局。`test/selfplay.mjs` 的 profile 仍按固定 `depth` 搜索，不模拟应用里的混合加深；混合档对纯基础档的直接对局用 `bench/hybrid-match.mjs`。它会被 `node --test` 当作一个空测试文件加载，但不会执行对局；回归计数仍以 16 条引擎测试 + 32 条战术测试为准。

Raw self-play totals are dominated by the first-player advantage: read the as-black/as-white split as well, and use at least 6–20 games. Profiles in `test/selfplay.mjs` still search at a fixed `depth` and do not model the app's hybrid deepening; use `bench/hybrid-match.mjs` for direct hybrid-vs-plain games. `node --test` loads the template as an empty test file but does not play games; the real regression count remains 16 engine tests + 32 tactical tests.

## 基准测试 | Benchmarks

`bench/tactics.mjs` 跑同一套战术用例并给出通过率，作为回归闸门：

`bench/tactics.mjs` runs the shared tactical cases and reports a pass rate:

```powershell
node bench/tactics.mjs            # 32 条用例，约 10 s
node bench/tactics.mjs --verbose  # 逐条列出
```

`bench/tactics-hard.mjs` 是手动强度层，取自两条真实记录的关键局面，应保持 8/8；它守住的是“quiet setup 不被 4 候选裁掉”的回归。`bench/mutations.mjs` 用运行时生成的破坏版引擎检查 32 条是否真的覆盖对应子系统，已知缺口会列出来。两者都不进入 `node --test`：

`bench/tactics-hard.mjs` is a manual hard tier built from two real records and should stay at 8/8; it guards the quiet-setup candidate expansion. `bench/mutations.mjs` runs deliberately broken engines to check whether the 32 cases really cover each subsystem, and reports known gaps. Neither runs under `node --test`:

```powershell
node bench/tactics-hard.mjs --verbose
node bench/mutations.mjs
```

`bench/records.mjs` 重放导出的对战记录，用当前引擎重新给 AI 的每一手打分，专门守一个回归：根着分数被夹到 ±`WIN_SCORE / 2` 的假分。表格同时列出记录着法是否送对手 VCF，作诊断用。旧记录中的 `levelThreeExpansion` 会被应用；新的精简记录缺少该字段时默认开启。记录是本地数据（见 `.gitignore`），bench 会扫描 `records/` 和仓库根目录的 `gomoku-*.json`：

```powershell
node bench/records.mjs                    # 记录里每一手 AI 决策
node bench/records.mjs --plies 16,18,20   # 只看关键手，几秒钟
node bench/records.mjs --depth 10 --intensity 100 --verbose
```

`bench/records.mjs` replays exported records and re-scores the AI's decisions with the current engine. It guards one regression: a root score sitting on the ±`WIN_SCORE / 2` clamp. The table also reports whether the recorded move left the opponent a VCF, which is diagnostic. Legacy records' `levelThreeExpansion` setting is applied; new compact records omit it and default to on. Records are local data (see `.gitignore`); the bench scans `records/` and `gomoku-*.json` in the repository root.

`bench/root-screening.mjs` 是尚未接入应用的根着筛选实验：在同一批局面、同一棋风下，对比“8 个根着全部直接搜到 D10”和“先用 D6 给 8 个根着排序、保留前 4 个（同分全留）后重新搜到 D10”。它报告 D10 最优根着是否在筛选后留下、同深度分差、节点和耗时；每个根着搜索前都会清空 TT，按独立 Worker 的冷搜索计数。当前实验不保护强制根着，也不改变正式对局路径：

```powershell
node bench/root-screening.mjs --positions 4 --colors both --verbose
```

`bench/root-screening.mjs` is an experimental, app-disconnected root-screening benchmark. On the same positions and style it compares "search all eight roots directly to D10" with "rank all eight at D6, keep the top four (ties included), then re-search those survivors to D10". It reports whether D10's best root survives screening, the same-depth score loss, nodes and elapsed time. Each root starts with an empty TT, matching a cold search in its own Worker. The experiment does not protect forcing roots and does not change the app:

`bench/hybrid-match.mjs` 用同一份仓库引擎加载两个独立实例做直接对局：一份是纯基础档（默认 D10），另一份是混合档（默认 D10，前两名分差 ≤1000 时把距最高分 ≤1000 的根着复搜到 D12）。两份使用相同棋风、开局库和根着构造，只差混合规则；报告分执黑白胜负、混合触发次数、搜索节点和耗时。默认 3 个开局交换黑白共 6 局，D10 下会比较慢：

```powershell
node bench/hybrid-match.mjs --openings 3 --depth 10 --extra 2 --margin 1000
```

`bench/hybrid-match.mjs` loads the repository engine twice and plays direct games: one instance is plain base depth (D10 by default), the other is hybrid (D10, or D12 for roots within 1000 of the best when the top two are within 1000). Both use the same style, opening book and app-like root construction, so only the hybrid rule differs. It reports wins by colour, hybrid trigger counts, search nodes and elapsed time. The default is three openings with colours swapped (six games); D10 games are slow:

`bench/match.mjs` 在相同局面上用同一套更深搜索给两个配置的选点打分，报告平均损失、中位数、命中参考最佳的比例和"大漏着"次数：

`bench/match.mjs` scores two profiles' moves on the same positions with one shared, deeper reference search:

```powershell
node bench/match.mjs                                  # 随机中盘，参考深度 10
node bench/match.mjs --positions 12 --ref-depth 10    # 更稳的样本
node bench/match.mjs --tactical                       # 只取需要多步冲四取胜的局面
node bench/match.mjs --a depth=10,vcf=1,name=hard --b depth=6,vcf=1,name=normal
node bench/match.mjs --a "depth=10,engine=bench/variants/x.js" --b "depth=10"  # 引擎 A/B
node bench/match.mjs --a "depth=10,intensity=100" --b "depth=10,intensity=0"  # 棋风 A/B
node bench/match.mjs --mode play                      # 直接对局（交换执黑），仅作参考
```

profile 支持 `depth=`、`roots=`、`vcf=`、`engine=`、`intensity=`。`engine=` 可以指向 `bench/variants/` 下的实验副本（该目录被 git 忽略）；参考搜索始终用仓库引擎，因此两组配置的分差可比。若要比较两个都不同于仓库引擎的变体，用 `--ref-engine` 指向一个固定的第三方副本，避免“谁正好是参考引擎谁占便宜”。比较棋风时用 `--ref-intensity` 把参考放在中立档（例如 0 vs 100 用 50），否则参考会天然偏向其中一边。

Profile fields are `depth=`, `roots=`, `vcf=`, `engine=`, and `intensity=`. `engine=` may point at an experiment under `bench/variants/` (git-ignored); the reference search always uses the repository engine, so the two profiles are scored by the same yardstick. When comparing two variants that both differ from the repository engine, point `--ref-engine` at a fixed third copy so neither candidate is the yardstick itself. For style comparisons, use `--ref-intensity` to put the reference on a neutral setting (50 for 0 vs 100), otherwise the reference favours one side by construction.

判读须知：

- `--mode play` 的胜负会被先手优势吞掉，接近 50% 只说明"分不出"，不代表"一样强"；小差距请用默认的裁判模式。
- 随机中盘里两个配置常常选出同一手（选点一致率很高），此时列表中全 0 是正常结果；要拉开差距用 `--tactical` 或更多样本。
- 战术通过率是硬指标，任何改动都不应该让它下降。

Reading the numbers:

- `--mode play` results are dominated by the first-player advantage: a score near 50% means "indistinguishable", not "equally strong". Use the default judge mode for small gaps.
- On random mid-game positions the two profiles often pick the same move, so an all-zero table is expected; use `--tactical` or more positions to separate them.
- The tactical pass rate is a hard gate: no change should lower it.
