// Mail box: 메일.md next to 할 일.md. The mail-check agent reads the 네이버웍스
// inbox three times a day and rewrites this file with the mails worth reading:
//   마지막 확인: 2026-11-30 13:04 (점심 직후) · 안 읽어도 되는 메일 4건
//   - [ ] 김대표 · 견적서 회신 요청 — 금요일까지 회신이 필요해요 📅 2026-11-30 ^m1a2b3c
// The app only creates the file (drive.file can't see files it didn't make) and
// ticks mails off as read. Like Ideas, ticks are replayed on top of the latest
// file, so the agent's rewrite and the user's ticks never undo each other.
const Mail = (() => {
  const NAME = '메일';
  const NEW_FILE = '# 메일\n\n메일 체크 에이전트가 하루 3번(09·13·18시) 네이버웍스 받은메일함을 확인해 읽어야 할 메일을 적는 파일이에요. Offload 앱이 만든 파일이라 이름을 바꾸거나 지우지 마세요. 일주일이 지난 메일은 에이전트가 지워요.\n\n마지막 확인: 아직 없음\n\n';
  const KEY = { cache: 'offload.mail.cache.v1', pending: 'offload.mail.pending.v1', file: 'offload.mail.file' };
  const MAIL = /^- \[([ xX])\] (.*?)\s+📅\s*(\d{4}-\d{2}-\d{2})\s+\^(m[\w-]+)\s*$/;
  const LAST = /^마지막 확인:\s*(.*)$/;

  const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  let state = load(KEY.cache) || { items: [], last: '' };
  let pending = load(KEY.pending) || [];
  let listeners = [];
  const emit = () => listeners.forEach(fn => fn());
  const persist = () => { save(KEY.cache, state); save(KEY.pending, pending); };

  // "보낸 사람 · 제목 — 왜 읽어야 하는지". Each part may be missing.
  function split(body) {
    let from = '', subject = body, why = '';
    const dot = subject.indexOf(' · ');
    if (dot > 0) { from = subject.slice(0, dot).trim(); subject = subject.slice(dot + 3); }
    const dash = subject.indexOf(' — ');
    if (dash > 0) { why = subject.slice(dash + 3).trim(); subject = subject.slice(0, dash); }
    return { from, subject: subject.trim(), why };
  }

  function parse(text) {
    return text.replace(/\r\n/g, '\n').split('\n').map(raw => {
      const m = raw.match(MAIL);
      if (m) return { raw, id: m[4], read: m[1] !== ' ', date: m[3], ...split(m[2]) };
      const l = raw.match(LAST);
      return l ? { raw, last: l[1].trim() } : { raw };
    });
  }

  // Only ever flips a mail's checkbox; everything else stays as the agent wrote it.
  function apply(lines, op) {
    if (op.type !== 'read') return lines;
    return lines.map(l => (l.id === op.id
      ? { ...l, read: op.read, raw: l.raw.replace(/^- \[[ xX]\]/, `- [${op.read ? 'x' : ' '}]`) }
      : l));
  }
  const toState = lines => ({
    items: lines.filter(l => l.id).map(({ raw, ...i }) => i),
    last: (lines.find(l => 'last' in l) || {}).last || '',
  });
  const asLines = () => state.items.map(i => ({ ...i, raw: '' }));

  function commit(op) {
    state = { ...state, items: toState(apply(asLines(), op)).items };
    pending.push(op);
    persist();
    emit();
    sync();
  }

  async function fileId() {
    const cached = load(KEY.file);
    if (cached) return cached;
    const id = (await Drive.findNote(NAME, '')) || await Drive.createNote(NAME, NEW_FILE, '');
    save(KEY.file, id);
    return id;
  }

  let running = null, again = false;
  function sync() {
    if (!Drive.canSync()) return Promise.resolve();
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        do {
          again = false;
          const id = await fileId();
          let text;
          try { text = await Drive.readNote(id); }
          catch (e) { if (e.message === 'missing') save(KEY.file, null); throw e; }
          const ops = pending.slice();
          const merged = ops.reduce(apply, parse(text));
          const out = merged.map(l => l.raw).join('\n');
          if (out !== text.replace(/\r\n/g, '\n')) await Drive.writeNote(id, out);
          pending = pending.slice(ops.length);
          state = toState(pending.reduce(apply, merged));
          persist();
        } while (again);
      } catch {} finally {
        running = null;
        emit();
      }
    })();
    return running;
  }

  return {
    // Newest first, as the agent writes them top to bottom by time.
    list: () => state.items.slice().sort((a, b) => b.date.localeCompare(a.date)),
    lastChecked: () => state.last,
    setRead: (id, read) => commit({ type: 'read', id, read }),
    sync,
    onChange: fn => listeners.push(fn),
  };
})();
