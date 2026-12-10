// The review page as one HTML file: no script, no font, no picture and no link
// to anywhere, so it opens from a folder without a network and shows nothing a
// third party chose. Every piece of text that came from an agent, a file or a
// commit is escaped; the page never holds markup it did not write itself.
//
// The kit writes the headings and the sentences, in English or Traditional
// Chinese by the project's review language. What an agent or a reviewer wrote is
// shown as they wrote it.

import { headingsFor } from './note.mjs';

const LF = String.fromCharCode(10);
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
const code = (value) => `<code>${escapeHtml(value)}</code>`;
const short = (sha) => String(sha).slice(0, 12);

const TEXT = {
  en: {
    lang: 'en',
    title: (id) => `Review of ${id}`,
    meta: (sha, branch, at) => `commit ${sha} · to be merged into ${branch} · written ${at}`,
    asked: 'What you are asked',
    askedLine: (sha, id, branch) => `Whether commit ${sha} of ${id} may be merged into ${branch}.`,
    stop: {
      gate: 'No gate has passed on this commit.',
      scope: (n) => `${n} changed file(s) are outside the scope of the task's brief. A passing review by you accepts them.`,
      review_failed: 'A review of this commit failed. A passing review by you overrules it.',
      review_failed_owed: (parts) => `A review of this commit failed. A passing review by you overrules it, and the merge then still needs: ${parts.join(', ')}.`,
      ways: 'Two ways from here:',
      wayChange: 'The change is changed. That is another commit: wt finish gates it, and its reviews are asked for anew.',
      wayKeep: (id) => `This commit stays. A reviewer agent reviews it again first (asdk review run --task ${id}). When it accepts, you record your review: your passing review has to come after the last review that failed.`,
      reviews_missing: (parts) => `Still needed before the merge: ${parts.join(', ')}.`,
      none: 'Nothing is missing: asdk wt finish would merge this commit.',
    },
    need: { agent: (n) => `${n} review(s) by an agent`, human: (n) => `${n} review(s) by a person`, any: (n) => `${n} review(s) by an agent or a person` },
    why: 'Why a person',
    riskSame: (risk) => `The task was declared ${risk} risk, and no path it changes raises that.`,
    riskRaised: (from, to) => `The task was declared ${from} risk. Paths it changes raise it to ${to}.`,
    riskTable: ['Path', 'Risk', 'Why'],
    rule: (risk, gate, parts, passes) => `For ${risk} risk the project asks for gate ${gate}${parts.length ? ` and ${parts.join(', ')}` : ' and no review'}. On this commit ${passes} passing review(s) are recorded.`,
    noRule: 'The project has no merge policy, so nothing asks for a review.',
    gaps: 'What was not checked',
    gapsIntro: "Only what the kit's records say for certain. A list of gaps, not a judgement of the change.",
    gap: {
      risk_without_test: 'The change touches paths that raise the risk, and changes no test file:',
      criteria_open: "The agent's own report says of these criteria that they are not met or not verified:",
      report_disagrees: "The agent's report disagrees with the commit:",
      claims_unrecorded: 'The report calls these checks passed, and the kit has no result of them for this commit:',
      no_report_checked: 'No report of the agent was checked against this commit (asdk agent-report check).',
      no_gate: 'No gate ran on this commit.',
      no_verification: 'The project has scenarios for the running application, and none was run on this commit (asdk verify run --record).',
      uncommitted: 'The worktree has changes that are not committed. They are not in this commit and not on this page.',
      behind: (n, branch) => `${n} commit(s) were merged into ${branch} after this one was made. asdk wt finish rebases the branch first, and the commit to review is then another.`,
      no_brief: 'The task has no brief on the integration branch: nothing says which files it may change or what it has to achieve.',
      brief_unreadable: 'The brief of the task cannot be read:',
    },
    noGaps: 'Nothing was found.',
    reviewers: 'Reviewer agents',
    noReviewer: (id) => `No reviewer agent has reviewed this commit (asdk review run --task ${id}).`,
    reviewer: (n, model) => `Reviewer ${n} (${model})`,
    reviewerFailed: (status) => `gave no usable verdict: ${status}`,
    noFindings: 'No findings.',
    noProof: 'no reproduction was given',
    findingWhere: { unchanged: 'this commit does not change that file', absent: 'this commit has no file of that name' },
    tagFinding: (id, reviewer) => (reviewer ? `finding ${id} of reviewer ${reviewer}` : `finding ${id}`),
    diff: 'The change',
    diffLine: (files, added, deleted) => `${files} file(s), ${added} line(s) added, ${deleted} deleted. Files that a risk rule names come first, then files that a finding of a reviewer names.`,
    tagOutside: 'outside the scope',
    binary: 'A file git takes as binary; its content is not shown.',
    cut: (n, range, file) => `${n} more line(s) are not shown. See them with: git diff ${range} -- ${file}`,
    noDiff: 'The commit changes no file against the integration branch.',
    machines: 'What machines checked',
    gate: (name, result) => `Gate ${name}: ${result}`,
    gateTable: ['Step', 'Kind', 'Result', 'Seconds'],
    noGate: 'No gate ran on this commit.',
    verify: (result) => `On the running application: ${result}`,
    verifyTable: ['Scenario', 'Criteria', 'Result'],
    scopeOk: (n) => `Scope: all ${n} changed file(s) are inside the scope of the brief.`,
    scopeOutside: (n, total, accepted) => `Scope: ${n} of ${total} changed file(s) are outside the scope of the brief${accepted ? ', and a person has accepted this commit' : ''}.`,
    noScope: 'Scope: not checked, the task has no brief.',
    check: (verdict, status) => `The agent's report against the commit: ${verdict}${status ? ` (the agent says: ${status})` : ''}.`,
    agent: 'What the agent said',
    agentNone: 'No report of the agent was checked, so nothing of it is kept.',
    criteriaTable: ['', 'Criterion', 'The agent says', 'Its evidence'],
    notInReport: 'not in the report',
    course: 'How the task went',
    courseRows: { gate_runs: 'Gate runs', sent_back: 'Versions sent back', flaky_gates: 'A gate failed, then passed on the same commit', conflicts: 'Stops for a conflict with the integration branch', asked_person: 'Versions a person was asked about', size: 'This change, by kind of file' },
    kinds: { code: 'code', test: 'tests', docs: 'docs', config: 'settings' },
    commands: 'When you have decided',
    commandsIntro: 'Your review is recorded for this change: for this commit, and for the commit a rebase gives the same change. The command then goes on by itself: the gate runs once more on the commit to merge, and it is merged.',
    commandsIntroOwed: (parts) => `Your review is recorded for this change: for this commit, and for the commit a rebase gives the same change. A passing review by you is not enough for the merge: it still needs ${parts.join(', ')}. The command says what is still owed when it stops.`,
    commandsIntroCommit: 'Your review is recorded on this exact commit. Then wt finish gates it once more and merges it.',
    commandsIntroCommitOwed: (parts) => `Your review is recorded on this exact commit. A passing review by you is not enough for the merge: it still needs ${parts.join(', ')}. With that, wt finish gates the commit once more and merges it.`,
    changeLine: (id) => `The change on this page is ${id}. The commands name it: a review is not recorded when the change is no longer this one.`,
    reasonHere: 'why',
    agentFirst: 'First, the review by an agent that the merge needs. A review that fails after yours blocks the merge until you record yours again:',
    pass: 'It may be merged:',
    fail: 'It may not:',
    then: 'Then:',
  },
  'zh-TW': {
    lang: 'zh-Hant',
    title: (id) => `${id} 的審查`,
    meta: (sha, branch, at) => `commit ${sha} · 要合併到 ${branch} · 產生於 ${at}`,
    asked: '要你決定什麼',
    askedLine: (sha, id, branch) => `${id} 的 commit ${sha} 可不可以合併到 ${branch}。`,
    stop: {
      gate: '這個 commit 還沒有任何關卡通過。',
      scope: (n) => `有 ${n} 個改到的檔案超出任務簡報的範圍。你的審查通過，就代表接受它們。`,
      review_failed: '這個 commit 有一次審查沒有通過。你的審查通過可以推翻它。',
      review_failed_owed: (parts) => `這個 commit 有一次審查沒有通過。你的審查通過可以推翻它，但之後合併還缺：${parts.join('、')}。`,
      ways: '接下來有兩條路：',
      wayChange: '修改這個改動。那會是另一個 commit：wt finish 會重新過關卡，審查也要重新來。',
      wayKeep: (id) => `保留這個 commit。先讓 reviewer agent 再審一次（asdk review run --task ${id}）。它接受之後，你再記下你的審查：你的審查通過必須排在最後一次沒通過的審查之後。`,
      reviews_missing: (parts) => `合併前還缺：${parts.join('、')}。`,
      none: '什麼都不缺：執行 asdk wt finish 就會合併這個 commit。',
    },
    need: { agent: (n) => `${n} 次 agent 的審查`, human: (n) => `${n} 次人的審查`, any: (n) => `${n} 次審查（agent 或人都可以）` },
    why: '為什麼要你看',
    riskSame: (risk) => `任務宣告的風險是 ${risk}，改到的路徑沒有把它拉高。`,
    riskRaised: (from, to) => `任務宣告的風險是 ${from}，改到的路徑把它拉高到 ${to}。`,
    riskTable: ['路徑', '風險', '原因'],
    rule: (risk, gate, parts, passes) => `風險 ${risk} 的改動，專案要求關卡 ${gate}${parts.length ? `，以及${parts.join('、')}` : '，不需要審查'}。這個 commit 目前記有 ${passes} 次通過的審查。`,
    noRule: '專案沒有設定合併規則，所以沒有東西要求審查。',
    gaps: '沒被驗到的',
    gapsIntro: '只列出紀錄能確定的事。這是缺口清單，不是對這個改動的評價。',
    gap: {
      risk_without_test: '改到了會拉高風險的路徑，但這次改動沒有任何測試檔：',
      criteria_open: 'agent 自己的報告說這些驗收條件未達成或未驗證：',
      report_disagrees: 'agent 的報告和實際的 commit 不一致：',
      claims_unrecorded: '報告說這些檢查通過了，但套件沒有這個 commit 的紀錄：',
      no_report_checked: '這個 commit 沒有核對過 agent 的報告（asdk agent-report check）。',
      no_gate: '這個 commit 沒有跑過關卡。',
      no_verification: '專案設有在執行中的應用程式上驗證的情境，但這個 commit 沒有跑過（asdk verify run --record）。',
      uncommitted: '工作目錄裡有還沒提交的修改。它們不在這個 commit 裡，也不在這一頁上。',
      behind: (n, branch) => `這個 commit 產生之後，${branch} 又合併了 ${n} 個 commit。asdk wt finish 會先重新整理分支，屆時要審查的會是另一個 commit。`,
      no_brief: '整合分支上沒有這個任務的簡報：沒有東西說明它可以改哪些檔案、要達成什麼。',
      brief_unreadable: '任務的簡報讀不出來：',
    },
    noGaps: '沒有發現。',
    reviewers: 'Reviewer agent',
    noReviewer: (id) => `還沒有 reviewer agent 審查過這個 commit（asdk review run --task ${id}）。`,
    reviewer: (n, model) => `Reviewer ${n}（${model}）`,
    reviewerFailed: (status) => `沒有給出可用的結論：${status}`,
    noFindings: '沒有發現。',
    noProof: '沒有附重現步驟',
    findingWhere: { unchanged: '這個 commit 沒有改到這個檔案', absent: '這個 commit 裡沒有這個名稱的檔案' },
    tagFinding: (id, reviewer) => (reviewer ? `Reviewer ${reviewer} 的發現 ${id}` : `發現 ${id}`),
    diff: '改動內容',
    diffLine: (files, added, deleted) => `${files} 個檔案，新增 ${added} 行，刪除 ${deleted} 行。被風險規則點到的檔案排在最前面，接著是審查發現點到的檔案。`,
    tagOutside: '超出範圍',
    binary: 'git 視為二進位的檔案，不顯示內容。',
    cut: (n, range, file) => `還有 ${n} 行沒有顯示。可以用這個指令看：git diff ${range} -- ${file}`,
    noDiff: '這個 commit 相對於整合分支沒有改到任何檔案。',
    machines: '機器檢查過什麼',
    gate: (name, result) => `關卡 ${name}：${result}`,
    gateTable: ['步驟', '種類', '結果', '秒數'],
    noGate: '這個 commit 沒有跑過關卡。',
    verify: (result) => `在執行中的應用程式上：${result}`,
    verifyTable: ['情境', '驗收條件', '結果'],
    scopeOk: (n) => `範圍：${n} 個改到的檔案都在簡報的範圍內。`,
    scopeOutside: (n, total, accepted) => `範圍：${total} 個改到的檔案裡有 ${n} 個超出簡報的範圍${accepted ? '，已經有人接受這個 commit' : ''}。`,
    noScope: '範圍：沒有檢查，這個任務沒有簡報。',
    check: (verdict, status) => `agent 的報告對照 commit：${verdict}${status ? `（agent 說：${status}）` : ''}。`,
    agent: 'agent 自己怎麼說',
    agentNone: '沒有核對過 agent 的報告，所以沒有留下它的內容。',
    criteriaTable: ['', '驗收條件', 'agent 的說法', '它給的證據'],
    notInReport: '報告裡沒有',
    course: '這個任務的經過',
    courseRows: { gate_runs: '關卡執行次數', sent_back: '被退回的版本數', flaky_gates: '同一個 commit 關卡先失敗後通過', conflicts: '和整合分支衝突而停下的次數', asked_person: '要人審查的版本數', size: '這次改動，依檔案種類' },
    kinds: { code: '程式', test: '測試', docs: '文件', config: '設定' },
    commands: '決定之後',
    commandsIntro: '你的審查會記在這個改動上：這個 commit，以及重新整理分支之後同一個改動的 commit 都算。指令接著會自己往下做：在要合併的 commit 上再過一次關卡，然後合併。',
    commandsIntroOwed: (parts) => `你的審查會記在這個改動上：這個 commit，以及重新整理分支之後同一個改動的 commit 都算。只有你的審查通過還不能合併：還缺 ${parts.join('、')}。指令停下時會說明還缺什麼。`,
    commandsIntroCommit: '你的審查會記在這一個 commit 上。之後 wt finish 會再過一次關卡並合併。',
    commandsIntroCommitOwed: (parts) => `你的審查會記在這一個 commit 上。只有你的審查通過還不能合併：還缺 ${parts.join('、')}。補齊之後，wt finish 會再過一次關卡並合併。`,
    changeLine: (id) => `這一頁的改動是 ${id}。指令裡寫了這個編號：改動已經不是這一個的時候，審查不會被記下。`,
    reasonHere: '原因',
    agentFirst: '先補上合併需要的 agent 審查。在你之後才沒通過的審查會再擋下合併，直到你重新記一次你的審查：',
    pass: '可以合併：',
    fail: '不可以：',
    then: '接著：',
  },
};

