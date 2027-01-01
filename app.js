const AREAS = {
  home:   { label: '가정', next: 'church' },
  church: { label: '교회', next: 'work' },
  work:   { label: '회사', next: 'home' },
};

// Work tasks only. Default is 개인: nothing goes to the team Notion page unless
// the user marks it 공유 themselves.
const SHARES = {
  private: { label: '개인', next: 'shared', hint: '개인 — 노션에 올리지 않아요' },
  shared:  { label: '공유', next: 'secret', hint: '공유 — 팀 노션에 올라가요' },
  secret:  { label: '🔒 기밀', next: 'private', hint: '기밀 — 노션·요약 모두 제외' },
};

// Placeholder until AI classification: simple keyword guess, tap the chip to fix.
const KEYWORDS = {
  work: ['스테이벗', '지결', '지출결의', '정산', '회의', '위클리', '노션', '인턴', '지원사업', '계약', '대표님', '보고', '원장', '세금'],
  church: ['가정교회', '예배', '교회', '설교', '목장', '찬양', '주일'],
};
function guessArea(text) {
  for (const [area, words] of Object.entries(KEYWORDS)) {
    if (words.some(w => text.includes(w))) return area;
  }
  return 'home';
}

const $ = sel => document.querySelector(sel);
const DAY = ['일', '월', '화', '수', '목', '금', '토'];

// A task's `date` is one of: a day (2026-10-12), a week bucket (2026-W42,
// ISO week, Monday start) or a month bucket (2026-10).
function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
}
const shiftDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const todayStr = () => ymd(new Date());
const thisWeek = () => isoWeek(new Date());
const nextWeek = () => isoWeek(shiftDays(7));
const thisMonth = () => todayStr().slice(0, 7);
const nextMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1); return ymd(d).slice(0, 7); };
const kindOf = s => (s.includes('W') ? 'week' : s.length === 7 ? 'month' : 'day');
const currentOf = kind => ({ day: todayStr, week: thisWeek, month: thisMonth })[kind]();
const isOverdue = t => !t.done && t.date < currentOf(kindOf(t.date));

function whenLabel(s) {
  const kind = kindOf(s);
  if (kind === 'week') {
    if (s === thisWeek()) return '이번 주';
    if (s === nextWeek()) return '다음 주';
    return s < thisWeek() ? '지난주' : `${+s.slice(6)}주차`;
  }
  if (kind === 'month') {
    if (s === thisMonth()) return '이번 달';
    if (s === nextMonth()) return '다음 달';
    return s < thisMonth() ? '지난달' : `${+s.slice(5)}월`;
  }
  const d = new Date(s + 'T00:00:00');
  const diff = Math.round((d - new Date(todayStr() + 'T00:00:00')) / 86400000);
  if (diff === 0) return '오늘';
  if (diff === 1) return '내일';
  if (diff === -1) return '어제';
  return `${d.getMonth() + 1}/${d.getDate()} ${DAY[d.getDay()]}`;
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 1600);
}

// Bottom sheet for choosing when a task happens.
function openWhenMenu(t) {
  const sheet = $('#sheet');
  const options = [
    ['오늘', todayStr()], ['내일', ymd(shiftDays(1))],
    ['이번 주 안에', thisWeek()], ['다음 주 안에', nextWeek()],
    ['이번 달 안에', thisMonth()], ['다음 달 안에', nextMonth()],
  ];
  const list = $('#sheet-options');
  list.innerHTML = '';
  const pick = value => {
    closeSheet();
    if (!value || value === t.date) return;
    Store.update(t.id, kindOf(value) === 'day' ? { date: value } : { date: value, time: null });
    toast(`${whenLabel(value)}(으)로 옮겼어요${t.time && kindOf(value) !== 'day' ? ' (시간은 뺐어요)' : ''}`);
  };
  for (const [label, value] of options) {
    const b = document.createElement('button');
    b.textContent = label;
    if (value === t.date) b.className = 'current';
    b.onclick = () => pick(value);
    list.appendChild(b);
  }
  const date = $('#sheet-date');
  date.value = kindOf(t.date) === 'day' ? t.date : '';
  date.onchange = () => pick(date.value);
  // Desktop browsers only open the picker from the calendar icon, not the box.
  date.onclick = () => { try { date.showPicker(); } catch {} };
  sheet.hidden = false;
}
function closeSheet() { $('#sheet').hidden = true; }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

// Projects: a task with sub-tasks under it (one level). Sub-tasks show in the
// date lists with their project's name; projects get their own section.
const childrenOf = id => Store.list().filter(t => t.parent === id);
const isProject = t => !t.parent && Store.list().some(x => x.parent === t.id);
const projectOf = t => t.parent && Store.list().find(x => x.id === t.parent);
const progress = kids => `${kids.filter(k => k.done).length}/${kids.length}`;

// Who does it. Once the user hands a task over it leaves the date lists and
// stays in the 🤖 box until they check it off or take it back.
const AGENT_LABEL = { propose: '🤖 제안', go: '🤖 맡김', doing: '🤖 진행 중', ask: '🤖 질문', check: '🤖 확인' };
const withAgent = t => !t.done && ['go', 'doing', 'ask', 'check'].includes(t.agent);

