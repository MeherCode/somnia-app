import * as store from './store.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const FULL = { idea: .12, testing: .5, active: 1, paused: .3, stopped: 0 };
const COLORS = ['#f7efd9', '#ff8f75', '#7cc6c9', '#d9b8a0', '#b9d98f', '#9fb4ea'];
const cap = s => s[0].toUpperCase() + s.slice(1);
const day = at => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const cash = n => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
const hrs = n => +n.toFixed(2) + ' h';
const monday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d; };
const weekHours = p => p.log.filter(e => e.k === 'hours' && new Date(e.at) >= monday()).reduce((a, e) => a + e.n, 0);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const iphone = /iPhone|iPad/.test(navigator.userAgent);

let problem = '', installer = null, undoId = null, toastTimer, sendTimer, pollTimer, done;

// ---- drawing ----
function moon(status) {
  const f = FULL[status], k = Math.abs(1 - 2 * f) * 48, id = 'lit-' + status;
  const lit = f && `<clipPath id="${id}"><path d="M0,-48A48,48 0 0 1 0,48A${k},48 0 0 ${f > .5 ? 1 : 0} 0,-48"/></clipPath><g clip-path="url(#${id})" ${status === 'paused' ? 'opacity=".6"' : ''}><rect x="-50" y="-50" width="100" height="100" fill="#f7efd9"/><g fill="#e2d5b4"><circle cx="20" cy="-20" r="11"/><circle cx="32" cy="12" r="7"/><circle cx="8" cy="24" r="9"/><circle cx="-22" cy="-6" r="13"/><circle cx="-12" cy="-32" r="6"/><circle cx="-24" cy="26" r="6"/></g></g>`;
  return `<svg viewBox="-54 -54 108 108" aria-hidden="true"><circle r="48" fill="#1b4350" stroke="#4d8590" stroke-width="1.5"/>${lit || ''}</svg>`;
}
const stars = `<svg class="stars" viewBox="0 0 1000 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true" fill="#f7efd9">${[[40, 60], [130, 190], [210, 40], [300, 130], [355, 30], [430, 90], [520, 28], [590, 170], [660, 60], [745, 24], [800, 140], [880, 70], [950, 170], [90, 120], [480, 200], [700, 215], [260, 220], [920, 24]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1.3 : 2.2}" opacity="${i % 2 ? .55 : .9}"/>`).join('')}</svg>
<svg class="hills" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true"><path fill="#1f5a67" d="M0,70C150,10 270,30 400,62S680,96 820,48S1080,14 1200,56V120H0Z"/><path fill="#164552" d="M0,92C200,40 330,72 520,90S860,60 980,72S1130,96 1200,74V120H0Z"/><path fill="#0b2028" d="M0,108C220,84 420,116 640,104S1020,88 1200,106V120H0Z"/></svg>`;

