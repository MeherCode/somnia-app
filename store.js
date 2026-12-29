// Reads projects from the private repository's issues and saves changes as comments.
// Changes wait in a queue on this device, so they survive a lost connection or a closed app.
const API = 'https://api.github.com';
export const STATUSES = ['idea', 'testing', 'active', 'paused', 'stopped'];
export const UNDO_MS = 6000;
const KEEP_MS = 7 * 864e5;

const load = (k, d) => { try { return JSON.parse(localStorage.getItem('somnia.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => v === null ? localStorage.removeItem('somnia.' + k) : localStorage.setItem('somnia.' + k, JSON.stringify(v));
export const oneLine = s => String(s).replace(/\s+/g, ' ').trim();

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const settings = () => load('settings', null);
const queue = () => load('queue', []);
const setQueue = q => save('queue', q);
const editOp = (id, change) => setQueue(queue().map(o => o.id === id ? { ...o, ...change } : o));

async function call(path, { method = 'GET', data, auth = settings(), keepalive = false } = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      method, keepalive, cache: 'no-store', credentials: 'omit',
      headers: { Authorization: 'Bearer ' + auth.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(data && { 'Content-Type': 'application/json' }) },
      body: data && JSON.stringify(data),
    });
  } catch { throw new ApiError(0, 'offline'); }
  const body = await r.json().catch(() => null);
  if (!r.ok) {
    const limited = r.status === 429 || r.status === 403 && (r.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(body?.message || ''));
    throw new ApiError(limited ? 429 : r.status, body?.message || '');
  }
  return body;
}

async function pages(path, auth) {
  const all = [];
  for (let page = 1; ; page++) {
    const batch = await call(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, { auth });
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

// ---- reading ----
const BLOCK = /<!-- somnia:start cursor=(\d+) -->[\s\S]*?<!-- somnia:end -->\n*/;
export function sections(body) {
  const out = {};
  for (const part of (body || '').replace(/\r\n/g, '\n').replace(BLOCK, '').split(/^###\s+/m).slice(1)) {
    const [name, ...rest] = part.split('\n');
    const text = rest.join('\n').trim();
    if (text && text !== '_No response_') out[name.trim()] = text;
  }
  return out;
}
const names = i => i.labels.map(l => typeof l === 'string' ? l : l.name);

export function toProject(i) {
  const s = sections(i.body), match = (i.body || '').match(/<!-- somnia:data (.*?) -->/);
  let d = {};
  try { d = match ? JSON.parse(match[1]) : {}; } catch { /* shown from its sections instead */ }
  const label = names(i).find(n => n.startsWith('status: '))?.slice(8);
  return {
    id: String(i.number), name: i.title, url: i.html_url, sections: s, cursor: 0, asks: [], decisions: [], ideas: [], log: [], hours: 0, spent: 0, earned: 0, warnings: 0,
    ...d, status: i.state === 'closed' ? 'stopped' : STATUSES.includes(label) ? label : 'idea', next: s['Next step'] || '',
  };
}

const slim = i => ({ number: i.number, title: i.title, body: i.body, state: i.state, html_url: i.html_url, labels: names(i) });

function settled(op, issues) {
  if (op.state !== 'sent') return false;
  if (Date.now() - op.at > KEEP_MS) return true;
  const i = issues.find(x => x.number === op.number);
  if (!i) return false;
  if (op.type === 'create') return true;
  if (op.effect.k === 'promote') return names(i).includes('project');
  return toProject(i).cursor >= op.commentId;
}

function apply(p, { effect: e, at }) {
  const when = new Date(at).toISOString();
  if (e.k === 'status') p.status = e.t;
  else if (e.k === 'next') p.next = e.t;
  else if (e.k === 'idea') p.ideas.unshift({ t: e.t, at: when });
  else if (e.k === 'decide') { p.asks = p.asks.filter(a => a.n !== e.q); p.decisions.unshift({ t: e.t, at: when }); }
  else { p[e.k] += e.n; p.log.unshift({ k: e.k, n: e.n, t: e.t, at: when }); }
}

// What the screen shows: the last copy from GitHub plus changes still on their way.
export function view() {
  const { issues = [], at = 0 } = load('cache', {}), ops = queue().filter(o => !settled(o, issues));
  const projects = [], inbox = [];
  for (const i of issues) {
    const n = names(i);
    if (n.includes('project') || ops.some(o => o.effect?.k === 'promote' && o.number === i.number)) projects.push(toProject(i));
    else if (n.includes('idea-inbox') && i.state === 'open') inbox.push({ id: String(i.number), name: i.title });
  }
  for (const o of ops) {
    if (o.type === 'create' && !(o.number && issues.some(i => i.number === o.number))) {
      const id = o.number ? String(o.number) : o.id;
      if (o.issue.labels.includes('project')) projects.push({ ...toProject({ ...o.issue, number: id, state: 'open', html_url: '' }), id });
      else inbox.push({ id, name: o.issue.title });
    } else if (o.type === 'comment' && o.effect.k !== 'promote') {
      const p = projects.find(x => x.id === String(o.number ?? o.target));
      if (p) apply(p, o);
    }
  }
  return { projects, inbox, at, waiting: ops.filter(o => o.state !== 'sent').length, failed: ops.find(o => o.state === 'failed') };
}

export async function refresh() {
  const { repo } = settings();
  const issues = (await pages(`/repos/${repo}/issues?state=all&sort=created&direction=asc`))
    .filter(i => !i.pull_request && names(i).some(n => n === 'project' || n === 'idea-inbox')).map(slim);
  if (!settings()) return;
  save('cache', { issues, at: Date.now() });
  setQueue(queue().filter(o => !settled(o, issues)));
}

// ---- saving ----
// A new project's temporary id keeps working after GitHub gives it a number.
export const resolve = id => String(load('numbers', {})[id] ?? id);
const uid = () => crypto.randomUUID();
const push = op => { setQueue([...queue(), { id: uid(), at: Date.now(), sendAt: Date.now() + UNDO_MS, state: 'waiting', ...op }]); return queue().at(-1).id; };

export function command(project, effect) {
  const { k, t = '', n, q } = effect;
  const text = k === 'promote' ? '/promote' : k === 'decide' ? (q ? `/decide Q${q} ${t}` : `/decided ${t}`) : n !== undefined ? `/${k} ${n} ${t}` : `/${k} ${t}`;
  // A project made moments ago has no number until GitHub answers.
  project = resolve(project);
  const ids = /^\d+$/.test(project) ? { number: +project } : { target: project };
  return push({ type: 'comment', ...ids, text: oneLine(text), effect: { ...effect, t } });
}
export function create(title, fields, labels) {
  const body = Object.entries(fields).filter(([, v]) => v).map(([k, v]) => `### ${k}\n\n${oneLine(v)}`).join('\n\n');
  return push({ type: 'create', issue: { title, body, labels } });
}
// Undo works only until the change is sent.
export function undo(id) {
  const op = queue().find(o => o.id === id);
  if (!op || op.state !== 'waiting' || op.tried) return false;
  setQueue(queue().filter(o => o.id !== id && o.target !== id));
  return true;
}
export const retry = id => editOp(id, { state: 'waiting' });
export const discard = id => setQueue(queue().filter(o => o.id !== id && o.target !== id));
export const nextSend = () => Math.min(...queue().filter(o => o.state === 'waiting').map(o => o.sendAt));
export const unsettled = () => queue().some(o => o.state === 'sent');

async function sent(op, repo) {
  const mark = `<!-- app:${op.id} -->`, since = new Date(op.at - 864e5).toISOString();
  const found = (await pages(op.type === 'create' ? `/repos/${repo}/issues?state=all&since=${since}` : `/repos/${repo}/issues/${op.number}/comments?since=${since}`))
    .find(x => x.body?.includes(mark));
  return found;
}

async function sendAll(now) {
  const { repo } = settings();
  for (const { id } of queue()) {
    let op = queue().find(o => o.id === id);
    if (!op || op.state !== 'waiting' || !now && op.sendAt > Date.now()) continue;
    if (op.type === 'comment' && !op.number) continue; // its project is not on GitHub yet
    const again = op.tried, mark = `<!-- app:${op.id} -->\n`;
    editOp(id, { tried: true });
    try {
      // An earlier try may have reached GitHub without its answer reaching us.
      const done = again && await sent(op, repo) || (op.type === 'create'
        ? await call(`/repos/${repo}/issues`, { method: 'POST', data: { ...op.issue, body: mark + op.issue.body }, keepalive: now })
        : await call(`/repos/${repo}/issues/${op.number}/comments`, { method: 'POST', data: { body: mark + op.text }, keepalive: now }));
      if (op.type === 'create') save('numbers', { ...load('numbers', {}), [id]: done.number });
      if (op.type === 'create') setQueue(queue().map(o => o.id === id ? { ...o, state: 'sent', number: done.number } : o.target === id ? { ...o, number: done.number } : o));
      else editOp(id, { state: 'sent', commentId: done.id });
    } catch (e) {
      if (e.status >= 400 && e.status < 500 && ![401, 403, 404, 408, 429].includes(e.status)) { editOp(id, { state: 'failed', tried: false }); continue; }
      throw e; // no connection or a key problem: keep the change and try later
    }
  }
}
// One sender at a time, even with two windows open.
export const flush = (now = false) => settings() && queue().some(o => o.state === 'waiting')
  ? navigator.locks.request('somnia-send', () => sendAll(now)) : Promise.resolve();

// ---- signing in ----
export async function signIn(repo, token) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Enter the repository as owner/name.');
  if (!token.startsWith('github_pat_')) throw new Error('That isn’t a fine-grained key. It should start with github_pat_.');
  const auth = { repo, token };
  let info;
  try { info = await call(`/repos/${repo}`, { auth }); await call(`/repos/${repo}/issues?per_page=1`, { auth }); }
  catch (e) {
    throw new Error(e.status === 0 ? 'Couldn’t reach GitHub. Check your connection.' : e.status === 401 ? 'GitHub didn’t accept that key. Copy it again.' :
      e.status === 429 ? 'GitHub is asking us to slow down. Try again in a few minutes.' : 'This key can’t open that repository. Check the name, that the key includes it, and that Issues is set to Read and write.');
  }
  if (!info.private) throw new Error('That repository is public, so anyone could read your projects. Use a private one.');
  save('settings', auth);
  await refresh();
}
export function newKey(token) { const s = settings(); return signIn(s.repo, token); }
export function signOut() { for (const k of ['settings', 'cache', 'queue', 'numbers']) save(k, null); }