const textFor = (language) => TEXT[language] ?? TEXT[String(language ?? '').split('-')[0]] ?? TEXT.en;

const CSS = `
:root { color-scheme: light dark; --fg: #1b1f24; --muted: #59636e; --bg: #ffffff; --card: #f6f8fa; --line: #d1d9e0; --add: #dafbe1; --del: #ffebe9; --warn: #fff8c5; --bad: #cf222e; --good: #1a7f37; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --muted: #9198a1; --bg: #0d1117; --card: #151b23; --line: #3d444d; --add: #12261e; --del: #3c1618; --warn: #3a2d00; --bad: #ff7b72; --good: #3fb950; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", "Noto Sans TC", "Microsoft JhengHei", sans-serif; }
main { max-width: 62rem; margin: 0 auto; padding: 1.5rem 1.25rem 4rem; }
h1 { font-size: 1.6rem; margin: 0 0 .25rem; }
h2 { font-size: 1.2rem; margin: 2.25rem 0 .6rem; padding-top: 1rem; border-top: 1px solid var(--line); }
h3 { font-size: 1rem; margin: 1.1rem 0 .4rem; }
p { margin: .5rem 0; }
.meta, .muted { color: var(--muted); font-size: .9rem; }
code, pre { font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: .86rem; }
code { background: var(--card); padding: .1em .3em; border-radius: 4px; overflow-wrap: anywhere; }
table { border-collapse: collapse; width: 100%; margin: .5rem 0; }
th, td { border: 1px solid var(--line); padding: .35rem .55rem; text-align: left; vertical-align: top; }
th { background: var(--card); font-weight: 600; }
ul { margin: .4rem 0; padding-left: 1.3rem; }
.box { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: .75rem 1rem; }
.gaps { background: var(--warn); }
.pass { color: var(--good); font-weight: 600; }
.fail, .error { color: var(--bad); font-weight: 600; }
.tag { display: inline-block; border: 1px solid var(--line); border-radius: 999px; padding: 0 .55em; font-size: .8rem; margin-left: .4em; }
.tag.risk { border-color: var(--bad); color: var(--bad); }
details { border: 1px solid var(--line); border-radius: 8px; margin: .5rem 0; }
summary { cursor: pointer; padding: .45rem .7rem; background: var(--card); border-radius: 8px; }
pre { margin: 0; padding: .5rem 0; overflow-x: auto; }
pre span { display: block; padding: 0 .7rem; white-space: pre; }
.add { background: var(--add); } .del { background: var(--del); } .hunk { color: var(--muted); }
.cmd { display: block; background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: .5rem .7rem; margin: .3rem 0 .8rem; overflow-x: auto; white-space: pre; }
`;