// `doneOn` is the day a check-off is recorded for: today, or the day being
// looked back on in the day panel. `inProject` hides the project name when
// the list is already inside that project.
function taskItem(t, doneOn = todayStr(), inProject = false) {
  const li = document.createElement('li');
  li.className = t.done ? 'done' : '';
  li.innerHTML = `
    <button class="check" aria-label="완료 표시"></button>
    <span class="title"><span class="proj"></span><span class="text"></span><span class="progress muted"></span></span>
    ${!t.done && AGENT_LABEL[t.agent] ? `<span class="agent-tag s-${t.agent}">${AGENT_LABEL[t.agent]}</span>` : ''}
    <span class="marks"></span>
    <button class="date${isOverdue(t) ? ' overdue' : ''}" aria-label="언제 할지 바꾸기"></button>
    <button class="chip ${t.area}">${AREAS[t.area].label}</button>
    ${t.area === 'work' ? `<button class="share ${t.share || 'private'}" aria-label="공유 범위">${SHARES[t.share || 'private'].label}</button>` : ''}
    <button class="del" aria-label="삭제">×</button>`;
  const title = li.querySelector('.title');
  title.querySelector('.text').textContent = t.title;
  title.onclick = () => openDetail(t.id);
  const proj = !inProject && projectOf(t);
  if (proj) title.querySelector('.proj').textContent = `${proj.share === 'secret' ? '🔒 기밀' : proj.title} › `;
  const kids = childrenOf(t.id);
  if (kids.length) title.querySelector('.progress').textContent = ` ${progress(kids)}`;

  const marks = li.querySelector('.marks');
  const link = (t.links || []).find(isWebLink);
  if (link) {
    const a = document.createElement('a');
    a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = '🔗'; a.setAttribute('aria-label', '연결된 문서 열기');
    marks.appendChild(a);
  }
  if (t.note) {
    const b = document.createElement('button');
    b.textContent = '📝'; b.setAttribute('aria-label', '메모 보기');
    b.onclick = () => openDetail(t.id);
    marks.appendChild(b);
  }

  const date = li.querySelector('.date');
  date.textContent = whenLabel(t.date) + (t.time ? ` ${t.time.slice(0, 5)}` : '');
  date.onclick = () => openWhenMenu(t);

  const shareBtn = li.querySelector('.share');
  if (shareBtn) shareBtn.onclick = () => {
    const next = SHARES[t.share || 'private'].next;
    Store.update(t.id, { share: next });
    toast(SHARES[next].hint);
  };
  li.querySelector('.check').onclick = () =>
    Store.update(t.id, t.done ? { done: false, doneOn: null } : { done: true, doneOn });
  li.querySelector('.chip').onclick = () => Store.update(t.id, { area: AREAS[t.area].next });
  li.querySelector('.del').onclick = () => {
    if (kids.length && !confirm(`세부 할 일 ${kids.length}개도 함께 지울까요?`)) return;
    if (t.id === detailId) closeDetail();
    Store.remove(t.id);
  };
  return li;
}

// Shows a kind's current items, plus undone overdue ones and (for buckets) future ones.
function renderList(sel, kind) {
  const cur = currentOf(kind);
  const tasks = Store.list().filter(t =>
    kindOf(t.date) === kind && !isProject(t) && !withAgent(t) &&
    (t.date === cur || (!t.done && (t.date < cur || kind !== 'day'))));
  tasks.sort((a, b) => a.done - b.done || a.date.localeCompare(b.date) || (a.time || '~').localeCompare(b.time || '~'));
  const ul = $(sel);
  ul.innerHTML = '';
  tasks.forEach(t => ul.appendChild(taskItem(t)));
  $(`${sel}-empty`).hidden = tasks.length > 0;
}

