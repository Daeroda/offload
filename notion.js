// 📤 Send today's shared work to the team Notion page, on demand.
// Same picking rules as the 08:45 agent: open #회사 #공유 tasks (no #기밀) dated today or
// earlier, or in this week's basket. Sub-tasks go as "프로젝트 › 세부 할 일"; projects
// themselves never go. The app never talks to Notion directly: a small Worker holds the key.
const Notion = (() => {
  // HR words: the title is hidden as "인사 관련 업무 1건". Errs on the side of hiding.
  const HR = /근로계약|연봉|급여|퇴사|퇴직|해고|채용|면접|징계|인사\s*평가|평가\s*면담|분쟁|소송|노무|협상/;
  const MASK = '인사 관련 업무 1건';
  const DAY = /^\d{4}-\d{2}-\d{2}$/;

  const ready = () => !!CONFIG.NOTION_URL;

  // tasks: Store.list(); today 'YYYY-MM-DD'; week 'YYYY-Www'.
  function pick(tasks, today, week) {
    const byId = new Map(tasks.map(t => [t.id, t]));
    const hasKids = new Set(tasks.filter(t => t.parent).map(t => t.parent));
    const due = t => !t.done && t.area === 'work' && t.share === 'shared'
      && (t.date === week || (DAY.test(t.date) && t.date <= today));
    const out = [];
    for (const t of tasks) {
      if (hasKids.has(t.id) || !due(t)) continue;
      const p = t.parent && byId.get(t.parent);
      if (t.parent && (!p || p.share === 'secret')) continue;
      const title = p ? `${p.title} › ${t.title}` : t.title;
      out.push(HR.test(title) ? MASK : title.replace(/https?:\/\/\S+/g, '').trim());
    }
    return out;
  }

  const WHY = {
    auth: '구글 로그인을 다시 해 주세요',
    'no-page': '오늘 노션 페이지가 아직 없어요',
    'no-section': '노션 페이지에서 내 칸을 못 찾았어요',
    'no-checklist': '노션 내 칸에 체크리스트가 없어요',
  };

  // → { added, skipped } or throws Error(message in Korean).
  async function send(date, items) {
    const token = Drive.token();
    if (!token) throw new Error(WHY.auth);
    let res;
    try {
      res = await fetch(CONFIG.NOTION_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, items }),
      });
    } catch {
      throw new Error('연결이 안 돼요. 잠시 뒤 다시 해 주세요');
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(WHY[body.error] || '노션에 올리지 못했어요');
    return body;
  }

  return { ready, pick, send, MASK };
})();