const askCard = (p, a, from) => `<div class="ask">${from ? `<p class="from">${esc(p.name)}</p>` : ''}<h3>${esc(a.q)}</h3><div class="opts">${a.o.map((o, j) => `<button class="btn" data-a="answer" data-p="${esc(p.id)}" data-n="${+a.n}" data-j="${j}">${esc(o)}</button>`).join('')}<button class="btn other" data-a="other" data-p="${esc(p.id)}" data-n="${+a.n}">${a.o.length ? 'Something else' : 'Answer'}</button></div></div>`;
const list = a => `<ul class="rows">${a.map(e => `<li class="plain">${inline(e.t)}<small>${day(e.at)}</small></li>`).join('')}</ul>`;
const inline = s => esc(s).replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>').replace(/^_(.+)_$/, '<em>$1</em>');
function markdown(text) {
  return text.split(/\n{2,}/).map(block => {
    const lines = block.split('\n').filter(Boolean);
    return lines.every(l => /^[-*] /.test(l)) ? `<ul>${lines.map(l => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>` : `<p>${lines.map(inline).join('<br>')}</p>`;
  }).join('');
}
function banner(v) {
  if (v.failed) return `<div class="banner" role="alert"><span>GitHub wouldn’t save one change: ${esc(v.failed.text || v.failed.issue.title)}</span><button class="btn" data-a="retry" data-id="${esc(v.failed.id)}">Try again</button><button class="btn" data-a="discard" data-id="${esc(v.failed.id)}">Discard it</button></div>`;
  if (problem === 'key') return `<div class="banner" role="alert"><span>GitHub didn’t accept your key. It may have expired${v.waiting ? ', and your latest changes are kept here until it works' : ''}.</span><button class="btn" data-a="key">Use a new key</button></div>`;
  if (problem === 'access') return `<div class="banner" role="alert"><span>Your key can’t do that. It needs Issues set to Read and write.${v.waiting ? ' Your changes are kept here.' : ''}</span><button class="btn" data-a="key">Use a new key</button></div>`;
  if (problem === 'offline') return `<div class="banner" role="status"><span>Can’t reach GitHub, so this is your last saved copy.${v.waiting ? ' New changes will be sent when you’re back online.' : ''}</span><button class="btn" data-a="sync">Try again</button></div>`;
  return '';
}

// Stays in view on a project page: the way back, and one tap to any other project.
const order = v => [...v.projects].sort((a, b) => (a.status === 'stopped') - (b.status === 'stopped'));
const switcher = (p, v) => `<nav class="switch" aria-label="Projects"><div class="wrap"><button class="btn go back" data-a="home"><svg viewBox="0 0 10 16" aria-hidden="true"><path d="M8 2 2 8l6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>All projects</button><div class="chips">${order(v).map(x => `<button data-a="open" data-p="${esc(x.id)}" ${x.id === p.id ? 'aria-current="page"' : ''}>${moon(x.status)}<span>${esc(x.name)}</span></button>`).join('')}</div></div></nav>`;
const freshness = '<p class="fresh soft small"><span class="at"></span><button class="linky" data-a="sync">Refresh now</button></p>';