function renderToday() {
  renderList('#today', 'day');
  renderList('#bucket-week', 'week');
  renderList('#bucket-month', 'month');
  renderProjects();
  const d = new Date();
  $('#today-label').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAY[d.getDay()]})`;
}

const openProjects = new Set(); // projects folded open in the 📁 list
// Projects still going, soonest first. A finished project stays one more day.
function renderProjects() {
  const projects = Store.list().filter(t => isProject(t) && (!t.done || t.doneOn === todayStr()));
  projects.sort((a, b) => a.done - b.done || a.date.localeCompare(b.date));
  const ul = $('#projects');
  ul.innerHTML = '';
  projects.forEach(t => {
    const li = taskItem(t);
    const open = openProjects.has(t.id);
    li.classList.add('project');
    // Tapping the name folds the sub-tasks open/closed; ⋯ opens the full detail.
    const title = li.querySelector('.title');
    title.insertAdjacentHTML('afterbegin', `<span class="fold-mark">${open ? '▾' : '▸'}</span>`);
    title.setAttribute('aria-expanded', String(open));
    title.onclick = () => {
      openProjects.has(t.id) ? openProjects.delete(t.id) : openProjects.add(t.id);
      renderProjects();
    };
    const more = document.createElement('button');
    more.className = 'more-detail'; more.textContent = '⋯';
    more.setAttribute('aria-label', '프로젝트 자세히 보기');
    more.onclick = () => openDetail(t.id);
    li.querySelector('.marks').appendChild(more);
    ul.appendChild(li);
    if (!open) return;
    const kids = childrenOf(t.id);
    kids.sort((a, b) => a.done - b.done || a.date.localeCompare(b.date) || (a.time || '~').localeCompare(b.time || '~'));
    const box = document.createElement('li');
    box.className = 'proj-kids';
    const sub = document.createElement('ul');
    sub.className = 'list';
    kids.forEach(k => sub.appendChild(taskItem(k, todayStr(), true)));
    box.appendChild(sub);
    ul.appendChild(box);
  });
  $('#projects-empty').hidden = projects.length > 0;
}

// 🤖 box: what needs the user first, then proposals, then what the agent has in hand.
const AGENT_GROUPS = [
  ['확인해 주세요', ['ask', 'check']],
  ['맡겨도 될까요?', ['propose']],
  ['맡긴 일', ['doing', 'go']],
];
// The agent looks at open tasks due within a week; the rest wait their turn.
const waitsForReview = t => !t.done && !t.agent && !isProject(t) && kindOf(t.date) !== 'month'
  && t.date <= (kindOf(t.date) === 'week' ? nextWeek() : ymd(shiftDays(7)));

function renderAgent() {
  const open = Store.list().filter(t => !t.done && AGENT_LABEL[t.agent]);
  const ul = $('#agent-list');
  ul.innerHTML = '';
  for (const [name, states] of AGENT_GROUPS) {
    const list = open.filter(t => states.includes(t.agent));
    if (!list.length) continue;
    list.sort((a, b) => states.indexOf(a.agent) - states.indexOf(b.agent) || a.date.localeCompare(b.date));
    const head = document.createElement('li');
    head.className = 'agent-head';
    head.textContent = `${name} ${list.length}`;
    ul.appendChild(head);
    list.forEach(t => ul.appendChild(agentItem(t)));
  }
  const need = open.filter(t => t.agent === 'ask' || t.agent === 'check').length;
  const waiting = Store.list().filter(waitsForReview).length;
  const last = Agent.lastReviewed();
  $('#agent-label').textContent = need ? `확인할 일 ${need}개` : '';
  $('#agent-last').textContent = [last && `마지막 검토 ${last}`, waiting && `검토 전 ${waiting}개`].filter(Boolean).join(' · ');
  $('#agent-last').hidden = !last && !waiting;
  $('#agent-empty').hidden = open.length > 0;
  $('#agent-alerts').hidden = !('Notification' in window) || Notification.permission !== 'default';
}

// The words that matter now: the question, the result, or the plan.
function agentWords(t) {
  const about = Agent.about(t.id);
  const w = t.agent === 'ask' ? about.question : t.agent === 'check' ? about.result : about.plan;
  const p = document.createElement('p');
  p.className = 'agent-words';
  p.textContent = w ? w.text : { ask: '물어볼 것이 있어요.', check: '다 했어요.', propose: '계획은 다음 검토 때 적어요.' }[t.agent] || '';
  for (const u of (w && w.links) || []) {
    if (!isWebLink(u)) continue;
    const a = document.createElement('a');
    a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = `🔗 ${linkLabel(u)}`;
    p.append(' ', a);
  }
  return p;
}

function setAgent(t, agent, msg) { Store.update(t.id, { agent }); toast(msg); }
// Handing it back: the note is where the user answers or says what to fix.
function answerAgent(t) {
  openDetail(t.id).then(() => $('#detail-note').focus());
}

function agentItem(t) {
  const li = document.createElement('li');
  li.className = `agent-item s-${t.agent}`;
  li.innerHTML = `
    <div class="agent-row">
      <span class="title"><span class="proj"></span><span class="text"></span></span>
      <span class="agent-tag s-${t.agent}">${AGENT_LABEL[t.agent]}</span>
      <button class="date${isOverdue(t) ? ' overdue' : ''}" aria-label="언제 할지 바꾸기"></button>
    </div>`;
  const proj = projectOf(t);
  if (proj) li.querySelector('.proj').textContent = `${proj.share === 'secret' ? '🔒 기밀' : proj.title} › `;
  li.querySelector('.text').textContent = t.title;
  li.querySelector('.title').onclick = () => openDetail(t.id);
  const date = li.querySelector('.date');
  date.textContent = whenLabel(t.date);
  date.onclick = () => openWhenMenu(t);
  li.appendChild(agentWords(t));

  const acts = document.createElement('div');
  acts.className = 'agent-acts';
  const add = (label, fn, main) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; if (main) b.className = 'main';
    b.onclick = fn;
    acts.appendChild(b);
  };
  const go = (label, main) => add(label, () => setAgent(t, 'go', '맡겼어요. 끝나면 알려 드릴게요'), main);
  if (t.agent === 'propose') go('맡기기', true);
  if (t.agent === 'ask') { add('답 적기', () => answerAgent(t), true); go('다시 맡기기'); }
  if (t.agent === 'check') {
    add('완료', () => { Store.update(t.id, { done: true, doneOn: todayStr() }); toast('완료했어요'); }, true);
    add('고칠 점 적기', () => answerAgent(t));
    go('다시 맡기기');
  }
  add('내가 할게요', () => setAgent(t, 'mine', '내 할 일로 가져왔어요'));
  li.appendChild(acts);
  return li;
}

// Detail panel: hand any task over (or take it back) without waiting for a proposal.
function renderDetailAgent() {
  const t = detailTask();
  if (!t) return;
  $('#detail-agent-box').hidden = t.done || isProject(t);
  const mine = !withAgent(t);
  $('#detail-agent-state').textContent = { propose: '· 맡겨도 되는지 기다려요', go: '· 맡겼어요', doing: '· 진행 중', ask: '· 질문이 있어요. 메모에 답해 주세요', check: '· 확인해 주세요. 고칠 점은 메모에 적어 주세요', mine: '· 내가 하는 일' }[t.agent] || '';
  const words = $('#detail-agent-words');
  words.innerHTML = '';
  if (AGENT_LABEL[t.agent]) words.appendChild(agentWords(t));
  const again = t.agent === 'ask' || t.agent === 'check';
  const b = $('#detail-agent');
  b.textContent = again ? '🤖 다시 맡기기' : mine ? '🤖 에이전트에게 맡기기' : '내가 할게요';
  b.onclick = () => (again || mine
    ? setAgent(t, 'go', '맡겼어요. 끝나면 알려 드릴게요')
    : setAgent(t, 'mine', '내 할 일로 가져왔어요'));
}

// Tell the user when something newly needs them: a toast while they're looking, a
// system notification otherwise, and a number on the app icon. There is no push
// server, so this only works while the app is open and signed in to Drive.
const SEEN = 'offload.agent.seen.v1';
function alertAgent() {
  if (Store.status() !== 'synced') return;
  const need = Store.list().filter(t => !t.done && (t.agent === 'ask' || t.agent === 'check'));
  if (navigator.setAppBadge) (need.length ? navigator.setAppBadge(need.length) : navigator.clearAppBadge()).catch(() => {});
  let seen;
  try { seen = JSON.parse(localStorage.getItem(SEEN)) || []; } catch { seen = []; }
  const now = need.map(t => `${t.id}:${t.agent}`);
  const fresh = need.filter(t => !seen.includes(`${t.id}:${t.agent}`));
  if (fresh.length || seen.length !== now.length) { try { localStorage.setItem(SEEN, JSON.stringify(now)); } catch {} }
  if (!fresh.length) return;
  const name = t => (t.share === 'secret' ? '기밀 업무' : t.title);
  const text = fresh.length > 1 ? `확인할 일이 ${fresh.length}개 생겼어요`
    : `${fresh[0].agent === 'ask' ? '질문이 있어요' : '다 했어요'}: ${name(fresh[0])}`;
  if (!document.hidden) { toast(`🤖 ${text}`); return; }
  if (!alertsOn() || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.ready
    .then(r => r.showNotification('Offload 에이전트', { body: text, icon: 'icon-192.png', tag: 'agent' }))
    .catch(() => {});
}
const alertsOn = () => 'Notification' in window && Notification.permission === 'granted';
$('#agent-alerts').addEventListener('click', async () => {
  const ok = await Notification.requestPermission();
  toast(ok === 'granted' ? '앱이 열려 있는 동안 알려 드릴게요' : '알림을 켜지 않았어요');
  renderAgent();
});

// Detail panel: a project lists its sub-tasks and takes new ones; a sub-task
// links back to its project. Only one level, so sub-tasks can't have their own.
function renderDetailSubs() {
  const t = detailTask();
  if (!t) return;
  const proj = projectOf(t);
  $('#detail-parent').hidden = !proj;
  if (proj) $('#detail-parent').textContent = `📁 ${proj.title} ›`;
  $('#detail-subs-box').hidden = !!t.parent;
  if (t.parent) return;
  const kids = childrenOf(t.id);
  const ul = $('#detail-subs');
  ul.innerHTML = '';
  kids.forEach(k => ul.appendChild(taskItem(k, todayStr(), true)));
  $('#detail-subs-state').textContent = kids.length ? `· ${progress(kids)} 끝냄` : '· 달면 프로젝트가 돼요';
}

$('#detail-parent').addEventListener('click', () => {
  const p = projectOf(detailTask() || {});
  if (p) { saveDetailTitle(); openDetail(p.id); }
});

$('#detail-sub-form').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#detail-sub');
  const title = input.value.replace(/\s+/g, ' ').trim();
  const p = detailTask();
  if (!p || p.parent || !title) return;
  const first = !isProject(p);
  // Starts when the project is due (today if that's already past); move it from the list.
  const date = isOverdue(p) ? todayStr() : p.date;
  const task = { id: Md.newId(), title, area: p.area, date, done: false, parent: p.id };
  if (p.share) task.share = p.share;
  Store.add(task);
  input.value = '';
  input.focus();
  toast(first ? '프로젝트가 됐어요' : `${whenLabel(date)}에 담았어요`);
});

// Only real web links become clickable; anything else in the file stays text.
const isWebLink = u => /^https?:\/\/\S+$/i.test(u);
function linkLabel(u) {
  try {
    const url = new URL(u);
    const host = url.hostname.replace(/^www\./, '');
    if (host.endsWith('notion.so') || host.endsWith('notion.site')) return '노션 문서';
    if (host === 'docs.google.com') return '구글 문서';
    if (host === 'drive.google.com') return '구글 드라이브';
    return host;
  } catch { return u; }
}

// Detail panel: title, linked documents and the task's note.
let detailId = null;
const detailTask = () => Store.list().find(t => t.id === detailId);
const autosize = el => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };

async function openDetail(id) {
  detailId = id;
  const t = detailTask();
  if (!t) return;
  const title = $('#detail-title');
  title.value = t.title;
  renderDetailLinks();
  renderDetailTime();
  renderDetailSubs();
  renderDetailAgent();
  $('#detail-sub').value = '';
  const note = $('#detail-note');
  note.value = t.note ? Notes.text(t.note) : '';
  $('#detail').hidden = false;
  autosize(title);
  if (!t.note) { renderNoteState(); return; }
  // Read-only until the latest version arrives, so typing never lands on a stale copy.
  note.readOnly = true;
  renderNoteState();
  try {
    const text = await Notes.open(t.note);
    if (detailId === id) note.value = text;
  } catch { toast('메모를 불러오지 못했어요'); }
  note.readOnly = false;
  renderNoteState();
}

// When: the day (or bucket) and, for a day, a time slot. Setting a time puts it on Google Calendar.
function renderDetailTime() {
  const t = detailTask();
  if (!t) return;
  const onDay = kindOf(t.date) === 'day';
  const d = new Date(t.date + 'T00:00:00');
  const label = whenLabel(t.date);
  $('#detail-when').textContent = onDay && !label.includes('/')
    ? `${label} · ${d.getMonth() + 1}/${d.getDate()} ${DAY[d.getDay()]}` : label;
  const [start = '', end = ''] = (t.time || '').split('-');
  for (const el of [$('#detail-start'), $('#detail-end')]) el.disabled = !onDay;
  if (document.activeElement !== $('#detail-start')) $('#detail-start').value = start;
  if (document.activeElement !== $('#detail-end')) $('#detail-end').value = end;
  $('#detail-time-clear').hidden = !t.time;
  $('#detail-time-state').textContent = !onDay ? '· 날짜를 정하면 넣을 수 있어요'
    : !t.time ? '· 넣으면 구글 캘린더에 올라가요'
    : !Calendar.ready() ? '· 캘린더 연결이 필요해요'
    : Calendar.status() === 'error' ? '· 캘린더에 올리지 못했어요' : '· 구글 캘린더에 올라가요';
}

const addHour = hhmm => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${String((h + 1) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

function saveDetailTime(changed) {
  const t = detailTask();
  if (!t) return;
  const start = $('#detail-start').value;
  let end = $('#detail-end').value;
  if (!start) { if (changed === 'start' && t.time) Store.update(t.id, { time: null }); return; }
  // A new or moved start keeps an hour-long slot unless the end is still after it.
  if (!end || end <= start) end = addHour(start);
  const time = `${start}-${end}`;
  if (time !== t.time) {
    Store.update(t.id, { time });
    toast(Calendar.ready() ? '캘린더에 올릴게요' : '시간을 넣었어요 · 캘린더는 다시 연결이 필요해요');
  }
}

$('#detail-when').addEventListener('click', () => { const t = detailTask(); if (t) openWhenMenu(t); });
$('#detail-start').addEventListener('change', () => saveDetailTime('start'));
$('#detail-end').addEventListener('change', () => saveDetailTime('end'));
$('#detail-time-clear').addEventListener('click', () => {
  const t = detailTask();
  if (t) { Store.update(t.id, { time: null }); toast('시간을 뺐어요 · 캘린더에서도 지울게요'); }
});

function closeDetail() {
  if ($('#detail').hidden) return;
  saveDetailTitle();
  $('#detail').hidden = true;
  detailId = null;
  Notes.flush();
}

function saveDetailTitle() {
  const t = detailTask();
  const text = $('#detail-title').value.replace(/\s+/g, ' ').trim();
  if (t && text && text !== t.title) { Store.update(t.id, { title: text }); toast('고쳤어요'); }
}

function renderDetailLinks() {
  const t = detailTask();
  const ul = $('#detail-links');
  ul.innerHTML = '';
  for (const u of (t && t.links) || []) {
    const li = document.createElement('li');
    const a = document.createElement(isWebLink(u) ? 'a' : 'span');
    if (isWebLink(u)) { a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    a.textContent = linkLabel(u);
    a.title = u;
    const del = document.createElement('button');
    del.textContent = '×'; del.className = 'del'; del.setAttribute('aria-label', '링크 빼기');
    del.onclick = () => Store.update(t.id, { links: t.links.filter(x => x !== u) });
    li.append(a, del);
    ul.appendChild(li);
  }
}

function renderNoteState() {
  const t = detailTask();
  const el = $('#detail-note-state');
  if (!t || !t.note) { el.textContent = ''; return; }
  el.textContent = $('#detail-note').readOnly ? '· 불러오는 중…'
    : !Notes.pending(t.note) ? `· 옵시디언 메모/${t.note}`
    : Drive.canSync() ? '· 저장 중…' : '· 이 기기에 저장됨';
}

$('#detail-title').addEventListener('input', e => autosize(e.target));
$('#detail-title').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.target.blur(); }
});
$('#detail-title').addEventListener('blur', saveDetailTitle);
$('#detail-close').addEventListener('click', closeDetail);
$('#detail').addEventListener('click', e => { if (e.target.id === 'detail') closeDetail(); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('#pick').hidden) closePick();
  else if (detailId) closeDetail(); else closeDay();
});

$('#detail-link-form').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#detail-link');
  const u = input.value.trim();
  const t = detailTask();
  if (!t || !u) return;
  if (!isWebLink(u)) { toast('https:// 로 시작하는 링크만 넣을 수 있어요'); return; }
  if (!(t.links || []).includes(u)) Store.update(t.id, { links: [...(t.links || []), u] });
  input.value = '';
});

$('#detail-note').addEventListener('input', e => {
  const t = detailTask();
  if (!t) return;
  let name = t.note;
  if (!name) {
    if (!e.target.value.trim()) return;
    name = Notes.nameFor(t.title, Store.list().map(x => x.note).filter(Boolean));
    Store.update(t.id, { note: name });
  }
  Notes.edit(name, e.target.value);
});

Notes.onChange(name => {
  const t = detailTask();
  if (!t || t.note !== name) return;
  const note = $('#detail-note');
  // A save may have merged in an Obsidian edit; show it unless the user is typing.
  if (document.activeElement !== note && Notes.text(name) !== note.value) note.value = Notes.text(name);
  renderNoteState();
});

// Fixed events the user told us about. Calendar sync replaces this later.
function fixedEvents(date) {
  const ev = [];
  const dow = date.getDay();
  const nth = Math.ceil(date.getDate() / 7);
  if (dow === 6 && nth !== 1) ev.push('가정교회 17:30');
  if (dow === 0 && nth === 1) ev.push('가정교회 (예배 후, 우리 집)');
  if (dow === 3) ev.push('재택 (기본)');
  return ev;
}

// Tapping a day opens that day's panel.
function dayHead(d, extra = '') {
  const head = document.createElement('li');
  head.className = 'day-head';
  const b = document.createElement('button');
  b.textContent = `${d.getMonth() + 1}/${d.getDate()} (${DAY[d.getDay()]})${extra} ›`;
  b.onclick = () => openDay(ymd(d));
  head.appendChild(b);
  return head;
}

// Next 7 days after today, one row per task so each can be moved.
function renderWeek() {
  const ul = $('#week');
  ul.innerHTML = '';
  const tasks = Store.list();

  for (let i = 1; i <= 7; i++) {
    const d = shiftDays(i);
    const key = ymd(d);
    const events = fixedEvents(d);
    const dayTasks = tasks.filter(t => t.date === key && !t.done && !isProject(t) && !withAgent(t));
    if (!events.length && !dayTasks.length) continue;

    ul.appendChild(dayHead(d));
    for (const ev of events) {
      const li = document.createElement('li');
      li.className = 'event';
      li.textContent = ev;
      ul.appendChild(li);
    }
    dayTasks.forEach(t => ul.appendChild(taskItem(t)));
  }
}

// 돌아보기 tab: one card per day, newest first — what got done, what was left,
// and the start of that day's journal. Tapping a card opens the day panel.
// Days with nothing at all are skipped (today always shows).
const REVIEW_STEP = 14;
let reviewDays = REVIEW_STEP;

// 일지만: every day with a journal, newest first, the whole text — like paging
// through a diary. Which days have one comes from a single Drive listing.
let reviewMode = 'all';
let diaryDays = null; // null until the first listing arrives

function renderJournalOnly() {
  const ul = $('#review-list');
  ul.innerHTML = '';
  const days = (diaryDays || []).filter(d => Journal.body(d).trim() || !journalLoaded.has(d));
  for (const key of days) {
    const d = new Date(key + 'T00:00:00');
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.onclick = () => openDay(key);
    const head = document.createElement('p');
    head.className = 'review-head';
    const rel = { 0: ' · 오늘', [-1]: ' · 어제' }[whenOffset(key)] || '';
    head.textContent = `${d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + '. ' : ''}${d.getMonth() + 1}/${d.getDate()} (${DAY[d.getDay()]})${rel}`;
    const p = document.createElement('p');
    const text = Journal.body(key).trim();
    p.className = 'review-journal full' + (text ? '' : ' empty-journal');
    p.textContent = text || '불러오는 중…';
    b.append(head, p);
    li.appendChild(b);
    ul.appendChild(li);
  }
  $('#review-label').textContent = diaryDays ? `${days.length}일` : '찾는 중…';
  $('#review-list-empty').textContent = diaryDays ? '아직 쓴 일지가 없어요. 날짜를 눌러 하루를 돌아보세요.' : '';
  $('#review-list-empty').hidden = days.length > 0;
  $('#review-more').hidden = true;
}

const journalLoaded = new Set();
async function loadJournalOnly() {
  try {
    diaryDays = await Journal.written(todayStr());
  } catch {
    toast('일지 목록을 불러오지 못했어요');
    diaryDays = diaryDays || [];
  }
  if (reviewMode !== 'journal') return;
  renderReview();
  Journal.preload(diaryDays, day => { journalLoaded.add(day); if (reviewMode === 'journal') renderReview(); });
}

document.querySelectorAll('#review-mode button').forEach(b => {
  b.onclick = () => {
    reviewMode = b.dataset.mode;
    document.querySelectorAll('#review-mode button').forEach(x => x.classList.toggle('on', x === b));
    renderReview();
    if (reviewMode === 'journal') loadJournalOnly(); else loadReviewJournals();
  };
});

function renderReview() {
  if (reviewMode === 'journal') { renderJournalOnly(); return; }
  $('#review-more').hidden = false;
  $('#review-list-empty').textContent = '아직 돌아볼 날이 없어요.';
  const ul = $('#review-list');
  ul.innerHTML = '';
  const tasks = Store.list();
  let shown = 0, doneAll = 0;
  for (let i = 0; i < reviewDays; i++) {
    const d = shiftDays(-i);
    const key = ymd(d);
    const done = tasks.filter(t => t.done && finishedOn(t) === key);
    const left = tasks.filter(t => !t.done && t.date === key);
    const journal = Journal.body(key).trim();
    if (i > 0 && !done.length && !left.length && !journal) continue;
    shown++;
    doneAll += done.length;

    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.onclick = () => openDay(key);
    const rel = { 0: ' · 오늘', 1: ' · 어제' }[i] || '';
    const head = document.createElement('p');
    head.className = 'review-head';
    head.textContent = `${d.getMonth() + 1}/${d.getDate()} (${DAY[d.getDay()]})${rel}`;
    const count = document.createElement('span');
    count.className = 'muted';
    count.textContent = [done.length && `한 일 ${done.length}`, left.length && `${i ? '못 한 일' : '남은 일'} ${left.length}`]
      .filter(Boolean).join(' · ');
    head.appendChild(count);
    b.appendChild(head);
    if (done.length) {
      const p = document.createElement('p');
      p.className = 'review-done';
      p.textContent = done.map(t => (t.share === 'secret' ? '🔒 기밀 업무' : t.title)).join(' · ');
      b.appendChild(p);
    }
    const p = document.createElement('p');
    p.className = 'review-journal' + (journal ? '' : ' empty-journal');
    p.textContent = journal || '일지 쓰기 ›';
    b.appendChild(p);
    li.appendChild(b);
    ul.appendChild(li);
  }
  $('#review-label').textContent = `지난 ${reviewDays}일${doneAll ? ` · ${doneAll}개 끝냄` : ''}`;
  $('#review-list-empty').hidden = shown > 0;
}

$('#review-more').addEventListener('click', () => {
  reviewDays += REVIEW_STEP;
  renderReview();
  loadReviewJournals();
});

// Journals come from Drive one day at a time, only when 돌아보기 is opened.
function loadReviewJournals() {
  const days = Array.from({ length: reviewDays }, (_, i) => ymd(shiftDays(-i)));
  Journal.preload(days, renderReview);
}

// Day panel: what got done that day, what was left, and the day's journal.
// Tasks finished before ✅ dates were recorded count for their scheduled day.
let dayKey = null;
const finishedOn = t => t.doneOn || (kindOf(t.date) === 'day' ? t.date : null);

function renderDay() {
  const key = dayKey;
  const d = new Date(key + 'T00:00:00');
  const rel = { 0: ' · 오늘', 1: ' · 내일', [-1]: ' · 어제' }[whenOffset(key)] || '';
  $('#day-title').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAY[d.getDay()]})${rel}`;
  const tasks = Store.list();
  const done = tasks.filter(t => t.done && finishedOn(t) === key);
  const left = tasks.filter(t => !t.done && t.date === key);
  const stampOn = key < todayStr() ? key : todayStr();
  for (const [sel, list] of [['#day-done', done], ['#day-left', left]]) {
    const ul = $(sel);
    ul.innerHTML = '';
    list.forEach(t => ul.appendChild(taskItem(t, stampOn)));
    $(`${sel}-empty`).hidden = list.length > 0;
  }
  $('#day-left-label').textContent = key < todayStr() ? '못 한 일' : '할 일';
  renderDayNoteState();
}
const whenOffset = key =>
  Math.round((new Date(key + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 86400000);

async function openDay(key) {
  if (dayKey && dayKey !== key) Journal.flush();
  dayKey = key;
  const note = $('#day-note');
  note.value = Journal.body(key);
  renderDay();
  $('#day').hidden = false;
  // Read-only until the latest version arrives, so typing never lands on a stale copy.
  note.readOnly = true;
  renderDayNoteState();
  try {
    const text = await Journal.open(key);
    if (dayKey === key) note.value = text;
  } catch { toast('일지를 불러오지 못했어요'); }
  if (dayKey === key) note.readOnly = false;
  renderDayNoteState();
}

function closeDay() {
  if ($('#day').hidden) return;
  $('#day').hidden = true;
  dayKey = null;
  Journal.flush();
}

function renderDayNoteState() {
  if (!dayKey) return;
  $('#day-note-state').textContent = $('#day-note').readOnly ? '· 불러오는 중…'
    : !Journal.pending(dayKey) ? `· 옵시디언 일지/${dayKey}`
    : Drive.canSync() ? '· 저장 중…' : '· 이 기기에 저장됨';
}

$('#day-note').addEventListener('input', e => { if (dayKey) Journal.write(dayKey, e.target.value); });
Journal.onChange(day => {
  if (day !== dayKey) return;
  const note = $('#day-note');
  if (document.activeElement !== note && !note.readOnly && Journal.body(day) !== note.value) note.value = Journal.body(day);
  renderDayNoteState();
});
const moveDay = n => { const d = new Date(dayKey + 'T00:00:00'); d.setDate(d.getDate() + n); openDay(ymd(d)); };
$('#day-prev').addEventListener('click', () => moveDay(-1));
$('#day-next').addEventListener('click', () => moveDay(1));
$('#day-close').addEventListener('click', closeDay);
$('#day').addEventListener('click', e => { if (e.target.id === 'day') closeDay(); });
$('#today-journal').addEventListener('click', () => openDay(todayStr()));

// Where new captures go. Stays on the chosen target so several items can be
// dumped in a row; resets to 오늘 when the app is reopened.
const TARGETS = {
  day:   { label: '오늘', value: todayStr },
  week:  { label: '이번 주 안에', value: thisWeek },
  month: { label: '이번 달 안에', value: thisMonth },
  idea:  { label: '아이디어' },
};
let target = 'day';
// 📅 picks a day (or bucket) and an optional time for the next capture only.
let picked = null; // { date, time }
const pickedLabel = p => whenLabel(p.date) + (p.time ? ` ${p.time.slice(0, 5)}` : '');
function renderTargets() {
  document.querySelectorAll('#targets button').forEach(b => {
    b.classList.toggle('on', b.dataset.target === target);
  });
  $('#target-pick').textContent = target === 'pick' && picked ? `📅 ${pickedLabel(picked)}` : '📅';
}
document.querySelectorAll('#targets button').forEach(b => {
  b.onclick = () => {
    if (b.dataset.target === 'pick') { openPick(); return; }
    target = b.dataset.target;
    picked = null;
    renderTargets();
    // Choosing where to put things also shows that list.
    showTab(target === 'idea' ? 'ideas' : 'tasks');
    $('#input').focus();
  };
});

// Sheet behind 📅: day options, a date picker and a time slot.
let pickDate = null;
function openPick() {
  pickDate = picked ? picked.date : todayStr();
  const [start = '', end = ''] = ((picked && picked.time) || '').split('-');
  $('#pick-start').value = start;
  $('#pick-end').value = end;
  renderPick();
  $('#pick').hidden = false;
}
function renderPick() {
  const options = [
    ['오늘', todayStr()], ['내일', ymd(shiftDays(1))],
    ['이번 주 안에', thisWeek()], ['다음 주 안에', nextWeek()],
    ['이번 달 안에', thisMonth()], ['다음 달 안에', nextMonth()],
  ];
  const list = $('#pick-options');
  list.innerHTML = '';
  for (const [label, value] of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (value === pickDate) b.className = 'current';
    b.onclick = () => { pickDate = value; renderPick(); };
    list.appendChild(b);
  }
  const onDay = kindOf(pickDate) === 'day';
  const custom = onDay && !options.some(([, v]) => v === pickDate);
  const day = $('#pick-day');
  day.firstChild.textContent = custom ? `${whenLabel(pickDate)} ✓` : '날짜 고르기…';
  day.classList.toggle('current', custom);
  $('#pick-date').value = onDay ? pickDate : '';
  for (const el of [$('#pick-start'), $('#pick-end')]) el.disabled = !onDay;
  $('#pick-time-state').textContent = onDay ? '· 넣으면 구글 캘린더에 올라가요' : '· 날짜를 정하면 넣을 수 있어요';
  $('#pick-ok').textContent = $('#input').value.trim() ? '담기' : '정하기';
}
function closePick() { $('#pick').hidden = true; $('#input').focus(); }
$('#pick-date').addEventListener('change', e => { if (e.target.value) { pickDate = e.target.value; renderPick(); } });
$('#pick-date').addEventListener('click', e => { try { e.target.showPicker(); } catch {} });
$('#pick-start').addEventListener('change', () => {
  const start = $('#pick-start').value, end = $('#pick-end').value;
  if (start && (!end || end <= start)) $('#pick-end').value = addHour(start);
});
$('#pick-cancel').addEventListener('click', closePick);
$('#pick').addEventListener('click', e => { if (e.target.id === 'pick') closePick(); });
$('#pick-ok').addEventListener('click', () => {
  const start = $('#pick-start').value;
  let end = $('#pick-end').value;
  if (start && (!end || end <= start)) end = addHour(start);
  const time = kindOf(pickDate) === 'day' && start ? `${start}-${end}` : null;
  picked = { date: pickDate, time };
  target = 'pick';
  renderTargets();
  showTab('tasks');
  $('#pick').hidden = true;
  // Typed first, picked the day after: put it in right away.
  if ($('#input').value.trim()) $('#capture').requestSubmit();
  else $('#input').focus();
});

// Tabs: 할 일 · 돌아보기 · 아이디어. The capture box stays on top of all three.
let tab = 'tasks';
function showTab(name) {
  if (name === tab) return;
  tab = name;
  document.querySelectorAll('.tab').forEach(el => { el.hidden = el.dataset.tab !== name; });
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  window.scrollTo(0, 0);
  if (name === 'review') { renderReview(); if (reviewMode === 'journal') loadJournalOnly(); else loadReviewJournals(); }
}
document.querySelectorAll('#tabs button').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
document.querySelector('#tabs button[data-tab="tasks"]').classList.add('on');

$('#capture').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#input');
  // A pasted link becomes the task's document instead of part of the title.
  const links = input.value.match(/https?:\/\/\S+/gi) || [];
  const title = input.value.replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ').trim() || (links.length ? linkLabel(links[0]) : '');
  if (!title) return;
  if (target === 'idea') {
    Ideas.add(input.value.replace(/\s+/g, ' ').trim(), todayStr());
    input.value = '';
    input.focus();
    toast('아이디어에 담았어요');
    return;
  }
  const area = guessArea(title);
  const date = target === 'pick' ? picked.date : TARGETS[target].value();
  const task = { id: Md.newId(), title, area, date, done: false };
  if (target === 'pick' && picked.time) task.time = picked.time;
  if (links.length) task.links = links;
  Store.add(task);
  input.value = '';
  input.focus();
  if (target === 'pick') {
    toast(`${pickedLabel(picked)} · ${AREAS[area].label}에 담았어요${task.time ? ' · 캘린더에도 올릴게요' : ''}`);
    // A picked day and time is for one item; the next capture goes back to 오늘.
    target = 'day';
    picked = null;
    renderTargets();
    return;
  }
  toast(`${TARGETS[target].label} · ${AREAS[area].label}에 담았어요`);
});