const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const list = (items) => `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`;
const result = (value) => `<span class="${escapeHtml(value)}">${escapeHtml(value)}</span>`;

/** The page of a model that pageModel made. */
export function renderPage(m) {
  const t = textFor(m.language);
  const h = headingsFor(m.language);
  const needs = (reviews) => ['agent', 'human', 'any'].filter((kind) => reviews[kind] > 0).map((kind) => t.need[kind](reviews[kind]));
  const out = [];
  const section = (id, title, body) => out.push(`<section id="${id}"><h2>${escapeHtml(title)}</h2>${LF}${body.join(LF)}${LF}</section>`);

  // What a passing review by the reader would still leave owed: said where the page says what
  // their review does, so that it promises no merge the rule would refuse.
  const owed = m.after_pass ? needs(m.after_pass) : [];
  // The review the reader cannot give: one the rule asks of an agent.
  const agentOwed = (m.after_pass?.agent ?? 0) > 0;

  // 1. What is asked.
  const stops = m.stops.map((s) => {
    // A failed review where the rule asks for an agent's: the reader's review alone does not end it,
    // so the page says what does. Read from what the rule leaves owed, not from the level of risk.
    if (s.kind === 'review_failed' && agentOwed) return `${escapeHtml(t.stop.review_failed_owed(owed))}<br>${escapeHtml(t.stop.ways)}${list([t.stop.wayChange, t.stop.wayKeep(m.task.id)].map(escapeHtml))}`;
    if (s.kind === 'review_failed' && owed.length) return escapeHtml(t.stop.review_failed_owed(owed));
    if (s.kind === 'scope') return escapeHtml(t.stop.scope(s.count));
    if (s.kind === 'reviews_missing') return escapeHtml(t.stop.reviews_missing(needs(s.short)));
    return escapeHtml(t.stop[s.kind]);
  });
  section('asked', t.asked, [`<div class="box"><p><strong>${escapeHtml(t.askedLine(short(m.head), m.task.id, m.integration))}</strong></p>${list(stops.length ? stops : [escapeHtml(t.stop.none)])}</div>`]);

  // 2. Why a person.
  const why = [`<p>${escapeHtml(m.risk.declared === m.risk.effective ? t.riskSame(m.risk.declared) : t.riskRaised(m.risk.declared, m.risk.effective))}</p>`];
  if (m.risk.matches.length) why.push(table(t.riskTable, m.risk.matches.map((match) => [code(match.path), escapeHtml(match.risk), escapeHtml(match.reason ?? '')])));
  why.push(`<p>${escapeHtml(m.rule ? t.rule(m.risk.effective, m.rule.gate, needs(m.rule.reviews), m.rule.passes) : t.noRule)}</p>`);
  section('why', t.why, why);

  // 3. What was not checked.
  const gaps = m.gaps.map((gap) => {
    const sentence = gap.kind === 'behind' ? t.gap.behind(gap.items[0], m.integration) : t.gap[gap.kind];
    const items = gap.kind === 'behind' ? [] : gap.items;
    return `<li>${escapeHtml(sentence)}${items.length ? list(items.map((item) => code(item))) : ''}</li>`;
  });
  section('gaps', t.gaps, [`<p class="muted">${escapeHtml(t.gapsIntro)}</p>`, gaps.length ? `<div class="box gaps"><ul>${gaps.join('')}</ul></div>` : `<p>${escapeHtml(t.noGaps)}</p>`]);

  // 4. Reviewer agents.
  const reviewers = [];
  if (m.reviewers.length === 0) reviewers.push(`<p>${escapeHtml(t.noReviewer(m.task.id))}</p>`);
  for (const r of m.reviewers) {
    if (r.status !== 'done') {
      reviewers.push(`<h3>${escapeHtml(t.reviewer(r.reviewer, r.model))}</h3><p>${escapeHtml(t.reviewerFailed(r.problem ?? r.status))}</p>`);
      continue;
    }
    reviewers.push(`<h3>${escapeHtml(t.reviewer(r.reviewer, r.model))}: ${escapeHtml(h.view[r.decision] ?? r.decision)}</h3><p>${escapeHtml(r.summary)}</p>`);
    if (r.findings.length === 0) reviewers.push(`<p>${escapeHtml(t.noFindings)}</p>`);
    else {
      reviewers.push(
        list(
          r.findings.map((f) => {
            const place = t.findingWhere[f.where];
            const where = f.file ? ` ${code(`${f.file}${f.line ? `:${f.line}` : ''}`)}${place ? ` <span class="muted">(${escapeHtml(place)})</span>` : ''}` : '';
            const proof = f.proof === 'scope' ? h.byScope : f.proof ? h.proof[f.proof] : f.class === 'act_on' || f.downgraded ? t.noProof : null;
            return `<strong>${escapeHtml(h.classes[f.class] ?? f.class)}</strong> ${escapeHtml(f.title)}${where}${f.detail ? `<br>${escapeHtml(f.detail)}` : ''}${proof ? `<br><span class="muted">${escapeHtml(proof)}${f.downgraded ? ` · ${escapeHtml(h.downgraded)}` : ''}</span>` : ''}`;
          }),
        ),
      );
    }
  }
  section('reviewers', t.reviewers, reviewers);

  // 5. The change.
  const diff = [];
  if (m.files.length === 0) diff.push(`<p>${escapeHtml(t.noDiff)}</p>`);
  else {
    diff.push(`<p>${escapeHtml(t.diffLine(m.size.files, m.size.lines_added, m.size.lines_deleted))}</p>`);
    const range = `${short(m.base)}...${short(m.head)}`;
    // A finding is named with its reviewer only where two reviewers could each have an F1.
    const several = m.reviewers.filter((r) => r.status === 'done').length > 1;
    for (const f of m.files) {
      const named = (f.findings ?? []).map((n) => `<span class="tag${n.class === 'act_on' || n.proven ? ' risk' : ''}">${escapeHtml(t.tagFinding(n.id, several ? n.reviewer : null))}</span>`);
      const tags = [...named, f.outside ? `<span class="tag risk">${escapeHtml(t.tagOutside)}</span>` : '', f.risk ? `<span class="tag risk">${escapeHtml(f.risk.risk)}${f.risk.reason ? `: ${escapeHtml(f.risk.reason)}` : ''}</span>` : '', `<span class="tag">${escapeHtml(t.kinds[f.kind] ?? f.kind)}</span>`];
      const body = f.binary
        ? `<p class="muted" style="padding:0 .7rem">${escapeHtml(t.binary)}</p>`
        : `<pre>${f.lines.map((line) => `<span class="${line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : 'ctx'}">${escapeHtml(line) || ' '}</span>`).join('')}</pre>`;
      const cut = f.cut > 0 ? `<p class="muted" style="padding:0 .7rem">${escapeHtml(t.cut(f.cut, range, f.path))}</p>` : '';
      diff.push(`<details${f.risk || f.outside || named.length ? ' open' : ''}><summary>${code(f.path)}${tags.join('')} <span class="muted">+${f.added} −${f.deleted}</span></summary>${body}${cut}</details>`);
    }
  }
  section('diff', t.diff, diff);

  // 6. What machines checked.
  const machines = [];
  if (m.gate) {
    machines.push(`<h3>${escapeHtml(t.gate(m.gate.name, m.gate.result))}</h3>`);
    machines.push(table(t.gateTable, m.gate.steps.map((s) => [escapeHtml(s.name), escapeHtml(s.kind), result(s.result), s.result === 'skipped' ? '' : escapeHtml((s.duration_ms / 1000).toFixed(1))])));
  } else machines.push(`<p>${escapeHtml(t.noGate)}</p>`);
  if (m.evidence) {
    machines.push(`<h3>${escapeHtml(t.verify(m.evidence.result))}</h3>`);
    machines.push(table(t.verifyTable, m.evidence.scenarios.map((s) => [escapeHtml(s.name), escapeHtml(s.criteria.join(', ')), result(s.result)])));
  }
  if (!m.scope) machines.push(`<p>${escapeHtml(t.noScope)}</p>`);
  else if (m.scope.outside.length === 0) machines.push(`<p>${escapeHtml(t.scopeOk(m.scope.changed))}</p>`);
  else machines.push(`<p>${escapeHtml(t.scopeOutside(m.scope.outside.length, m.scope.changed, m.scope.accepted))}</p>${list(m.scope.outside.map((o) => code(o.path)))}`);
  if (m.check) machines.push(`<p>${escapeHtml(t.check(m.check.verdict, m.check.status))}</p>`);
  section('machines', t.machines, machines);

  // 7. What the agent said.
  const agent = [];
  if (!m.report) agent.push(`<p>${escapeHtml(t.agentNone)}</p>`);
  else {
    if (m.report.summary) agent.push(`<p>${escapeHtml(m.report.summary)}</p>`);
    const said = new Map(m.report.acceptance.filter((a) => a && typeof a.id === 'string').map((a) => [a.id, a]));
    const ids = [...new Set([...m.criteria.map((c) => c.id), ...said.keys()])];
    if (ids.length) {
      agent.push(
        table(
          t.criteriaTable,
          ids.map((id) => {
            const a = said.get(id);
            return [escapeHtml(id), escapeHtml(m.criteria.find((c) => c.id === id)?.text ?? ''), a ? code(a.status) : escapeHtml(t.notInReport), escapeHtml(a?.evidence ?? '')];
          }),
        ),
      );
    }
  }
  section('agent', t.agent, agent);

  // 8. How the task went.
  const c = m.course;
  const sizes = ['code', 'test', 'docs', 'config'].map((kind) => `${t.kinds[kind]} ${m.size[`lines_${kind}`]}`).join(' · ');
  const shown = (value) => (value === null || value === undefined ? '–' : escapeHtml(value));
  section('course', t.course, [
    table(['', ''], [
      [escapeHtml(t.courseRows.gate_runs), shown(c.gate_runs)],
      [escapeHtml(t.courseRows.sent_back), shown(c.sent_back)],
      [escapeHtml(t.courseRows.flaky_gates), shown(c.flaky_gates)],
      [escapeHtml(t.courseRows.conflicts), shown(c.conflicts)],
      [escapeHtml(t.courseRows.asked_person), shown(c.asked_person)],
      [escapeHtml(t.courseRows.size), escapeHtml(sizes)],
    ]),
  ]);

  // 9. The commands, last: after everything above has been read.
  // A person names the change they read. Where its id could not be told, the commit, with the commands there were.
  const change = m.change ? m.change.slice(0, 12) : null;
  const verify = (outcome) => `asdk task verify ${m.task.id} --check review --result ${outcome} --executor human --sha ${m.head}`;
  const cmd = (label, text) => `<p>${escapeHtml(label)}</p><code class="cmd">${escapeHtml(text)}</code>`;
  const agentFirst = agentOwed ? [cmd(t.agentFirst, `asdk review run --task ${m.task.id}`)] : [];
  section(
    'commands',
    t.commands,
    change
      ? [
          `<p>${escapeHtml(owed.length ? t.commandsIntroOwed(owed) : t.commandsIntro)}</p>`,
          `<p>${escapeHtml(t.changeLine(change))}</p>`,
          ...agentFirst,
          cmd(t.pass, `asdk flow approve ${m.task.id} --change ${change}`),
          cmd(t.fail, `asdk flow refuse ${m.task.id} --change ${change} --reason "${t.reasonHere}"`),
        ]
      : [`<p>${escapeHtml(owed.length ? t.commandsIntroCommitOwed(owed) : t.commandsIntroCommit)}</p>`, ...agentFirst, cmd(t.pass, verify('pass')), cmd(t.fail, verify('fail')), cmd(t.then, `asdk wt finish ${m.task.id}`)],
  );

  const title = `${t.title(m.task.id)}${m.task.title ? `: ${m.task.title}` : ''}`;
  return [
    '<!doctype html>',
    `<html lang="${t.lang}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${CSS}</style>`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>${escapeHtml(title)}</h1>`,
    `<p class="meta">${escapeHtml(t.meta(short(m.head), m.integration, m.generated_at))}</p>`,
    ...out,
    '</main>',
    '</body>',
    '</html>',
  ].join(LF);
}