function home(v) {
  const items = order(v);
  const live = items.filter(p => p.status !== 'stopped'), sum = k => items.reduce((a, p) => a + p[k], 0);
  const week = items.map(weekHours), total = week.reduce((a, b) => a + b, 0), n = items.length;
  const feed = items.flatMap(p => [...p.updates, ...p.decisions.map(d => ({ ...d, t: 'Decided: ' + d.t }))].map(e => ({ ...e, p })))
    .sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 6);
  const asks = live.flatMap(p => p.asks.map(a => askCard(p, a, true))).join('');
  return `<header class="sky">${stars}<div class="wrap"><div class="bar"><h1>SOMNIA</h1><button class="btn" data-a="new">Add project</button><button class="btn go" data-a="idea">Save an idea</button></div>
<nav class="moons" aria-label="Projects">${items.map((p, i) => `<button data-a="open" data-p="${esc(p.id)}" style="--y:${Math.round((n > 1 ? (2 * i / (n - 1) - 1) ** 2 : 0) * 26)}px">${moon(p.status)}<span><b>${esc(p.name)}</b><small>${cap(p.status)}</small>${p.asks.length && p.status !== 'stopped' ? '<small class="flag">Needs you</small>' : ''}</span></button>`).join('') || '<p>Add your first project to put a moon in the sky.</p>'}</nav></div></header>
<main class="wrap">${freshness}${banner(v)}<div class="cols"><div class="stack"><section><h2>Waiting on you</h2>${asks || '<p class="soft">Nothing needs a decision right now.</p>'}</section>
<section><h2>Next steps</h2><ul class="rows">${live.map(p => `<li><button class="row" data-a="open" data-p="${esc(p.id)}">${moon(p.status)}<span><strong>${esc(p.next || 'Set a next step')}</strong><span class="soft small">${esc(p.name)}</span></span></button></li>`).join('')}</ul></section>
${feed.length ? `<section><h2>Latest work</h2><ul class="rows">${feed.map(e => `<li class="plain"><button class="from-p" data-a="open" data-p="${esc(e.p.id)}">${esc(e.p.name)}</button><div>${inline(e.t)}</div><small>${day(e.at)}</small></li>`).join('')}</ul></section>` : ''}</div>
<div class="stack"><section><h2>This week</h2><p><span class="big">${hrs(total)}</span> <span class="soft">since Monday</span></p>${total > 0 ? `<div class="track">${items.map((p, i) => week[i] > 0 ? `<i style="width:${week[i] / Math.max(15, total) * 100}%;background:${COLORS[i % 6]}"></i>` : '').join('')}</div><ul class="key">${items.map((p, i) => week[i] ? `<li><i style="background:${COLORS[i % 6]}"></i>${esc(p.name)}<b>${hrs(week[i])}</b></li>` : '').join('')}</ul>` : ''}</section>
<section><h2>Money so far</h2><div class="nums"><p>${cash(sum('earned'))}<small>Earned</small></p><p>${cash(sum('spent'))}<small>Spent</small></p><p>${cash(sum('earned') - sum('spent'))}<small>Net</small></p></div></section>
<section><h2>Saved ideas</h2><ul class="rows">${v.inbox.map(i => `<li class="row"><span>${esc(i.name)}</span>${/^\d+$/.test(i.id) ? `<button class="btn" data-a="promote" data-p="${esc(i.id)}">Start</button>` : ''}</li>`).join('') || '<li class="plain soft">Ideas you save land here.</li>'}</ul></section></div></div>
<div class="note foot soft small">${installer ? '<button class="linky" data-a="install">Install on this computer</button>' : ''}<button class="linky" data-a="out">Sign out on this device</button></div></main>`;
}

function detail(p, v) {
  const id = esc(p.id), more = Object.entries(p.sections).filter(([k]) => k !== 'Goal' && k !== 'Next step');
  return `${switcher(p, v)}<header class="sky">${stars}<div class="wrap"><div class="head">${moon(p.status)}<div><h2 id="pt" tabindex="-1">${esc(p.name)}</h2><p>${esc(p.sections.Goal || p.sections['Your idea'] || '')}</p></div></div></div></header>
<main class="wrap">${freshness}${banner(v)}<div class="cols"><div class="stack">${p.asks.length ? `<section><h2>Waiting on you</h2>${p.asks.map(a => askCard(p, a)).join('')}</section>` : ''}
<section class="next"><h2>Next step</h2><p>${esc(p.next || 'Nothing set yet')}</p><div class="acts"><button class="btn go" data-a="next" data-p="${id}">Change it</button><button class="btn" data-a="log" data-p="${id}">Log time or money</button></div></section>
${p.updates.length ? `<section><h2>Work done</h2>${list(p.updates)}</section>` : ''}
<section><h2>Decisions</h2>${p.decisions.length ? list(p.decisions) : '<p class="soft">None yet.</p>'}<button class="btn" style="margin-top:14px" data-a="decide" data-p="${id}">Record a decision</button></section>
<section><h2>Ideas</h2>${p.ideas.length ? list(p.ideas) : '<p class="soft">None yet.</p>'}<button class="btn" style="margin-top:14px" data-a="idea" data-p="${id}">Add an idea</button></section></div>
<div class="stack"><section><h2>Status</h2><div class="phase">${store.STATUSES.map(s => `<button data-a="status" data-p="${id}" data-s="${s}" aria-pressed="${p.status === s}">${moon(s)}${cap(s)}</button>`).join('')}</div></section>
<section><h2>So far</h2><p><span class="big">${cash(p.earned - p.spent)}</span> <span class="soft">net</span></p><div class="nums" style="margin-top:18px"><p>${hrs(p.hours)}<small>Time</small></p><p>${cash(p.earned)}<small>Earned</small></p><p>${cash(p.spent)}<small>Spent</small></p></div></section>
${p.log.length ? `<section><h2>Recent entries</h2><ul class="rows">${p.log.slice(0, 6).map(e => `<li class="plain">${e.k === 'hours' ? hrs(e.n) : `${cash(e.n)} ${esc(e.k)}`}${e.t ? ', ' + esc(e.t) : ''}<small>${day(e.at)}</small></li>`).join('')}</ul></section>` : ''}
${more.length ? `<section class="about md"><h2>Background</h2>${more.map(([k, t]) => `<div><h3>${esc(k)}</h3>${markdown(t)}</div>`).join('')}</section>` : ''}
${p.url ? `<p class="small">${p.warnings ? 'Some comments couldn’t be read. ' : ''}<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Open on GitHub</a></p>` : ''}</div></div></main>`;
}