const SYNC_TEXT = {
  local: '이 기기에만 저장 중',
  expired: '드라이브 연결이 끊겼어요',
  syncing: '드라이브와 맞추는 중…',
  synced: '드라이브에 저장됨',
  error: '저장 실패 — 곧 다시 시도해요',
};
const ERROR_WHY = { full: '구글 드라이브 용량 가득 참', network: '인터넷 연결', limit: '드라이브 요청 제한', drive: '드라이브 오류', other: '알 수 없는 오류' };

// Timed tasks exist but the sign-in predates calendar sync (or it was declined).
const calendarNeeded = () => Drive.canSync() && !Calendar.ready() && Store.list().some(t => t.time && !t.done);

function renderSync() {
  const s = Store.status();
  const n = Store.pendingCount();
  const cal = calendarNeeded();
  const err = s === 'error' && Store.lastError();
  const label = err === 'full' ? '드라이브 용량이 꽉 찼어요 — 공간을 비우면 저장돼요'
    : err ? `저장 실패(${ERROR_WHY[err]}) — 곧 다시 시도해요` : SYNC_TEXT[s];
  $('#sync-text').textContent = label + (n && s !== 'synced' ? ` (대기 ${n}개)` : '')
    + (s === 'synced' && cal ? ' · 캘린더 연결 필요' : '')
    + (s === 'synced' && Calendar.status() === 'error' ? ' · 캘린더 저장 실패' : '');
  const btn = $('#sync-btn');
  btn.hidden = !(s === 'local' || s === 'expired' || s === 'error' || cal);
  btn.textContent = s === 'local' ? '구글 드라이브 연결' : s === 'synced' && cal ? '캘린더 연결' : '다시 연결';
  $('#sync').dataset.state = s;
}

