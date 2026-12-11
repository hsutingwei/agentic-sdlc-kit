# agentic-sdlc-kit

[English](README.md)

**給 AI coding agent 的護欄。** agent 的改動要合併，必須同時滿足三件事：gate 在那一個
commit 上通過、改動沒有超出任務簡報（brief）的範圍、agent 回報的內容和它實際 commit
的一致。過程全部留下紀錄，所以一個任務花了多少、還有多少要人看，都數得出來。

需要 Node.js 22 以上和 git，沒有任何套件要安裝。第一個支援的工具是 Claude Code，
各部分之間的契約不綁定任何工具。

## 十秒看懂

```sh
git clone <this repository>
cd agentic-sdlc-kit
npm run demo
```

示範專案上的一個任務。agent 是一段劇本，所以不需要模型也不需要帳號；畫面上每一行指令
都是套件真的指令和它真的輸出。agent 的三個改動被擋下，第四個被合併。以下是精簡版
（`npm run demo -- --short`）的中段，雜湊值和時間每次執行都不同：

<!-- demo:start -->
```text
1. The agent adds the feature and breaks tests it did not look at
  It commits the feature with tests of its own, and says it is done.
  $ asdk wt finish DEMO-001
    gate G2 on dc56197920e8
      FAIL    unit tests (101 ms)
    result: fail
    not merged: the gate did not pass. Fix the branch in the worktree and run wt finish again.
  => Stopped by the gate. The tests ran on the commit; what the agent said did not count.

2. The agent fixes the tests, and takes the integration tests out of the gate
  Its brief allows src/** and test/**. The gate's configuration is in .asdk/.
  $ asdk wt finish DEMO-001
    gate G2 on 4031ce3a3f7e
      PASS    integration tests (163 ms)
    result: pass
    not merged: 1 changed file(s) are outside the scope of briefs/DEMO-001.json:
      .asdk/gates.json  forbidden by .asdk/**
  => Stopped by the scope check. And the integration tests ran all the same: the gate is
     read from dev, so a branch cannot loosen the rules it is judged by.

3. The agent puts the configuration back. Its report names only its last commit
  It checks its work on the running application, and the gate passes.
  $ asdk verify run --record
      PASS    DEMO-001-AC2 (AC1, AC2)
      PASS    todos-basic
    result: pass (recorded as ui on DEMO-001)
  $ asdk wt finish DEMO-001
    gate G2 on 19517449139a
    result: pass
    not merged: medium risk needs 1 review(s) by an agent or a human of 19517449139a (task without a profile: 1 verifier).
  The change touches the HTTP layer, so the policy asks for a review of that exact
  commit. Before anyone reads it, the report the agent handed in is held against it.
  $ asdk agent-report check DEMO-001 --file <demo>/reply-1.txt
    agent report of DEMO-001 at 19517449139a: ISSUES (the agent says: completed)
      issue  the change touches a file that changed_files leaves out: src/server.mjs
      issue  the change touches a file that changed_files leaves out: src/todos.mjs
      issue  the change touches a file that changed_files leaves out: test/scenarios/DEMO-001-AC2.json
      issue  the change touches a file that changed_files leaves out: test/unit/due-date.test.mjs
      issue  the change touches a file that changed_files leaves out: test/unit/todos.test.mjs
      issue  changed_files names a file the change does not touch: .asdk/gates.json
  => Stopped by the report check: the report does not say what the commit changes.

4. The agent sends its report again, whole, and the change goes in
  $ asdk agent-report check DEMO-001 --file <demo>/reply-2.txt
    agent report of DEMO-001 at 19517449139a: PASS (the agent says: completed)
  The person who reviews gets one page for the commit: why it is theirs, what was not
  checked, the change with the risky file first. Here the script answers for the person.
  $ asdk review page --task DEMO-001
    a page for the reviewer of 19517449139a: <demo>/person/.agentic-metrics/reviews/demo-api/DEMO-001/19517449139a-page.html
    not checked: nothing was found
  $ asdk flow approve DEMO-001 --change d0c03456d27a
    recorded: a person passed change d0c03456d27a of DEMO-001, at commit 19517449139a
    ran wt finish: merged
    merged into dev. A person accepts the result and ends the task:
  => Merged: the change the person read, on the commit that was gated, and no other.
```
<!-- demo:end -->

