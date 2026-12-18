// Offload → team Notion daily page (준노 section only).
// Runs as a Cloudflare Worker. Secrets live in Cloudflare, never in this public repo:
//   NOTION_TOKEN   internal integration token, shared with the daily TO-DO database only
//   ALLOWED_EMAIL  the one Google account allowed to call this
//   NOTION_DATABASE, SECTION  the daily TO-DO database id and the section header (준노)
// Plain var (wrangler.toml): CLIENT_ORIGINS.
//
// The app sends { date: 'YYYY-MM-DD', items: ['title', …] } with its Google access token.
// Items are already picked and masked by the app (#회사 #공유, no #기밀, HR titles hidden).

const NOTION = 'https://api.notion.com/v1';
const VERSION = '2022-06-28';
const MAX_ITEMS = 30;
const MAX_LEN = 200;

export default {
  async fetch(req, env) {
    const origins = env.CLIENT_ORIGINS.split(',');
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': origins.includes(origin) ? origin : origins[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    const reply = (status, body) => new Response(JSON.stringify(body), {
      status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
    });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return reply(405, { error: 'method' });
    if (!origins.includes(origin)) return reply(403, { error: 'origin' });

    try {
      if (!await isOwner(req, env)) return reply(401, { error: 'auth' });

      const body = await req.json().catch(() => null);
      const date = body && body.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return reply(400, { error: 'date' });
      if (!Array.isArray(body.items) || body.items.length > MAX_ITEMS) return reply(400, { error: 'items' });
      const items = body.items
        .filter(s => typeof s === 'string')
        .map(clean)
        .filter(Boolean);
      if (!items.length) return reply(200, { added: 0, skipped: 0 });

      const notion = (path, init = {}) => fetch(NOTION + path, {
        ...init,
        headers: {
          Authorization: `Bearer ${env.NOTION_TOKEN}`,
          'Notion-Version': VERSION,
          'Content-Type': 'application/json',
        },
      }).then(async r => {
        if (!r.ok) throw new Error(`notion ${r.status}`);
        return r.json();
      });

      // Today's page, by its 날짜 property (the title can be empty right after auto-create).
      const found = await notion(`/databases/${env.NOTION_DATABASE}/query`, {
        method: 'POST',
        body: JSON.stringify({ filter: { property: '날짜', date: { equals: date } }, page_size: 2 }),
      });
      const page = found.results[0];
      if (!page) return reply(404, { error: 'no-page' });

      // Top-level blocks of the page.
      const blocks = [];
      let cursor;
      do {
        const res = await notion(`/blocks/${page.id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`);
        blocks.push(...res.results);
        cursor = res.has_more ? res.next_cursor : null;
      } while (cursor);

      // The section is the header paragraph "준노" and the to-dos right under it.
      const head = blocks.findIndex(b => b.type === 'paragraph' && text(b.paragraph).trim() === env.SECTION);
      if (head < 0) return reply(409, { error: 'no-section' });
      const todos = [];
      for (let i = head + 1; i < blocks.length && blocks[i].type === 'to_do'; i++) todos.push(blocks[i]);
      if (!todos.length) return reply(409, { error: 'no-checklist' });

      // Skip what is already there. Counted, so "인사 관련 업무 1건" can appear more than once
      // and pressing the button twice adds nothing.
      const have = new Map();
      for (const b of todos) {
        const k = key(text(b.to_do));
        if (k) have.set(k, (have.get(k) || 0) + 1);
      }
      const add = [];
      for (const it of items) {
        const k = key(it);
        if (have.get(k) > 0) have.set(k, have.get(k) - 1);
        else add.push(it);
      }
      if (!add.length) return reply(200, { added: 0, skipped: items.length });

      const todo = s => ({ object: 'block', type: 'to_do', to_do: { rich_text: [{ type: 'text', text: { content: s } }], checked: false } });
      let after = todos[todos.length - 1].id;
      let rest = add;
      // A fresh page has one empty checkbox: fill it instead of leaving it above.
      if (todos.length === 1 && !text(todos[0].to_do).trim()) {
        await notion(`/blocks/${todos[0].id}`, { method: 'PATCH', body: JSON.stringify({ to_do: todo(add[0]).to_do }) });
        rest = add.slice(1);
      }
      if (rest.length) {
        await notion(`/blocks/${page.id}/children`, {
          method: 'PATCH',
          body: JSON.stringify({ children: rest.map(todo), after }),
        });
      }
      return reply(200, { added: add.length, skipped: items.length - add.length });
    } catch (e) {
      // No titles in logs: only the error kind.
      console.log('offload-notion error', String(e.message || e).slice(0, 40));
      return reply(502, { error: 'upstream' });
    }
  },
};

// The caller must hold a live Google token of the owner. drive.file is enough to read who they are.
async function isOwner(req, env) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') || '');
  if (!m) return false;
  const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
    headers: { Authorization: `Bearer ${m[1]}` },
  });
  if (!r.ok) return false;
  const me = await r.json();
  return !!me.user && me.user.emailAddress.toLowerCase() === env.ALLOWED_EMAIL.toLowerCase();
}

const text = block => (block.rich_text || []).map(t => t.plain_text).join('');
const key = s => s.replace(/\s+/g, '').toLowerCase();
// Titles only: no links, no tags, short.
const clean = s => s
  .replace(/https?:\/\/\S+/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, MAX_LEN);