// 📬 Mails the mail-check agent marked worth reading. Ticking one marks it read;
// ＋ turns it into a task for today (kept private: subjects can name clients).
// Grouped by day and folded like projects: only today's mails start open.
let showReadMail = false;
const mailDayOpen = new Map(); // date → open?, for days the user folded or unfolded
function renderMail() {
  const all = Mail.list();
  const unread = all.filter(m => !m.read);
  const shown = showReadMail ? all : unread;
  const ul = $('#mail-list');
  ul.innerHTML = '';
  const days = new Map();
  for (const m of shown) days.set(m.date, [...(days.get(m.date) || []), m]);
  for (const date of [...days.keys()].sort().reverse()) {
    const open = mailDayOpen.get(date) ?? date === todayStr();
    const head = document.createElement('li');
    head.className = 'mail-day';
    head.innerHTML = `<button type="button" aria-expanded="${open}"><span class="fold-mark">${open ? '▾' : '▸'}</span><span class="day"></span> <span class="muted">${days.get(date).length}건</span></button>`;
    head.querySelector('.day').textContent = whenLabel(date);
    head.querySelector('button').onclick = () => { mailDayOpen.set(date, !open); renderMail(); };
    ul.appendChild(head);
    if (open) days.get(date).forEach(m => ul.appendChild(mailItem(m)));
  }
  const last = Mail.lastChecked();
  const readCount = all.length - unread.length;
  const checked = last && last !== '아직 없음';
  $('#mail-label').textContent = unread.length ? `${unread.length}건` : '';
  $('#mail-last').textContent = checked ? `마지막 확인 ${last}` : '';
  $('#mail-last').hidden = !checked;
  const empty = $('#mail-list-empty');
  empty.hidden = shown.length > 0 && !readCount;
  empty.innerHTML = '';
  if (!shown.length) empty.append(!Drive.isLinked() && !all.length ? '드라이브를 연결하면 메일 체크 결과가 보여요.'
    : !checked && !all.length ? '메일 체크가 한 번 돌면 여기에 보여요.' : '읽어야 할 메일을 다 봤어요.');
  if (readCount) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'link';
    b.textContent = showReadMail ? ' 읽은 메일 숨기기' : ` 읽은 메일 ${readCount}건 보기`;
    b.onclick = () => { showReadMail = !showReadMail; renderMail(); };
    empty.append(b);
  }
}