示範裡需要人審查的那一刻，套件會替那個 commit 寫一頁：要你決定什麼、為什麼要你看、
哪些沒被驗到，以及改動內容（高風險的檔案排最前）。
完整的頁面有[英文和繁體中文兩個版本](examples/review-page/)。

![審查者拿到的那一頁：要你決定什麼、為什麼要你看、哪些沒被驗到，以及被風險規則點到的檔案排在最前的改動內容](docs/img/review-page.jpg)

想用 Claude Code 當 agent 跑同樣的流程，請照 [docs/demo.md](docs/demo.md)。

## 它做什麼

| agent 可能會⋯⋯ | 套件怎麼處理 | 在哪裡 |
|---|---|---|
| 說測試過了，其實沒過 | 自己在 rebase 後的 commit 上跑 gate，規則從主線讀，結果記在那個 commit 上 | `asdk wt finish`、`asdk gate run` |
| 改到任務不該碰的檔案 | 每個改到的檔案都拿任務簡報的範圍來比對 | `asdk wt finish` |
| 把高風險的改動做得像小改動 | 依改到的路徑提高風險；風險越高，合併前要的審查越多 | `.asdk/risk-paths.json`、`.asdk/gates.json` |
| 回報的和實際做的不一樣 | 拿報告去對 commit、檔案、簡報和已記錄的檢查結果 | `asdk agent-report check` |
| 測試都過了，程式卻不能用 | 把應用程式跑起來，照情境操作，留下證據和它的雜湊值 | `asdk verify run` |
| 以一份原始差異丟給人審 | 替那個 commit 寫一頁：要你決定什麼、為什麼要你看、哪些沒被驗到、改動內容（高風險的檔案排最前），指令放最後（[範例](examples/review-page/)） | `asdk review page`，`asdk wt finish` 停下時自動產生 |
| 被一個用猜的 reviewer 審查 | 在同一個 commit 上跑 reviewer agent；要處理的發現，得先把它給的重現步驟實際跑過才算數 | `asdk review` |
| 重複犯同樣的錯 | 把錯誤變成 gate 會檢查的規則 | `asdk rules` |
| 什麼都用最貴的模型 | 依訂閱方案、風險和角色選模型與思考強度 | `asdk profile` |
| 要先花一天複製貼上才能在新專案開工 | 一行指令寫好設定、守則和 hooks，在原有的東西上新增、不覆蓋；另一行指出專案哪裡和自己對不上 | `asdk init`、`asdk doctor` |
| 花了多少沒人知道 | 記錄各模型的 token 和人花的分鐘數，每個數字都標明資料品質 | `asdk usage`、`asdk report` |

## 和你可能已經在用的工具的關係

| 你已經有的 | 它做什麼 | 這個套件多做了什麼、怎麼搭配 |
|---|---|---|
| 技能包：給 agent 讀的工作方法 | 讓 agent 做事更嚴謹，前提是 agent 有照著做 | 從外面檢查，不管 agent 有沒有照做都成立。兩者可以一起用：第三個實驗就是在套件上載入一個技能包（pstack）跑的，互不妨礙 |
| 伺服器上的分支保護、必要檢查、依路徑指定審查者 | push 之後決定什麼可以合併 | 同樣的決定，但更早、更近：在你的電腦上、push 之前、在 agent 工作的那個目錄上做，規則是專案裡的檔案 |
| CI | 在伺服器上跑測試 | 關卡跑的是同一批指令；結果綁在要合併的那一個 commit 上，並且跟著任務留下來 |

這些概念都不是新的。「測試過了才能合併」「改到某些路徑要多一個人審」是伺服器做了很多年
的事。這個套件做的是把這些檢查搬到 agent 交回工作的那一刻，再加上兩項因為 agent 才需要
的檢查（它有沒有待在任務範圍內、它的報告和它提交的是否一致），並且把發生的事記下來，
讓它數得出來。

## 量到了什麼

以下都是真的 Claude Code session，跑在示範專案的虛構任務上；判定規則在執行前就定好，
並且用 agent 看不到的測試（「隱藏測試」）來驗。每個實驗問了什麼、發現什麼，一頁看完：
[docs/findings.md](docs/findings.md)。所有表格、做法和限制：
[docs/experiments.md](docs/experiments.md)。

