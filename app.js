import * as store from './store.js';
import * as alerts from './alerts.js';
import { mapPage, drawLines } from './map.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const FULL = { idea: .12, testing: .5, active: 1, paused: .3, stopped: 0 };
const COLORS = ['#f7efd9', '#ff8f75', '#7cc6c9', '#d9b8a0', '#b9d98f', '#9fb4ea'];
const cap = s => s[0].toUpperCase() + s.slice(1);
const day = at => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const cash = n => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 });
const hrs = n => +n.toFixed(2) + ' h';
const monday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d; };
const weekHours = p => p.log.filter(e => e.k === 'hours' && new Date(e.at) >= monday()).reduce((a, e) => a + e.n, 0);
const dated = d => new Date(d + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.slice(0, 4) !== store.today().slice(0, 4) && { year: 'numeric' }) });
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const iphone = /iPhone|iPad/.test(navigator.userAgent);

let since = 0, problem = '', alertState = '', installer = null, undoId = null, toastTimer, sendTimer, pollTimer, done;

// ---- drawing ----
function moon(status) {
  const f = FULL[status], k = Math.abs(1 - 2 * f) * 48, id = 'lit-' + status;
  const lit = f && `<clipPath id="${id}"><path d="M0,-48A48,48 0 0 1 0,48A${k},48 0 0 ${f > .5 ? 1 : 0} 0,-48"/></clipPath><g clip-path="url(#${id})" ${status === 'paused' ? 'opacity=".6"' : ''}><rect x="-50" y="-50" width="100" height="100" fill="#f7efd9"/><g fill="#e2d5b4"><circle cx="20" cy="-20" r="11"/><circle cx="32" cy="12" r="7"/><circle cx="8" cy="24" r="9"/><circle cx="-22" cy="-6" r="13"/><circle cx="-12" cy="-32" r="6"/><circle cx="-24" cy="26" r="6"/></g></g>`;
  return `<svg viewBox="-54 -54 108 108" aria-hidden="true"><circle r="48" fill="#1b4350" stroke="#4d8590" stroke-width="1.5"/>${lit || ''}</svg>`;
}
const HILLS = '<svg class="hills" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true"><path fill="#1f5a67" d="M0,70C150,10 270,30 400,62S680,96 820,48S1080,14 1200,56V120H0Z"/><path fill="#164552" d="M0,92C200,40 330,72 520,90S860,60 980,72S1130,96 1200,74V120H0Z"/><path fill="#0b2028" d="M0,108C220,84 420,116 640,104S1020,88 1200,106V120H0Z"/></svg>';
const stars = `<svg class="stars" viewBox="0 0 1000 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true" fill="#f7efd9">${[[40, 60], [130, 190], [210, 40], [300, 130], [355, 30], [430, 90], [520, 28], [590, 170], [660, 60], [745, 24], [800, 140], [880, 70], [950, 170], [90, 120], [480, 200], [700, 215], [260, 220], [920, 24]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1.3 : 2.2}" opacity="${i % 2 ? .55 : .9}"/>`).join('')}</svg>
${HILLS}`;

const askCard = (p, a, from) => `<div class="ask">${from ? `<p class="from">${esc(p.name)}</p>` : ''}<h3>${esc(a.q)}</h3><div class="opts">${a.o.map((o, j) => `<button class="btn" data-a="answer" data-p="${esc(p.id)}" data-n="${+a.n}" data-j="${j}">${esc(o)}</button>`).join('')}<button class="btn other" data-a="other" data-p="${esc(p.id)}" data-n="${+a.n}">${a.o.length ? 'Something else' : 'Answer'}</button></div></div>`;
const list = a => `<ul class="rows">${a.map(e => `<li class="plain">${inline(e.t)}<small>${day(e.at)}</small></li>`).join('')}</ul>`;
const inline = s => esc(s).replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>').replace(/(^|[\s(])(https:\/\/[^\s<&)]*[^\s<&).,:;])/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">open link</a>').replace(/^_(.+)_$/, '<em>$1</em>');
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
const switcher = (p, v) => `<nav class="switch" aria-label="Projects"><div class="wrap"><button class="btn go back" data-a="home">${BACK}All projects</button><div class="chips">${order(v).map(x => `<button data-a="open" data-p="${esc(x.id)}" ${x.id === p?.id ? 'aria-current="page"' : ''}>${moon(x.status)}<span>${esc(x.name)}</span></button>`).join('')}</div></div></nav>`;
const BACK = '<svg viewBox="0 0 10 16" aria-hidden="true"><path d="M8 2 2 8l6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const freshness = '<p class="fresh soft small"><span class="at"></span><button class="linky" data-a="sync">Refresh now</button><button class="linky costs-link" data-a="costs">See all costs</button></p>';

// ---- money ----
const LEVEL = { stop: 'Stop spending', slow: 'Hold off on new costs', check: 'Time to decide' };
const PER = { once: ' once', monthly: ' a month', yearly: ' a year' };
const price = c => (c.low !== c.n ? `${cash(c.low)} to ` : '') + cash(c.n) + PER[c.every];
const perMonth = costs => costs.filter(c => c.every !== 'once' && (c.up.length || c.due.length)).reduce((a, c) => a + c.n / (c.every === 'yearly' ? 12 : 1), 0);
const plusDays = n => { const d = new Date(store.today() + 'T12:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const within = (costs, days) => costs.reduce((a, c) => a + c.n * (c.due.length + c.up.filter(d => d <= plusDays(days)).length), 0);
const costState = c => ({ due: () => `Due ${dated(c.due[0])}, not confirmed`, ended: () => 'Stopped', paid: () => 'Paid', waiting: () => `Only when ${c.when}`,
  unscheduled: () => 'Not started', upcoming: () => c.up.length ? `Next ${dated(c.up[0])}` : 'Up to date' })[c.state]?.() || '';
const alertCard = (p, named) => LEVEL[p.signal[0]] ? `<div class="alert ${p.signal[0]}" role="${p.signal[0] === 'stop' ? 'alert' : 'note'}"><strong>${LEVEL[p.signal[0]]}${named ? ` on ${esc(p.name)}` : ''}</strong><p>${esc(p.signal[1].replace(/^(Stop spending|Don't add costs)\. /, ''))}</p>${named ? `<button class="btn" data-a="open" data-p="${esc(p.id)}">Open project</button>` : ''}</div>` : '';
const dueCard = (p, c, from) => `<div class="ask">${from ? `<p class="from">${esc(p.name)}</p>` : ''}<h3>Was ${esc(c.name)} charged on ${dated(c.due[0])}?</h3><div class="opts"><button class="btn" data-a="paid" data-p="${esc(p.id)}" data-n="${esc(c.name)}">Yes, ${cash(c.n)}</button><button class="btn other" data-a="paidOther" data-p="${esc(p.id)}" data-n="${esc(c.name)}">Different amount</button><button class="btn other" data-a="endcost" data-p="${esc(p.id)}" data-n="${esc(c.name)}">I cancelled it</button></div></div>`;
const dues = (p, from) => p.costs.filter(c => c.due.length).map(c => dueCard(p, c, from)).join('');
function meter(p) {
  if (!p.limit) return '';
  const used = Math.min(100, p.spent / p.limit.n * 100), undated = p.costs.some(c => c.state === 'unscheduled');
  return `<p><span class="big">${cash(p.spent)}</span> <span class="soft">spent of a ${cash(p.limit.n)} limit</span></p><div class="track" role="img" aria-label="${Math.round(p.spent / p.limit.n * 100)}% of the limit spent"><i style="width:${used}%;background:${p.signal[0] === 'stop' ? 'var(--hot)' : 'var(--moon)'}"></i></div>
<p class="soft small">${p.limit.t ? `The limit holds ${esc(p.limit.t)}. ` : ''}${p.limit.by ? `Check by ${dated(p.limit.by)}. ` : ''}${p.reach ? `Planned charges would reach it on ${dated(p.reach)}${undated ? ', not counting costs that haven’t started' : ''}.` : ''}</p>`;
}
const costRow = (p, c) => `<li class="cost"><div><strong>${esc(c.name)}</strong>${c.shared ? '<span class="tag">Shared</span>' : ''}<small>${price(c)}${c.note ? ', ' + esc(c.note) : ''}</small><small>${esc(costState(c))}${c.paid ? `. ${cash(c.paid)} paid so far` : ''}</small></div>${['ended', 'paid', 'waiting'].includes(c.state) ? '' : `<div class="acts"><button class="btn" data-a="paidOther" data-p="${esc(p.id)}" data-n="${esc(c.name)}">Mark paid</button><button class="btn" data-a="endcost" data-p="${esc(p.id)}" data-n="${esc(c.name)}">Stop</button></div>`}</li>`;
function projectCosts(p, v) {
  const id = esc(p.id), lent = ['testing', 'active'].includes(p.status) ? v.projects.filter(x => x.id !== p.id && x.costs.some(c => c.shared && c.state !== 'ended')) : [];
  return `<section id="money"><h2>Costs</h2>${alertCard(p)}${meter(p)}${p.costs.length ? `<ul class="rows">${p.costs.map(c => costRow(p, c)).join('')}</ul>` : '<p class="soft">No costs tracked yet.</p>'}
${lent.map(x => `<p class="soft small">Also uses ${x.costs.filter(c => c.shared && c.state !== 'ended').map(c => esc(c.name)).join(', ')}, paid and counted under ${esc(x.name)}.</p>`).join('')}
<div class="acts" style="margin-top:14px"><button class="btn" data-a="cost" data-p="${id}">Add a cost</button><button class="btn" data-a="limit" data-p="${id}">${p.limit ? 'Change the limit' : 'Set a limit'}</button><button class="btn" data-a="traction" data-p="${id}">Record a sign of demand</button></div>
${p.traction.length ? `<h3 class="sub">Signs of demand</h3>${list(p.traction)}` : ''}</section>`;
}
function costsPage(v) {
  const all = v.projects.flatMap(p => p.costs.map(c => ({ c, p }))), costs = all.map(x => x.c), now = store.today();
  const paid = v.projects.flatMap(p => p.log.filter(e => e.k === 'spent').map(e => ({ d: new Date(new Date(e.at) - new Date(e.at).getTimezoneOffset() * 6e4).toISOString().slice(0, 10), n: e.n, t: e.t || 'Other spending', p, s: 'paid' })));
  const events = [...paid, ...all.flatMap(({ c, p }) => [...c.due.map(d => ({ d, n: c.n, t: c.name, p, s: 'due' })), ...c.up.map(d => ({ d, n: c.n, t: c.name, p, s: 'up' }))])].sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
  const month = (m, i) => { const [y, k] = m.split('-').map(Number), t = y * 12 + k - 1 + i; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
  const from = [month(now.slice(0, 7), -3), events[0]?.d.slice(0, 7) || now.slice(0, 7)].sort().at(-1), months = Array.from({ length: 12 }, (_, i) => month(from < now.slice(0, 7) ? from : now.slice(0, 7), i));
  const sums = months.map(m => ['paid', 'due', 'up'].map(s => events.filter(e => e.s === s && e.d.startsWith(m)).reduce((a, e) => a + e.n, 0)));
  const totals = sums.map(s => s[0] + s[1] + s[2]), top = Math.max(1, ...totals), peak = totals.indexOf(Math.max(...totals)), mark = months.indexOf(now.slice(0, 7));
  const label = (m, o) => new Date(m + '-15T12:00').toLocaleDateString(undefined, o), NAMES = ['paid', 'not confirmed', 'coming up'];
  const later = events.filter(e => e.d.slice(0, 7) >= from && e.d <= plusDays(100)), groups = [...new Set(later.map(e => e.d.slice(0, 7)))];
  const tracked = v.projects.filter(p => p.costs.length || p.limit), spent = v.projects.reduce((a, p) => a + p.spent, 0), waiting = all.filter(x => x.c.state === 'waiting' || x.c.state === 'unscheduled');
  return `${switcher(null, v)}<header class="sky">${stars}<div class="wrap"><div class="head"><div><h2 id="pt" tabindex="-1">Costs</h2><p>What you’ve paid, what’s coming, and when to stop. Shared costs are counted once.</p></div></div></div></header>
<main class="wrap costs-page">${freshness}${banner(v)}${v.projects.map(p => alertCard(p, true)).join('')}<div class="nums four"><p>${cash(spent)}<small>Paid so far</small></p><p>${cash(within(costs, 30))}<small>Due in the next 30 days</small></p><p>${cash(perMonth(costs))}<small>A month, on average</small></p><p>${cash(within(costs, 365))}<small>Planned over 12 months</small></p></div>
<section class="chart"><h2>Month by month</h2><ul class="legend"><li><i class="paid"></i>Paid</li>${sums.some(s => s[1]) ? '<li><i class="due"></i>Not confirmed</li>' : ''}<li><i class="up"></i>Coming up</li></ul>
<div class="bars">${months.map((m, i) => { const words = sums[i].map((n, k) => n ? `${cash(n)} ${NAMES[k]}` : '').filter(Boolean).join(', ') || 'Nothing planned'; return `<button class="bar1" data-a="month" data-n="${m}" aria-label="${label(m, { month: 'long', year: 'numeric' })}: ${words}" title="${label(m, { month: 'long', year: 'numeric' })}: ${words}"><span class="col">${totals[i] && (i === peak || i === mark) ? `<b>${cash(totals[i])}</b>` : ''}${['up', 'due', 'paid'].map((s, k) => sums[i][2 - k] ? `<i class="${s}" style="height:${sums[i][2 - k] / top * 130}px"></i>` : '').join('')}</span><small>${label(m, { month: 'short' })}</small></button>`; }).join('')}</div><p class="soft small" id="monthnote" aria-live="polite">Select a month to see what’s in it.</p></section>
<div class="cols"><div class="stack">${all.some(x => x.c.due.length) ? `<section><h2>Please confirm</h2>${v.projects.map(p => dues(p, true)).join('')}</section>` : ''}
<section><h2>Timeline</h2>${groups.map(g => `<h3 class="sub">${label(g, { month: 'long', year: 'numeric' })}</h3><ul class="rows">${later.filter(e => e.d.startsWith(g)).map(e => `<li class="row when"><span><strong>${esc(e.t)}</strong><span class="soft small">${dated(e.d)}, ${esc(e.p.name)}</span></span><span class="amt">${cash(e.n)}<small class="${e.s}">${{ paid: 'Paid', due: 'Not confirmed', up: 'Coming up' }[e.s]}</small></span></li>`).join('')}</ul>`).join('') || '<p class="soft">No dated costs yet.</p>'}<p class="soft small" style="margin-top:12px">Shows the next 100 days. The chart covers 12 months.</p></section></div>
<div class="stack"><section><h2>By project</h2>${tracked.map(p => `<div class="proj"><button class="from-p" data-a="open" data-p="${esc(p.id)}">${esc(p.name)}</button>${meter(p) || `<p><span class="big">${cash(p.spent)}</span> <span class="soft">spent, no limit set</span></p>`}</div>`).join('') || '<p class="soft">Open a project to add its costs.</p>'}</section>
${waiting.length ? `<section><h2>Not scheduled</h2><ul class="rows">${waiting.map(({ c, p }) => `<li class="plain"><strong>${esc(c.name)}</strong><small>${price(c)}, ${esc(p.name)}</small><small>${esc(costState(c))}</small></li>`).join('')}</ul></section>` : ''}</div></div></main>`;
}

// ---- what's new ----
const MAIL = { reply: 'Reply', bounce: 'Not delivered', person: 'New message', form: 'Website message', account: 'Account' };
const stamp = at => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fresh = at => new Date(at) > since;
function email(m) {
  if (!m) return '';
  const old = Date.now() - new Date(m.checked) > 13 * 36e5 ? `<p class="soft small">Email hasn’t been checked since ${stamp(m.checked)}. The script or its key may have stopped.</p>` : '';
  // On an iPhone, web links to Gmail never open its app, so use the app's own link. It wants the id as a decimal number.
  const link = x => iphone ? `href="${esc(`googlegmail://conversation/?conversationID=thread-f:${BigInt('0x' + x.id)}&account=${encodeURIComponent(m.me)}`)}"`
    : `href="${esc(`https://mail.google.com/mail/?authuser=${encodeURIComponent(m.me)}#all/${x.id}`)}" target="_blank" rel="noopener noreferrer"`;
  return `<h3 class="sub">${m.items.length ? `${m.items.length} ${m.items.length > 1 ? 'emails need' : 'email needs'} your attention` : 'No emails need your attention'}</h3>${old}${m.items.length ? `<ul class="rows">${m.items.map(x => `<li class="mail"><a ${link(x)}><span><strong>${esc(x.name)}</strong><span class="tag ${x.kind === 'reply' || x.kind === 'bounce' ? 'hot' : ''}">${MAIL[x.kind] || 'Email'}</span></span>${x.subject ? `<span>${esc(x.subject)}</span>` : ''}<small>${esc(x.domain)}, ${stamp(x.at)}${fresh(x.at) ? ', new' : ''}</small></a></li>`).join('')}</ul>` : ''}`;
}
const newWork = items => items.flatMap(p => [...p.updates, ...p.traction.map(t => ({ ...t, t: 'Sign of demand: ' + t.t }))].filter(e => fresh(e.at)).map(e => ({ ...e, p }))).sort((a, b) => new Date(b.at) - new Date(a.at));
const workRow = e => `<li class="plain"><button class="from-p" data-a="open" data-p="${esc(e.p.id)}">${esc(e.p.name)}</button><div>${inline(e.t)}</div><small>${day(e.at)}</small></li>`;
const changeCard = c => `<div class="ask"><p class="from">Ready to go ahead</p><h3>${esc(c.title)}</h3>${c.text ? `<p>${esc(c.text)}</p>` : ''}<p class="small">${c.files} ${c.files === 1 ? 'file' : 'files'} in SOMNIA. Tests passed. ${/^https:\/\/claude\.ai\//.test(c.chat) ? `<a href="${esc(c.chat)}" target="_blank" rel="noopener noreferrer">Open the chat about it</a>` : ''}</p><div class="opts"><button class="btn" data-a="approve" data-n="${c.n}" data-s="${c.sha}">Approve</button><button class="btn other" data-a="decline" data-n="${c.n}" data-s="${c.sha}">Not yet</button></div></div>`;
const CHANGE = { merging: 'Approved. Going ahead now.', approved: 'Approved. Claude is finishing it.', declined: 'You said not yet. Claude has your answer.', testing: 'Being tested. You’ll be asked when it’s ready.' };
const changeNote = c => `<p class="soft small change"><strong>${esc(c.title)}</strong> ${esc(CHANGE[c.state] || c.why)}</p>`;
const RESULT = { merged: 'Done', approved: 'Approved', declined: 'Not yet', failed: 'Didn’t go ahead' };
function whatsNew(v, items) {
  const results = (v.approvals?.recent || []).filter(r => fresh(r.at));
  const work = newWork(items), soon = items.flatMap(p => p.costs.flatMap(c => c.up.filter(d => d <= plusDays(7)).map(d => ({ d, c })))).sort((a, b) => a.d < b.d ? -1 : 1);
  return `<section class="new"><h2>What’s new</h2><p class="soft small">Since ${stamp(since)}</p>${email(v.mail)}
${results.length ? `<h3 class="sub">Your approvals</h3><ul class="rows">${results.map(r => `<li class="plain"><strong>${RESULT[r.result] || ''}: ${esc(r.title)}</strong><small>${esc(r.why ? r.why + ' ' : '')}${day(r.at)}</small></li>`).join('')}</ul>` : ''}
${work.length ? `<h3 class="sub">Work done</h3><ul class="rows">${work.slice(0, 5).map(workRow).join('')}</ul>${work.length > 5 ? `<p class="soft small">${work.length - 5} more on the project pages.</p>` : ''}` : '<p class="none">No new project updates.</p>'}
${soon.length ? `<h3 class="sub">Charges in the next 7 days</h3><ul class="rows">${soon.map(({ d, c }) => `<li class="row"><span>${esc(c.name)}<span class="soft small"> ${dated(d)}</span></span><b>${cash(c.n)}</b></li>`).join('')}</ul>` : ''}</section>`;
}

// ---- phone alerts ----
function alertsSection(v) {
  if (!v.alerts || !alertState) return '';
  const [words, button] = alertState === 'unsupported' ? [iphone && !standalone ? 'To get alerts on iPhone, add SOMNIA to your Home Screen and open it from there.' : 'This browser can’t show alerts.']
    : alertState === 'blocked' ? ['Notifications are blocked for SOMNIA. Allow them in this device’s settings.']
    : !v.alerts.key ? ['Get a ping for decisions, customer replies and charges coming due. There’s a short setup, done once.', ['alertSetup', 'Set up alerts']]
    : alertState === 'on' ? ['On for this device: decisions, customer replies and charges due soon.', ['alertOff', 'Turn off']]
    : ['Get a ping when a decision is waiting, a customer replies, or a charge is coming due.', ['alertOn', 'Turn on alerts']];
  return `<section><h2>Alerts</h2><p class="soft">${words}</p>${button ? `<button class="btn" style="margin-top:14px" data-a="${button[0]}">${button[1]}</button>` : ''}</section>`;
}
async function checkAlertState() {
  const found = store.settings() ? await alerts.state(store.view().alerts?.key).catch(() => 'unsupported') : '';
  if (found !== alertState) { alertState = found; draw(); }
}

function home(v) {
  const items = order(v);
  const live = items.filter(p => p.status !== 'stopped'), sum = k => items.reduce((a, p) => a + p[k], 0);
  const week = items.map(weekHours), total = week.reduce((a, b) => a + b, 0), n = items.length;
  const feed = items.flatMap(p => [...p.updates, ...p.decisions.map(d => ({ ...d, t: 'Decided: ' + d.t }))].map(e => ({ ...e, p })))
    .filter(e => !newWork(items).slice(0, 5).some(w => w.at === e.at && w.t === e.t)).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 6);
  const changes = v.approvals?.items || [];
  const asks = changes.filter(c => c.state === 'ready').map(changeCard).join('') + live.flatMap(p => p.asks.map(a => askCard(p, a, true))).join('') + items.map(p => dues(p, true)).join(''), costs = items.flatMap(p => p.costs);
  return `<header class="sky">${stars}<div class="wrap"><div class="bar"><h1>SOMNIA</h1><button class="btn" data-a="map" data-n="">Work map</button><button class="btn" data-a="new">Add project</button><button class="btn go" data-a="idea">Save an idea</button></div>
<nav class="moons" aria-label="Projects">${items.map((p, i) => `<button data-a="open" data-p="${esc(p.id)}" style="--y:${Math.round((n > 1 ? (2 * i / (n - 1) - 1) ** 2 : 0) * 26)}px">${moon(p.status)}<span><b>${esc(p.name)}</b><small>${cap(p.status)}</small>${p.asks.length && p.status !== 'stopped' ? '<small class="flag">Needs you</small>' : ''}</span></button>`).join('') || '<p>Add your first project to put a moon in the sky.</p>'}</nav></div></header>
<main class="wrap">${freshness}${banner(v)}${items.map(p => alertCard(p, true)).join('')}<div class="cols"><div class="stack">${whatsNew(v, items)}<section><h2>Waiting on you</h2>${asks || '<p class="soft">Nothing needs a decision right now.</p>'}${changes.filter(c => c.state !== 'ready').map(changeNote).join('')}</section>
<section><h2>Next steps</h2><ul class="rows">${live.map(p => `<li><button class="row" data-a="open" data-p="${esc(p.id)}">${moon(p.status)}<span><strong>${esc(p.next || 'Set a next step')}</strong><span class="soft small">${esc(p.name)}</span></span></button></li>`).join('')}</ul></section>
${feed.length ? `<section><h2>Recent activity</h2><ul class="rows">${feed.map(workRow).join('')}</ul></section>` : ''}</div>
<div class="stack"><section><h2>This week</h2><p><span class="big">${hrs(total)}</span> <span class="soft">since Monday</span></p>${total > 0 ? `<div class="track">${items.map((p, i) => week[i] > 0 ? `<i style="width:${week[i] / Math.max(15, total) * 100}%;background:${COLORS[i % 6]}"></i>` : '').join('')}</div><ul class="key">${items.map((p, i) => week[i] ? `<li><i style="background:${COLORS[i % 6]}"></i>${esc(p.name)}<b>${hrs(week[i])}</b></li>` : '').join('')}</ul>` : ''}</section>
<section><h2>Money so far</h2><div class="nums"><p>${cash(sum('earned'))}<small>Earned</small></p><p>${cash(sum('spent'))}<small>Spent</small></p><p>${cash(sum('earned') - sum('spent'))}<small>Net</small></p></div>${costs.length ? `<p class="soft" style="margin-top:14px">${cash(within(costs, 30))} due in the next 30 days, and about ${cash(perMonth(costs))} a month.</p>` : ''}<button class="btn" style="margin-top:14px" data-a="costs">See all costs</button></section>
<section><h2>Saved ideas</h2><ul class="rows">${v.inbox.map(i => `<li class="row"><span>${esc(i.name)}</span>${/^\d+$/.test(i.id) ? `<button class="btn" data-a="promote" data-p="${esc(i.id)}">Start</button>` : ''}</li>`).join('') || '<li class="plain soft">Ideas you save land here.</li>'}</ul></section>${alertsSection(v)}</div></div>
<div class="note foot soft small">${installer ? '<button class="linky" data-a="install">Install on this computer</button>' : ''}<button class="linky" data-a="out">Sign out on this device</button></div></main>`;
}

function detail(p, v) {
  const id = esc(p.id), more = Object.entries(p.sections).filter(([k]) => k !== 'Goal' && k !== 'Next step');
  return `${switcher(p, v)}<header class="sky">${stars}<div class="wrap"><div class="head">${moon(p.status)}<div><h2 id="pt" tabindex="-1">${esc(p.name)}</h2><p>${esc(p.sections.Goal || p.sections['Your idea'] || '')}</p></div></div></div></header>
<main class="wrap">${freshness}${banner(v)}<div class="cols"><div class="stack">${p.asks.length || p.costs.some(c => c.due.length) ? `<section><h2>Waiting on you</h2>${p.asks.map(a => askCard(p, a)).join('')}${dues(p)}</section>` : ''}
<section class="next"><h2>Next step</h2><p>${esc(p.next || 'Nothing set yet')}</p><div class="acts"><button class="btn go" data-a="next" data-p="${id}">Change it</button><button class="btn" data-a="log" data-p="${id}">Log time or money</button></div></section>
${projectCosts(p, v)}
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

const wide = matchMedia('(min-width:860px)');
const mapPath = () => { const h = decodeURIComponent(location.hash); return h === '#map' ? [] : h.startsWith('#map/') ? h.slice(5).split('/') : null; };
let shown = '', lastChip, lastMap;
function draw() {
  if (!store.settings()) { if (shown !== 'setup') { $('#app').innerHTML = setup(); shown = 'setup'; } return; }
  const v = store.view(), id = decodeURIComponent(location.hash).match(/^#project-([\w-]+)$/)?.[1];
  const p = id && v.projects.find(x => x.id === store.resolve(id)), map = mapPath(), html = map ? mapPage(v, map, { esc, inline, moon, markdown, cash, price, costState, back: BACK, wide: wide.matches, hills: HILLS }) : p ? detail(p, v) : location.hash === '#costs' ? costsPage(v) : home(v);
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
  if (map) { drawLines(lastMap !== location.hash); lastMap = location.hash; return; }
  lastMap = '';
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
    if (!document.hidden) since = store.visit();
    problem = '';
  } catch (e) {
    problem = e.status === 401 ? 'key' : e.status === 403 || e.status === 404 ? 'access' : 'offline';
  }
  draw();
  schedule();
  checkAlertState();
}
let polls = 0, waitingForKey = 0;
function schedule() {
  clearTimeout(sendTimer); clearTimeout(pollTimer);
  const at = store.nextSend();
  if (at !== Infinity) sendTimer = setTimeout(sync, problem ? 30000 : Math.max(50, at - Date.now() + 50));
  // After a save, look again soon: GitHub takes under a minute to update the totals.
  const soon = (store.unsettled() || Date.now() < waitingForKey && !store.view().alerts?.key) && polls < 12;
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
const amountField = (n = '') => `<label>Amount in dollars<input id="f-n" type="number" inputmode="decimal" min="0.01" max="1000000" step="any" value="${n}" required></label>`;
const amountOf = () => Math.round(+val('f-n') * 100) / 100;
const nameOf = t => { const s = store.oneLine(t); return s.length > 80 ? s.slice(0, 78).replace(/\s\S*$/, '') + '…' : s; };

function change(b, k, why) {
  const { approvals: a } = store.view(), c = a?.items.find(x => x.n == b.dataset.n && x.sha === b.dataset.s && x.state === 'ready');
  if (!c) { toast('That changed a moment ago. Look at the new version.'); return draw(); }
  saved(k === 'approve' ? `Approved: ${c.title}` : 'Saved. Claude will see it', store.answerChange(a.box, k, c, why));
}
const actions = {
  home() { go('#home'); },
  open(b) { go('#project-' + b.dataset.p); },
  costs() { go('#costs'); },
  map(b) {
    const to = b.dataset.n ? '#map/' + b.dataset.n : '#map', now = mapPath();
    // Opening a branch stays where you are. Diving into another part of the map moves there.
    if (now?.length && b.dataset.n.split('/')[0] === now[0]) { history.replaceState(null, '', to); return draw(); }
    if (now && document.startViewTransition && !matchMedia('(prefers-reduced-motion:reduce)').matches) document.startViewTransition(() => go(to)); else go(to);
  },
  month(b) { $('#monthnote').textContent = b.getAttribute('aria-label'); },
  close() { $('#dlg').close(); },
  sync() { toast('Refreshing'); sync(true); },
  undo() { toast(store.undo(undoId) ? 'Undone' : 'Already saved, so it can’t be undone here'); draw(); schedule(); },
  retry(b) { store.retry(b.dataset.id); sync(true); },
  discard(b) { store.discard(b.dataset.id); draw(); },
  async install() { await installer.prompt(); installer = null; draw(); },
  key() { ask('Use a new key', `<p>Make one with <a href="${KEY_URL}" target="_blank" rel="noopener noreferrer">this GitHub page</a>, and pick SOMNIA under Only select repositories.</p><label>Key<input id="f-key" type="password" autocomplete="off" required></label>`, 'Save key', async () => {
    try { await store.newKey(val('f-key')); problem = ''; sync(true); } catch (e) { toast(e.message); }
  }); },
  out() { const n = store.view().waiting; ask('Sign out on this device?', `<p>This removes the key and the saved copy from this device${n ? `, along with ${n} unsent ${n > 1 ? 'changes' : 'change'}` : ''}. Your projects stay on GitHub.</p>`, 'Sign out', async () => { await alerts.turnOff().catch(() => {}); store.signOut(); alertState = ''; problem = ''; history.replaceState(null, '', '#home'); draw(); }); },
  answer(b, p) { const a = p.asks.find(x => x.n == b.dataset.n), o = a.o[b.dataset.j]; saved('Decision saved: ' + o, store.command(p.id, { k: 'decide', q: a.n, t: o })); },
  other(b, p) { const a = p.asks.find(x => x.n == b.dataset.n); ask(a.q, area('Your answer'), 'Save decision', () => saved('Decision saved', store.command(p.id, { k: 'decide', q: a.n, t: store.oneLine(val('f-text')) }))); },
  approve(b) { change(b, 'approve'); },
  decline(b) { ask('What should change?', `<label>Tell Claude, if you like<textarea id="f-text" maxlength="500"></textarea></label>`, 'Not yet', () => change(b, 'decline', store.oneLine(val('f-text')))); },
  paid(b, p) { const c = p.costs.find(x => x.name === b.dataset.n); if (c?.due.length) saved(`${cash(c.n)} recorded for ${c.name}`, store.command(p.id, { k: 'paid', name: c.name, n: c.n, date: c.due[0] })); },
  paidOther(b, p) {
    const c = p.costs.find(x => x.name === b.dataset.n);
    if (c) ask(`Record a payment for ${c.name}`, amountField(c.n) + `<label>Date paid<input id="f-date" type="date" value="${c.due[0] || store.today()}" required></label>`, 'Save payment', () => { const n = amountOf(); saved(`${cash(n)} recorded for ${c.name}`, store.command(p.id, { k: 'paid', name: c.name, n, date: val('f-date') })); });
  },
  endcost(b, p) { ask(`Stop tracking ${b.dataset.n}?`, '<p>This only updates SOMNIA. If it renews by itself, cancel it with the company too.</p>', 'It’s cancelled', () => saved(`${b.dataset.n} stopped`, store.command(p.id, { k: 'endcost', name: b.dataset.n }))); },
  cost(b, p) {
    ask('Add a cost', `<label>What is it?<input id="f-name" maxlength="60" required></label>${amountField()}<label>How often?<select id="f-every"><option value="monthly">Every month</option><option value="yearly">Every year</option><option value="once">Once</option></select></label><label>First charge, if you know it<input id="f-date" type="date"></label><label class="tick"><input id="f-shared" type="checkbox">Shared with other projects</label>`, 'Save cost', () => {
      const name = store.oneLine(val('f-name').replace(/\|/g, '/'));
      saved(`${name} added`, store.command(p.id, { k: 'cost', name, n: amountOf(), every: val('f-every'), date: val('f-date'), shared: $('#f-shared').checked }));
    });
  },
  limit(b, p) {
    ask('Set a spending limit', `${amountField(p.limit?.n)}<label>Until what happens?<input id="f-text" maxlength="160" value="${esc(p.limit?.t || '')}" placeholder="until a customer says they would pay"></label><label>Check by, if you like<input id="f-date" type="date" value="${p.limit?.by || ''}"></label>`, 'Save limit', () => { const n = amountOf(); saved(`Limit set to ${cash(n)}`, store.command(p.id, { k: 'limit', n, date: val('f-date'), t: store.oneLine(val('f-text')) })); });
  },
  traction(b, p) { ask('Record a sign of demand', area('What happened? For example, someone asked for a price.'), 'Save it', () => saved('Sign of demand saved', store.command(p.id, { k: 'traction', t: store.oneLine(val('f-text')) }))); },
  decide(b, p) { ask('Record a decision', area('What did you decide?'), 'Save decision', () => saved('Decision saved', store.command(p.id, { k: 'decide', t: store.oneLine(val('f-text')) }))); },
  alertSetup() {
    const repo = store.settings().repo;
    ask('Set up alerts', `<p>Once, for all your devices. It’s easiest on your PC.</p><ol><li><button type="button" class="btn" data-a="alertSecret">Copy a new secret</button></li><li><a href="https://github.com/${esc(repo)}/settings/secrets/actions/new" target="_blank" rel="noopener noreferrer">Open GitHub’s new secret page</a>. Name it <strong>PUSH_KEY</strong>, paste, and press Add secret.</li><li>Come back and press Done, wait a minute, then press Turn on alerts.</li></ol>`, 'Done', async () => {
      try {
        await store.checkAlerts(store.view().alerts.box);
        waitingForKey = Date.now() + 18e4; polls = 0; schedule(); toast('Checking. Give it a minute.');
      } catch { toast('Couldn’t reach GitHub. Try again.'); }
    });
  },
  async alertSecret(b) {
    try { await navigator.clipboard.writeText(alerts.newSecret()); b.textContent = 'Copied. Paste it on GitHub.'; }
    catch { b.textContent = 'Couldn’t copy. Try in another browser.'; }
  },
  async alertOn() {
    try { toast(await alerts.turnOn(store.view().alerts) ? 'Alerts are on. A test should arrive within a minute.' : 'Alerts weren’t allowed'); }
    catch { toast('Couldn’t turn alerts on. Try again.'); }
    checkAlertState();
  },
  async alertOff() {
    try { await alerts.turnOff(); toast('Alerts are off on this device'); }
    catch { toast('Couldn’t turn alerts off. Try again.'); }
    checkAlertState();
  },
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
  try { await store.signIn(val('f-repo'), val('f-key')); navigator.storage?.persist?.(); since = store.visit(); draw(); schedule(); checkAlertState(); }
  catch (error) { $('#signerr').textContent = error.message; button.disabled = false; }
});
addEventListener('popstate', draw);
addEventListener('resize', () => mapPath() && draw());
document.fonts?.ready.then(() => mapPath() && drawLines());
addEventListener('hashchange', draw);
addEventListener('online', () => sync());
addEventListener('storage', draw);
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; draw(); });
// Leaving the app sends what is waiting; coming back checks for news.
document.addEventListener('visibilitychange', () => { if (store.settings()) since = store.visit(); if (document.hidden) store.flush(true).then(draw, () => {}); else sync(); });

if (store.settings()) since = store.visit();
draw();
sync();
// A new version of the app loads by itself, but never under a half-filled form.
const workers = navigator.serviceWorker;
if (workers) {
  let stale = false;
  const reload = () => { if (stale && !$('#dlg').open && !$('#signin')) location.reload(); };
  if (workers.controller) workers.addEventListener('controllerchange', () => { stale = true; reload(); });
  $('#dlg').addEventListener('close', () => setTimeout(reload, 500));
  // A tapped alert opens the page it is about.
  workers.addEventListener('message', e => { if (/^#(home|costs|project-\d+)$/.test(e.data?.open)) { go(e.data.open); sync(); } });
  workers.startMessages?.();
  workers.register('sw.js').then(r => setInterval(() => r.update().catch(() => {}), 36e5)).catch(() => {});
}