function mailItem(m) {
  const li = document.createElement('li');
  li.className = m.read ? 'done' : '';
  li.innerHTML = `
    <button class="check" aria-label="읽음 표시"></button>
    <span class="title"><span class="mail-from"></span><span class="text"></span><span class="mail-why"></span></span>
    <button class="to-task" aria-label="할 일로 담기">＋할 일</button>`;
  li.querySelector('.mail-from').textContent = m.from;
  li.querySelector('.text').textContent = m.subject;
  li.querySelector('.mail-why').textContent = m.why;
  li.querySelector('.check').onclick = () => Mail.setRead(m.id, !m.read);
  li.querySelector('.to-task').onclick = () => {
    const hr = m.subject.includes('인사 관련');
    Store.add({
      id: Md.newId(), title: `메일 회신: ${m.from ? m.from + ' · ' : ''}${m.subject}`,
      area: 'work', share: hr ? 'secret' : 'private', date: todayStr(), done: false,
    });
    if (!m.read) Mail.setRead(m.id, true);
    toast('오늘 할 일에 담았어요');
  };
  return li;
}

// Ideas box at the bottom, newest first. #오프로드 ones went to Offload 백로그.
function renderIdeas() {
  const ul = $('#ideas-list');
  ul.innerHTML = '';
  const ideas = Ideas.list();
  for (const i of ideas) {
    const li = document.createElement('li');
    li.innerHTML = `
      <span class="title"></span>
      ${i.offload ? '<span class="tag-offload" title="Offload 백로그로 옮겼어요">Offload</span>' : ''}
      <span class="when"></span>
      <button class="del" aria-label="삭제">×</button>`;
    const title = li.querySelector('.title');
    title.textContent = i.text;
    title.onclick = () => editIdea(title, i);
    li.querySelector('.when').textContent = whenLabel(i.date);
    li.querySelector('.del').onclick = () => Ideas.remove(i.id);
    ul.appendChild(li);
  }
  $('#ideas-label').textContent = ideas.length ? `${ideas.length}개` : '';
  $('#ideas-list-empty').hidden = ideas.length > 0;
}