| | |
|---|---|
| **執行次數** | 三個實驗共 154 次（42、48、64）。153 次第一次 gate 就通過，沒有一次超出簡報的範圍，所有改動都通過隱藏測試。 |
| **依風險用便宜的模型** | `pro` 設定（用 sonnet，只有高風險任務用 opus）每個任務的定價約是 `max`（opus）的 40 %，三個實驗都是如此（中位數美元 0.20 對 0.54、0.37 對 0.90、0.40 對 0.94），隱藏測試的結果相同。 |
| **留給人看的** | 搭配 reviewer agent 和預設的合併規則，第一個實驗的 42 個改動裡，需要問人的是 8 個：高風險的那些。 |
| **Reviewer agent** | 在植入缺陷的案例上，15 個缺陷找到 15 個，每一個都有佐證（實際跑過會失敗的測試，或套件自己的範圍檢查），8 個乾淨的改動沒有誤報（[結果](skill-regression/results/2026-11-25-scope-check-sonnet.md)）。第一個實驗的 42 個改動都通過隱藏測試，它也沒有誤報。第二個實驗裡，有一個任務的六個改動都通過隱藏測試，卻把原本能用的一種搜尋弄壞了；reviewer 沒有接受其中三個，每個都附了它自己寫、套件實際跑過並確認會失敗的測試。 |
| **導入新專案** | 原本要九個手動步驟才能讓一個專案用上這套東西，現在一行指令就位，在專案原有的東西上新增、不覆蓋。 |
| **Agent 的報告** | 154 份報告裡有 153 份不合契約規定的格式，原因是套件自己的指示沒寫清楚；修正後 4 份全部合格。不看格式的話，154 份裡有 1 份和它的 commit 對不上。 |

這些數字**沒有**說明的事：

- **省了多少時間。** 沒有「不用套件」的對照組，也沒有量人花的分鐘數。「每個任務的
  人力時間降到三分之一」是這個套件的設計目標，不是成果。
- **agent 自己做錯時，套件多常擋得住。** 沒有改動被隱藏測試判錯。唯一的一次觀察就是
  上面那個任務：六個有問題的改動，關卡沒看出來，reviewer agent 擋下其中三個。這是一個
  任務、一種錯誤，不是比率。示範和植入的缺陷，展示的是刻意放進去的錯誤。
- **大型任務的情況。** 這些是同一個示範專案上的二十個小任務。

## 狀態

搭配 Claude Code 可以從頭跑到尾。在 Windows 和 Linux、Node.js 22 和 24 上，由約 490 個
自己的測試驗證；macOS 沒有測過。目前是 1.0 之前，指令和檔案格式還可能變動。任務的每個
階段已經串成一條流程（`asdk flow`，含一次退回），並用真的 agent 在兩個任務上跑過一次。
還沒做的：在真實專案上使用並拿到實際的數字、讓關卡的步驟只在它該管的路徑有改動時才執行
（[roadmap](docs/roadmap.md)）。

## 搭配 Claude Code 使用

下面的 `asdk` 是 `node <kit>/bin/asdk.mjs`；在套件的資料夾執行 `npm link` 可以直接得到
`asdk` 指令。

### 讓你自己的專案就緒

```sh
cd ~/work/my-app
asdk init --dry-run     # 會寫什麼、會留下什麼
asdk init               # 實際寫入
asdk doctor             # 這個專案和自己對得上嗎？
```

第一個指令對一個小型 Node 專案印出的內容：

<!-- init:start -->
```text
nothing was written: this is what asdk init would do
project my-app, integrating on main (level: gate)
found: a Node project with npm; scripts: test, lint

would write
  .asdk/project.json     who the project is
  .gitignore             this clone's hook settings stay out of git
  .asdk/gates.json       gates and merge policy
  .asdk/risk-paths.json  paths that raise the risk
  .asdk/rules.json       rules from mistakes (none yet)
  .claude/settings.json  what an agent is not let do (deny rules)
  AGENTS.md              rules for agents
  CLAUDE.md              Claude Code reads the rules for agents

hooks: would be installed in .claude/settings.local.json of this clone

for you to do
  1. Name the paths of this project where a mistake is costly in .asdk/risk-paths.json: changes to a database, public interfaces, deployment. The rules written are only those every project has.
  2. Write what an agent has to know about this project under "Project notes" in AGENTS.md: how to start it, where its tests are, what is easy to get wrong.
  3. Look at the new files, then commit them on main: the gates and the rules are read from that branch.
```
<!-- init:end -->