const KEY_URL = 'https://github.com/settings/personal-access-tokens/new?name=SOMNIA%20app&description=Lets%20the%20SOMNIA%20app%20read%20and%20save%20my%20projects&expires_in=366&issues=write';
const guess = () => location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] + '/SOMNIA' : '';
function setup() {
  return `<header class="sky" style="min-height:100%">${stars}<div class="wrap setup"><h1>SOMNIA</h1>
${iphone && !standalone ? '<p><strong>Install it first.</strong> In Safari, tap Share, then Add to Home Screen. Open SOMNIA from your Home Screen and finish there, because the two don’t share a key.</p>' : '<p>Your projects stay in your private GitHub repository. This device needs a key to open it.</p>'}
<ol><li><a href="${KEY_URL}" target="_blank" rel="noopener noreferrer">Create a key on GitHub</a>. The name and permission are filled in.</li><li>Under Repository access, choose Only select repositories, then pick SOMNIA.</li><li>Generate the key, copy it and paste it here.</li></ol>
<form id="signin"><label>Repository<input id="f-repo" value="${esc(guess())}" autocapitalize="off" autocorrect="off" spellcheck="false" required></label><label>Key<input id="f-key" type="password" autocomplete="off" required></label><p class="err" id="signerr" role="alert"></p><button class="btn go">Open SOMNIA</button></form>
<p class="small" style="margin-top:20px">The key is kept on this device and sent only to GitHub. You can delete it on GitHub at any time.</p></div></header>`;
}