// Tap an idea to fix it in place. Enter or leaving saves, Esc cancels.
let editingIdea = false;
function editIdea(el, i) {
  if (el.isContentEditable) return;
  editingIdea = true;
  el.contentEditable = 'plaintext-only';
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.focus();
  getSelection().selectAllChildren(el);
  getSelection().collapseToEnd();
  let cancel = false;
  el.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); el.blur(); }
    if (e.key === 'Escape') { cancel = true; el.blur(); }
  };
  el.onblur = () => {
    editingIdea = false;
    el.contentEditable = 'false';
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    if (!cancel && text && text !== i.text) { Ideas.edit(i.id, text); toast('고쳤어요'); }
    else renderIdeas();
  };
}

function render() {
  renderMail();
  renderAgent();
  renderToday();
  renderWeek();
  if (tab === 'review') renderReview();
  if (!editingIdea) renderIdeas();
  renderSync();
  if (detailId && !detailTask()) closeDetail();
  if (detailId) { renderDetailLinks(); renderDetailTime(); renderDetailSubs(); renderDetailAgent(); renderNoteState(); }
  if (dayKey) renderDay();
}

// Tasks first (the note link lives in 할 일.md), then any notes typed offline,
// then the next two weeks' journal files.
const journalDays = () => Array.from({ length: Journal.AHEAD }, (_, i) => ymd(shiftDays(i)));
const syncAll = () => Store.sync()
  .then(() => Promise.all([Notes.flush(), Journal.flush(), Ideas.sync(), Mail.sync(), Agent.sync()]))
  .then(() => Drive.canSync() && Journal.ensureAhead(journalDays()))
  .catch(() => {});

