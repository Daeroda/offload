// What the agent says about tasks it can take on: 에이전트.md next to 할 일.md.
// Where a task stands lives on the task itself in 할 일.md, as a tag:
//   #에이전트/제안  the agent could do this; waiting for the user's go-ahead
//   #에이전트/승인  the user said go (only the user sets this)
//   #에이전트/진행  the agent is on it
//   #에이전트/질문  stuck until the user answers
//   #에이전트/확인  result ready; only the user checks the task off
//   #직접          looked at: one for the user
// This file holds the words that go with it, newest line per task and kind wins:
//   마지막 검토: 1/4 09:31
//   - 계획: 반출 대장 엑셀 초안을 만들어요 📅 2027-01-04 09:31 ^t4k2x9a
//   - 결과: 초안을 만들었어요. 회사 드라이브 ISMS 폴더 🔗 https://… 📅 2027-01-04 13:40 ^t4k2x9a
// The app creates the file (drive.file can't see files it didn't make) and only
// reads it after that; the agent is the only writer, so there is nothing to merge.
const Agent = (() => {
  const NAME = '에이전트';
  const NEW_FILE = '# 에이전트\n\n에이전트가 맡을 수 있는 일의 계획, 결과, 질문을 적는 파일이에요. Offload 앱이 만든 파일이라 이름을 바꾸거나 지우지 마세요.\n\n마지막 검토: 아직 없음\n\n';
  const KEY = { cache: 'offload.agent.cache.v1', file: 'offload.agent.file' };
  const LINE = /^- (계획|결과|질문): (.*?)(?:\s+📅\s*(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?))?\s+\^([\w-]+)\s*$/;
  const LAST = /^마지막 검토:\s*(.*)$/;
  const KIND = { 계획: 'plan', 결과: 'result', 질문: 'question' };

  const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  let state = load(KEY.cache) || { items: {}, last: '' };
  let listeners = [];
  const emit = () => listeners.forEach(fn => fn());

  function parse(text) {
    const items = {};
    let last = '';
    for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
      const l = raw.match(LAST);
      if (l) { last = l[1].trim(); continue; }
      const m = raw.match(LINE);
      if (!m) continue;
      const links = [];
      const words = m[2].replace(/\s*🔗\s*(\S+)/g, (_, u) => { links.push(u); return ''; }).trim();
      const of = items[m[4]] || (items[m[4]] = {});
      const kind = KIND[m[1]];
      if (!of[kind] || (m[3] || '') >= of[kind].at) of[kind] = { text: words, links, at: m[3] || '' };
    }
    return { items, last };
  }

  async function fileId() {
    const cached = load(KEY.file);
    if (cached) return cached;
    const id = (await Drive.findNote(NAME, '')) || await Drive.createNote(NAME, NEW_FILE, '');
    save(KEY.file, id);
    return id;
  }

  let running = null;
  function sync() {
    if (!Drive.canSync()) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      try {
        const id = await fileId();
        let text;
        try { text = await Drive.readNote(id); }
        catch (e) { if (e.message === 'missing') save(KEY.file, null); throw e; }
        state = parse(text);
        save(KEY.cache, state);
      } catch {} finally {
        running = null;
        emit();
      }
    })();
    return running;
  }

  return {
    about: id => state.items[id] || {},
    lastReviewed: () => (state.last === '아직 없음' ? '' : state.last),
    sync,
    parse,
    onChange: fn => listeners.push(fn),
  };
})();