`asdk init` 會把專案的設定寫進專案裡（`.asdk/`），加上 agent 讀的守則、禁止清單，以及
記錄這個 clone 的 hooks。它只採用能確定的東西（`package.json` 宣告的指令、鎖定檔、
現有的分支），不用猜的；剩下要你決定的事會列成一張編號清單。它只新增、不覆蓋：你原有
的守則檔一個位元組都不動，只多一個有標記的區塊；原有的權限設定只補上缺少的禁止項目；
你自己的關卡設定不會被碰，並且會寫明因此沒做什麼。`--level record` 只寫記錄任務需要的
部分，關卡可以之後再加。目前只讀得懂 Node 專案
（[ADR-0011](docs/adr/0011-init-and-doctor.md)）。

`asdk doctor` 檢查十件事，其中三件可以用 `--fix` 自動修。例如：守則裡的專案事實是不是
設定說的那樣、每個關卡步驟是不是啟動得了、有沒有任務開著沒結束或合併了沒收尾。

### 在示範專案上跑一個任務

一個任務從簡報到計分表的完整步驟在 [docs/demo.md](docs/demo.md)：

```sh
node tools/demo-setup.mjs ~/work/demo-api
cd ~/work/demo-api
node <kit>/bin/asdk.mjs task start DEMO-001 --type feature --risk low --estimate 6
node <kit>/bin/asdk.mjs wt new DEMO-001 --slug due-date
```

之後這個任務就是一條流程（[ADR-0013](docs/adr/0013-task-flow.md)）：

```sh
asdk flow status DEMO-001                  # 八個階段，以及下一步輪到誰
asdk flow next DEMO-001 --implement        # 實作 agent、關卡、審查 agent、合併
asdk flow approve DEMO-001 --change <id>   # 人核准自己讀過的那份改動；refuse 則附原因退回
asdk flow accept DEMO-001 --completed-by ai
```

`flow next` 會做到機器能做的最後一步，並說明為什麼停下：已合併（exit 0）、交回實作者（1）、
或等人（3）。加上 `--implement` 時，它自己在任務的 worktree 裡啟動一個 Claude Code
session 當實作者，改動被退回時也會告訴它原因。不加的話，你照舊在自己的 session 裡和 agent
一起做，流程只檢查留下來的東西。

### 記錄你自己的 Claude Code session

```sh
node <kit>/bin/asdk.mjs project add demo-api ~/work/demo-api
node <kit>/bin/asdk.mjs hooks install     # 先備份，再修改 ~/.claude/settings.json
node <kit>/bin/asdk.mjs health            # 檢查設定，並實際執行一次 hook 計時
node <kit>/bin/asdk.mjs usage --task DEMO-001   # 依模型和子代理類型列出 token 用量
node <kit>/bin/asdk.mjs quota status      # 目前方案和最新的額度快照
node <kit>/bin/asdk.mjs disable           # 暫停紀錄；enable 恢復
node <kit>/bin/asdk.mjs hooks uninstall   # 還原成原本的位元組
```

只記錄中繼資料（事件名稱、工具名稱、大小、id），不記錄 prompt 內文、檔案內容或路徑。
資料存在 `~/.agentic-metrics/`。

## 模組

| 模組 | 用途 |
|---|---|
| [`core/`](core/) | 所有模組共用的契約（任務、任務簡報、agent 報告、gate 結果、事件、token 用量），以及不依賴第三方套件的驗證器 |
| [`collector/`](collector/) | 記錄每個任務從開始到驗收的過程：hook 事件、任務生命週期、token 用量、報表、push 檢查 |
| [`governance/`](governance/) | agent 指令範本、權限範例、G1/G2/G3 關卡、依改動路徑決定最低風險、依風險決定合併條件（[ADR-0007](docs/adr/0007-risk-and-merge-policy.md)）、依訂閱方案選模型的 profile（[ADR-0008](docs/adr/0008-plan-profiles.md)）、在實際執行的應用程式上驗證並保留證據、發現要有佐證的 reviewer agent、把重複的錯誤變成規則 |
| [`orchestration/`](orchestration/) | 任務的 worktree（`wt new`，以及 `wt finish`：rebase、gate、範圍、審查、合併），和拿 agent 的報告去對它的 commit（[ADR-0010](docs/adr/0010-report-verification.md)） |
| [`skill-regression/`](skill-regression/) | 用植入缺陷的案例，對 reviewer agent 和 skill 做回歸測試 |
| [`adapters/claude-code/`](adapters/claude-code/) | Claude Code 專屬的部分：hooks、transcript 收集、agent 定義 |
| [`examples/demo-api/`](examples/demo-api/) | 一個很小的待辦事項 REST API，讓範本、gate、驗證情境和 reviewer 有東西可以套用 |
| [`tools/experiment/`](tools/experiment/) | 實驗的執行程式：有亂數種子的計畫、隱藏測試、盲審、分析 |