$('#sync-btn').addEventListener('click', async () => {
  try {
    await Drive.signIn();
    if (!Drive.isLinked()) await Drive.connect();
    await syncAll();
    if (Store.status() === 'synced') toast('드라이브와 연결됐어요');
  } catch (e) {
    toast(e.message === 'cancel' ? '폴더 선택을 취소했어요' : '연결하지 못했어요');
    render();
  }
});

// Back online: save right away instead of waiting for the next retry.
window.addEventListener('online', () => syncAll());

function focusInput() { setTimeout(() => $('#input').focus(), 50); }
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { render(); syncAll(); if (!detailId && !dayKey) focusInput(); }
});

// The agents rewrite 메일.md, 에이전트.md and 할 일.md while the app may sit open on a
// PC: read them again every 5 minutes, and when the window is clicked back into. In
// the background only with notifications on, since nothing would show otherwise.
let mailReadAt = Date.now();
const refreshMail = () => {
  if ((document.hidden && !alertsOn()) || Date.now() - mailReadAt < 60_000) return;
  mailReadAt = Date.now();
  Store.sync();
  Mail.sync();
  Agent.sync();
};
window.addEventListener('focus', refreshMail);
setInterval(refreshMail, 5 * 60_000);

// Calendar follows 할 일.md once it's saved to Drive, a moment after changes settle.
let calTimer = null;
Store.onChange(() => {
  if (Store.status() !== 'synced') return;
  clearTimeout(calTimer);
  calTimer = setTimeout(() => Calendar.sync(Store.list()).then(render), 800);
});

Store.onChange(render);
Ideas.onChange(() => { if (!editingIdea) renderIdeas(); });
Mail.onChange(renderMail);
Agent.onChange(() => { renderAgent(); if (detailId) renderDetailAgent(); });
Store.onChange(alertAgent);
renderTargets();
render();
focusInput();
Drive.init().then(syncAll).catch(() => render());

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
