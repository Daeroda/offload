// Markdown <-> tasks. One task per line, Obsidian-friendly:
//   - [ ] 기저귀 주문 #가정 📅 2026-10-12 ^t4k2x9a
//   - [ ] 지결 상신 #회사 #공유 📅 2026-10-13 ^t8h2k1c
//   - [ ] 책장 정리 #가정 📅 2026-W42 ^t3m9q0z     (sometime this week)
//   - [ ] 보험 갱신 확인 #가정 📅 2026-10 ^t6w1r5d  (sometime this month)
//   - [ ] 권리금 제안 #회사 📅 2026-10-13 🔗 https://notion.so/… [[메모/권리금 제안|📝]] ^t7kcbu8
//   - [x] 지결 상신 #회사 📅 2026-10-13 ✅ 2026-10-14 ^t8h2k1c  (done on the 14th)
// ⏰ = a time slot, only on a day (not a bucket). Only these go to Google Calendar:
//   - [ ] 치과 #가정 📅 2026-10-15 ⏰ 14:00-15:00 ^t2p8d4n
// 🔗 = linked documents, [[메모/…|📝]] = the task's note file (opens in Obsidian too),
// ✅ = the day it was finished, so each day can be looked back on.
// Work tasks carry a sharing level: no tag = 개인 (default, never goes to the
// team Notion page), #공유 = goes to Notion, #기밀 = hidden from logs/summaries too.
// #에이전트/… and #직접 say whether the agent or the user does it (see agent.js).
// Lines that aren't tasks (headings, notes) are kept untouched.
// Sub-tasks: a task indented right under another one belongs to it (one level
// only), and the one above becomes a project. Obsidian shows a nested checklist:
//   - [ ] 스테이벗 리뉴얼 #회사 #공유 📅 2026-12 ^t1a2b3c
//   	- [ ] 견적 3곳 받기 #회사 #공유 📅 2026-12-02 ^t4d5e6f
const Md = (() => {
  const TAG = { home: '가정', church: '교회', work: '회사' };
  const AREA = { 가정: 'home', 교회: 'church', 회사: 'work' };
  const SHARE_TAG = { shared: '공유', secret: '기밀' };
  const SHARE = { 공유: 'shared', 기밀: 'secret' };
  const AGENT_TAG = { propose: '에이전트/제안', go: '에이전트/승인', doing: '에이전트/진행', ask: '에이전트/질문', check: '에이전트/확인', mine: '직접' };
  const AGENT = Object.fromEntries(Object.entries(AGENT_TAG).map(([k, v]) => [v, k]));
  const TASK = /^([ \t]*)- \[([ xX])\] (.*)$/;

  const newId = () => 't' + Math.random().toString(36).slice(2, 8);

  function parse(text, today) {
    let top = null; // the last top-level task: parent of indented tasks below it
    return text.replace(/\r\n/g, '\n').split('\n').map(raw => {
      const m = raw.match(TASK);
      if (!m) {
        // A heading or other unindented text ends the list; blank or indented lines don't.
        if (raw.trim() && !/^[ \t]/.test(raw)) top = null;
        return { raw };
      }
      const indented = m[1].length > 0;
      // An indented task with no task above it is left exactly as written.
      if (indented && !top) return { raw };
      let rest = m[3], id, date, time, doneOn, area = 'home', share = 'private', note, agent;
      const links = [];
      rest = rest.replace(/\s+\^([\w-]+)\s*$/, (_, x) => { id = x; return ''; });
      rest = rest.replace(/\s*\[\[(?:메모\/)?([^\]|]+)\|📝\]\]/, (_, x) => { note = x.trim(); return ''; });
      rest = rest.replace(/\s*🔗\s*(\S+)/g, (_, x) => { links.push(x); return ''; });
      rest = rest.replace(/\s*✅\s*(\d{4}-\d{2}-\d{2})(?=\s|$)/, (_, x) => { doneOn = x; return ''; });
      rest = rest.replace(/\s*⏰\s*(\d{1,2}:\d{2})(?:\s*-\s*(\d{1,2}:\d{2}))?(?=\s|$)/, (_, a, b) => {
        time = [a, b].filter(Boolean).map(x => x.padStart(5, '0')).join('-');
        return '';
      });
      rest = rest.replace(/\s*📅\s*(\d{4}-(?:W\d{2}|\d{2}(?:-\d{2})?))(?=\s|$)/, (_, x) => { date = x; return ''; });
      rest = rest.replace(/\s*#(가정|교회|회사)(?=\s|$)/, (_, x) => { area = AREA[x]; return ''; });
      rest = rest.replace(/\s*#(공유|기밀)(?=\s|$)/, (_, x) => { share = SHARE[x]; return ''; });
      rest = rest.replace(/\s*#(에이전트\/(?:제안|승인|진행|질문|확인)|직접)(?=\s|$)/, (_, x) => { agent = AGENT[x]; return ''; });
      const t = { id: id || newId(), title: rest.trim(), area, share, date: date || today, done: m[2] !== ' ' };
      if (indented) t.parent = top.id; else top = t;
      if (time && t.date.length === 10) t.time = time;
      if (links.length) t.links = links;
      if (note) t.note = note;
      if (doneOn) t.doneOn = doneOn;
      if (agent) t.agent = agent;
      return t;
    });
  }

  function line(t) {
    const share = t.area === 'work' && SHARE_TAG[t.share] ? ` #${SHARE_TAG[t.share]}` : '';
    const agent = AGENT_TAG[t.agent] ? ` #${AGENT_TAG[t.agent]}` : '';
    const time = t.time && t.date.length === 10 ? ` ⏰ ${t.time}` : '';
    const links = (t.links || []).map(u => ` 🔗 ${u}`).join('');
    const note = t.note ? ` [[메모/${t.note}|📝]]` : '';
    const doneOn = t.done && t.doneOn ? ` ✅ ${t.doneOn}` : '';
    return `${t.parent ? '\t' : ''}- [${t.done ? 'x' : ' '}] ${t.title} #${TAG[t.area]}${share}${agent} 📅 ${t.date}${time}${doneOn}${links}${note} ^${t.id}`;
  }

  function serialize(entries) {
    return entries.map(e => ('raw' in e ? e.raw : line(e))).join('\n');
  }

  return { parse, serialize, newId };
})();