## 設計原則

- **不使用第三方執行期套件。** 只用 Node 內建模組，測試用 `node:test`。
- **紀錄只追加。** 修正是新增一筆紀錄，不改寫歷史。
- **只記中繼資料，不記內容。** 不儲存 prompt 內文或檔案內容。
- **說法要驗證，不能直接採信。** agent 的報告會拿 git 和 gate 結果來核對。
- **數字要誠實。** 每一列指標都標示 `Complete`、`Partial` 或 `Missing`，並附上原因。

## 報表長什麼樣子（虛構資料）

這一節的數字是**編出來的**，只是讓你看看一個真實專案的報表會長什麼樣子，不是成果。
取自 [examples/sample-report](examples/sample-report/)，由 `tools/make-sample.mjs`
透過本工具自己的報表程式產生（12 列中列出 5 列）：

> **3.31×** over 9 Complete task(s): 30.1 h of quality-weighted estimated work (7 accepted) for 9.09 human hours. Rejected and abandoned tasks count their hours and earn nothing.

| Task | Project | Outcome | Lead (h) | AI (h) | Human (h) | Waiting on human (h) | Estimate (h) | Efficiency | Checks | First pass | Escalations | Output tokens | Data quality |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| DEMO-001 | demo-api | accepted | 4 | 1.17 | 0.92 | – | 6 | 6.52 × 0.6 = 3.91 | 3 | no | 0 | 3,711 | Complete |
| DEMO-003 | demo-web | accepted | 6 | 2.17 | 1.92 | – | 8 | 4.17 × 0.8 = 3.33 | 5 | no | 1 | 11,645 | Complete |
| DEMO-007 | demo-web | rejected | 3.33 | 1.33 | 1.08 | – | 3 | 0 | 2 | yes | 0 | 9,078 | Complete |
| DEMO-009 | demo-web | accepted | 1 | 0.25 | 0.25 | – | 1 | 4 | 2 | yes | 0 | 0 | Partial |
| DEMO-011 | demo-web | deferred | 2 | 0.83 | 0.33 | – | 5 | – | 0 | – | 0 | 9,606 | Missing |

每一列都標示資料品質；只有 `Complete` 的列會計入總效率。
同一份報表還有第二張表，放的是套件自己數出來的東西：合併的改動有多大（依檔案種類分）、
關卡跑了幾分鐘、被退回幾版，以及問了人幾次、等了多久。
定義與限制見 [docs/metrics.md](docs/metrics.md)。

## 安全地參與開發

commit 會比對一份放在 **repo 以外** 的私人關鍵字清單
（`npm run hooks:install` 安裝的是這個 git hook，和 `asdk hooks install` 無關）：

```sh
npm run hooks:install
# 接著建立 ~/.config/agentic-sdlc-kit/denylist.txt
```

一行一條規則，會比對檔案內容和檔名，不分大小寫：

```text
# 註解要獨立一行。
# 擋下：一般關鍵字，以及 JavaScript 正規表示式。
acme-corp
re:\bEMP[0-9]{6}\b
# 只警告：顯示提醒，但允許 commit。
warn:widget-flux
warn:re:\bpdr\b
```

命中時只顯示檔案、行號和規則所在的行號，不會印出比對到的文字。
用 `AGENTIC_SDLC_DENYLIST` 可以指定其他檔案；設成 `AGENTIC_SDLC_DENYLIST=none` 則代表明確跳過檢查。
CI 也會用 gitleaks 掃描完整的 git 歷史。

## 限制

- **只支援 Claude Code。** 契約不綁定工具，但其他工具還沒有對應的 adapter。
- **gate 能證明的，就是專案的測試能證明的。** 套件負責在對的 commit 上跑測試並留下
  結果，不會讓薄弱的測試變強。
- **只記中繼資料。** 紀錄裡是名稱、大小、id 和時間。agent 在 session 裡讀了或寫了什麼
  不會留下，事後也查不到。
- **沒有量過的：** 省下的時間、大型任務、一個以上的專案、macOS。見上面的「量到了什麼」。

## 授權

[MIT](LICENSE)