let shown = '', lastChip;
function draw() {
  if (!store.settings()) { if (shown !== 'setup') { $('#app').innerHTML = setup(); shown = 'setup'; } return; }
  const v = store.view(), id = decodeURIComponent(location.hash).match(/^#project-([\w-]+)$/)?.[1];
  const p = id && v.projects.find(x => x.id === store.resolve(id)), html = p ? detail(p, v) : home(v);
  if (html !== shown) {
    const row = () => $('.moons') || $('.chips'), scroll = row()?.scrollLeft, on = document.activeElement?.dataset;
    $('#app').innerHTML = shown = html;
    if (scroll && row()) row().scrollLeft = scroll;
    // A refresh must not take the keyboard focus away.
    if (on?.a) [...document.querySelectorAll('#app [data-a]')].find(b => ['a', 'p', 'n', 'j', 's'].every(k => b.dataset[k] === on[k]))?.focus({ preventScroll: true });
    const here = $('.chips [aria-current]');
    if (here && here.dataset.p !== lastChip) { const c = $('.chips'); c.scrollLeft = here.offsetLeft - c.offsetLeft - (c.clientWidth - here.offsetWidth) / 2; }
    lastChip = here?.dataset.p;
  }
  // Kept out of the page text above, so a refresh with no news redraws nothing.
  $('.at').textContent = v.waiting ? 'Saving your changes' : v.at ? 'Updated ' + new Date(v.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : 'Loading';
}
function go(hash) { history.pushState(null, '', hash); draw(); scrollTo(0, 0); $('#pt')?.focus({ preventScroll: true }); }

// ---- syncing ----
async function sync(now = false) {
  if (!store.settings()) return;
  try {
    await store.flush(now === true);
    await store.refresh();
    problem = '';
  } catch (e) {
    problem = e.status === 401 ? 'key' : e.status === 403 || e.status === 404 ? 'access' : 'offline';
  }
  draw();
  schedule();
}
let polls = 0;
function schedule() {
  clearTimeout(sendTimer); clearTimeout(pollTimer);
  const at = store.nextSend();
  if (at !== Infinity) sendTimer = setTimeout(sync, problem ? 30000 : Math.max(50, at - Date.now() + 50));
  // After a save, look again soon: GitHub takes under a minute to update the totals.
  const soon = store.unsettled() && polls < 6;
  polls = soon ? polls + 1 : 0;
  pollTimer = setTimeout(() => document.hidden ? 0 : sync(), soon ? 15000 : 60000);
}
function saved(message, id) { undoId = id; polls = 0; draw(); toast(message, true); schedule(); }
function toast(message, undoable) {
  const t = $('#toast');
  t.innerHTML = `<span></span>${undoable ? '<button data-a="undo">Undo</button>' : ''}`;
  t.firstChild.textContent = message; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, store.UNDO_MS - 200);
}

// ---- actions ----
function ask(title, fields, ok, fn) {
  $('#dlg').innerHTML = `<form method="dialog"><h2 id="dlgt">${esc(title)}</h2>${fields}<div class="end"><button type="button" class="btn" data-a="close">Cancel</button><button class="btn go">${ok}</button></div></form>`;
  done = fn; $('#dlg').showModal();
}
const area = (label, value = '') => `<label>${label}<textarea id="f-text" maxlength="2000" required>${esc(value)}</textarea></label>`;
const val = id => $('#' + id).value.trim();
const nameOf = t => { const s = store.oneLine(t); return s.length > 80 ? s.slice(0, 78).replace(/\s\S*$/, '') + '…' : s; };

const actions = {
  home() { go('#home'); },
  open(b) { go('#project-' + b.dataset.p); },
  close() { $('#dlg').close(); },
  sync() { toast('Refreshing'); sync(true); },
  undo() { toast(store.undo(undoId) ? 'Undone' : 'Already saved, so it can’t be undone here'); draw(); schedule(); },
  retry(b) { store.retry(b.dataset.id); sync(true); },
  discard(b) { store.discard(b.dataset.id); draw(); },
  async install() { await installer.prompt(); installer = null; draw(); },
  key() { ask('Use a new key', `<p>Make one with <a href="${KEY_URL}" target="_blank" rel="noopener noreferrer">this GitHub page</a>, and pick SOMNIA under Only select repositories.</p><label>Key<input id="f-key" type="password" autocomplete="off" required></label>`, 'Save key', async () => {
    try { await store.newKey(val('f-key')); problem = ''; sync(true); } catch (e) { toast(e.message); }
  }); },
  out() { const n = store.view().waiting; ask('Sign out on this device?', `<p>This removes the key and the saved copy from this device${n ? `, along with ${n} unsent ${n > 1 ? 'changes' : 'change'}` : ''}. Your projects stay on GitHub.</p>`, 'Sign out', () => { store.signOut(); problem = ''; history.replaceState(null, '', '#home'); draw(); }); },
  answer(b, p) { const a = p.asks.find(x => x.n == b.dataset.n), o = a.o[b.dataset.j]; saved('Decision saved: ' + o, store.command(p.id, { k: 'decide', q: a.n, t: o })); },
  other(b, p) { const a = p.asks.find(x => x.n == b.dataset.n); ask(a.q, area('Your answer'), 'Save decision', () => saved('Decision saved', store.command(p.id, { k: 'decide', q: a.n, t: store.oneLine(val('f-text')) }))); },
  decide(b, p) { ask('Record a decision', area('What did you decide?'), 'Save decision', () => saved('Decision saved', store.command(p.id, { k: 'decide', t: store.oneLine(val('f-text')) }))); },
  status(b, p) { const s = b.dataset.s; if (p.status !== s) saved(`${p.name} is now ${s}`, store.command(p.id, { k: 'status', t: s })); },
  next(b, p) { ask('Change the next step', area('What’s the one next thing to do?', p.next), 'Save step', () => saved('Next step saved', store.command(p.id, { k: 'next', t: store.oneLine(val('f-text')) }))); },
  log(b, p) {
    ask('Log time or money', '<label>What are you logging?<select id="f-kind"><option value="hours">Hours worked</option><option value="spent">Money spent</option><option value="earned">Money earned</option></select></label><label>Amount<input id="f-n" type="number" inputmode="decimal" min="0.01" max="1000000" step="any" required></label><label>Note, if you like<input id="f-note" maxlength="200"></label>', 'Save entry', () => {
      const k = val('f-kind'), n = Math.round(+val('f-n') * 100) / 100;
      saved(k === 'hours' ? `${hrs(n)} logged` : `${cash(n)} ${k}`, store.command(p.id, { k, n, t: store.oneLine(val('f-note')) }));
    });
  },
  idea(b, p) {
    const to = p ? '' : `<label>Where does it go?<select id="f-to"><option value="">Saved ideas</option>${store.view().projects.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>`;
    ask('Save an idea', area('What’s the idea?') + to, 'Save idea', () => {
      const t = store.oneLine(val('f-text')), id = p?.id || val('f-to');
      saved('Idea saved', id ? store.command(id, { k: 'idea', t }) : store.create(nameOf(t), { 'Your idea': t }, ['idea-inbox']));
    });
  },
  new() {
    ask('Add a project', `<label>Name<input id="f-name" maxlength="80" required></label>${area('What is it, and who pays?')}<label>First step<input id="f-next" maxlength="300"></label>`, 'Add project', () =>
      saved(`${val('f-name')} added`, store.create(val('f-name'), { Goal: val('f-text'), 'Next step': val('f-next') }, ['project', 'status: idea'])));
  },
  promote(b) { saved('Started as a project', store.command(b.dataset.p, { k: 'promote' })); },
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const p = b.dataset.p && store.view().projects.find(x => x.id === store.resolve(b.dataset.p));
  if (b.dataset.p && !p && b.dataset.a !== 'promote') return draw();
  actions[b.dataset.a](b, p);
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id !== 'signin') { const fn = done; fn(); $('#dlg').close(); return; }
  const button = e.target.querySelector('button');
  button.disabled = true; $('#signerr').textContent = '';
  try { await store.signIn(val('f-repo'), val('f-key')); navigator.storage?.persist?.(); draw(); schedule(); }
  catch (error) { $('#signerr').textContent = error.message; button.disabled = false; }
});
addEventListener('popstate', draw);
addEventListener('hashchange', draw);
addEventListener('online', () => sync());
addEventListener('storage', draw);
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; draw(); });
// Leaving the app sends what is waiting; coming back checks for news.
document.addEventListener('visibilitychange', () => document.hidden ? store.flush(true).then(draw, () => {}) : sync());

draw();
sync();
// A new version of the app loads by itself, but never under a half-filled form.
const workers = navigator.serviceWorker;
if (workers) {
  let stale = false;
  const reload = () => { if (stale && !$('#dlg').open && !$('#signin')) location.reload(); };
  if (workers.controller) workers.addEventListener('controllerchange', () => { stale = true; reload(); });
  $('#dlg').addEventListener('close', () => setTimeout(reload, 500));
  workers.register('sw.js').then(r => setInterval(() => r.update().catch(() => {}), 36e5)).catch(() => {});
}
