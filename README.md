# 五子棋 | Gomoku

**十五路棋盘，三种思考速度，和一个会认真算杀、也会在败势里多撑几手的 AI。**

**A fifteen-by-fifteen board, three thinking speeds, and an AI that hunts the shortest forced win—and fights to the last move when it's losing.**

一款打开浏览器就能玩的 15×15 五子棋：你可以执黑或执白，和 AI 认真下一盘；也可以把棋盘交给黑白双方，看它们自己厮杀。没有安装，没有 CDN，没有运行时依赖。

A 15×15 Gomoku game that runs straight in your browser. Take Black or White and play a serious game against the AI, or hand the board to both sides and watch them fight it out. No package install, no CDN, no runtime dependencies.

## 你可以这样玩 | How You Can Play

**和 AI 下一盘。**

选择执黑或执白，AI 会接上另一边。落子前可以预览位置，搜索时状态栏会显示深度、根着数、节点和耗时。下完还能悔棋或重开。

**Play against the AI.**

Pick Black or White; the AI takes the other side. Preview a move before you place it. While the AI thinks, the status bar shows depth, root count, nodes and elapsed time. Undo or restart whenever you like.

**调一个你喜欢的对手。**

速度有标准 D10、混合 D10→D12、深度 D12 三档：标准更快，深度看得更远，混合会先快速判断，再对接近的候选多算两层。进攻强度从 0% 的均衡到 100% 的强攻，改变的是 AI 愿不愿意抢攻，而不是让它放弃防守。新用户默认 50%，已保存的偏好会覆盖默认值。

**Tune an opponent you like.**

Three speeds: Standard D10, Hybrid D10→D12 and Deep D12. Standard is faster, Deep looks further, and Hybrid makes a quick pass before spending two extra plies on close candidates. Attack intensity runs from 0% balanced to 100% all-out attack; it changes how eagerly the AI goes for the kill, not whether it defends. New players start at 50%, and a saved preference overrides the default.

**看 AI 自己下。**

自对弈模式下，黑白双方都是 AI，各自拥有一根独立的棋风滑杆。同一套引擎，两种性格，有时候会下出完全不同的棋。

**Watch the AI play itself.**

In self-play both sides are AI, each with its own style slider. Same engine, two temperaments—sometimes the games look completely different.

**把棋局留下来。**

启动本地记录服务器后，对局结束可以一键导出。导出的是结构化 JSON：双方身份、速度与棋风、胜负和成五线、每手来源、搜索节点、根着评分都在里面，之后可以用回放基准重新审视 AI 的每一手。

**Keep the game.**

Start the local record server and export a finished game in one click. The JSON keeps player identities, speed and style, the result and winning line, each move's source, search nodes and root scores—enough to replay and audit every AI decision.

## 它为什么下得像样 | Why It Plays Well

AI 使用 Alpha-Beta PVS，加上 VCF（连续冲四）和 VCT（连续威胁）两套强制线搜索。强制线会返回**最短证明**，而不是“先找到哪条算哪条”；局面已经必败时，它会挑真实手数更长的抵抗。根着如果造出四，还会额外延伸两步，防止漏看“对手被迫挡住之后反手形成 VCF”的线路。

它不追求理论必胜，也不靠随机数装高手：立即成五、挡五、强制候选和强制线防守始终优先，棋风滑杆只影响着法取向和进攻欲望。

The AI combines Alpha-Beta PVS with VCF (continuous fours) and VCT (continuous threats) searches. Forcing lines return the **shortest proof**, not the first one found; when a position is already lost, it picks the resistance that lasts the most real plies. And when a root move makes a four, the search looks two plies deeper so it doesn't miss a forced block that turns into a counter-VCF.

It doesn't claim a theoretical win, and it doesn't fake strength with random moves: immediate wins, blocks, forced candidates and forcing-line defense always come first. The style slider only shapes move preference and attacking appetite.

## 开始 | Getting Started

```powershell
python -m http.server 8000
```

然后打开 <http://localhost:8000/>。

Then open <http://localhost:8000/>.

想让“导出记录”按钮出现，用本地记录服务器启动：

To make the **Export record** button appear, start with the local record server:

```powershell
python serve.py 8000
```

`serve.py` 和 `start.bat` 是本地可选文件，不提交到仓库。直接双击 `file://` 也能玩，但会失去 Worker 并行搜索，AI 会弱一些。

`serve.py` and `start.bat` are optional local files and are not committed. Opening the game via `file://` works, but it loses Worker parallelism and the AI plays weaker.

## 想验证它 | Want to Verify It?

```powershell
node test/gomoku-engine.test.mjs       # 引擎回归 16 条
node test/gomoku-tactics.test.mjs      # 战术回归 32 条，硬门槛
node test/gomoku-mate.test.mjs         # 最短证明/真实 ply/延迟败局 6 条
node bench/tactics-hard.mjs            # 手动 hard tier，8/8
node bench/mutations.mjs               # 32 条 mutation 检查
node bench/records.mjs --plies 16,18,20
node test/selfplay.mjs --help
```

`32/32` 是回归门槛，不是棋力评分。

`32/32` is a regression gate, not a strength rating.

## 深入一层 | Go Deeper

源码很小：引擎、应用和 Worker 各一个 JS 文件，规则、棋形、搜索和 Worker 调度都能直接读。实现细节、性能数据、基准结论、已知限制和每次变更的来龙去脉，都记在 [LOG.md](LOG.md)；修改代码前需要遵守的约定在 [AGENTS.md](AGENTS.md)。

The source is small: one JS file each for the engine, the app and the worker, with rules, pattern scoring, search and worker scheduling all readable in place. Implementation details, performance numbers, benchmark results, known limits and the history of every change live in [LOG.md](LOG.md); the rules for changing the code are in [AGENTS.md](AGENTS.md).
