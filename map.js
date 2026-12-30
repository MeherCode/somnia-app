// The work map: you at the top, one branch per project, and smaller branches inside each one.
// Branches come from the project entries, so a new project appears by itself.
const DAY = 864e5, AGO = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const ago = at => { const m = (new Date(at) - Date.now()) / 6e4; return m > -60 ? AGO.format(Math.round(m), 'minute') : m > -1440 ? AGO.format(Math.round(m / 60), 'hour') : AGO.format(Math.round(m / 1440), 'day'); };
const day = at => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const nodate = s => /^\d{4}-\d\d-\d\d$/.test(s) ? day(s + 'T12:00') : s;
const brief = (s, n) => { s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'); return s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + '…' : s; };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const recent = p => Date.now() - new Date(p.updates[0]?.at || 0) < DAY;

// ---- what each branch holds ----
// A branch has a key, a name, and either `leaves` (things to read) or `kids` (smaller branches).
const work = list => list.map(u => ({ t: u.t, s: ago(u.at) }));
const sending = (v, p) => (v.outbox || []).filter(e => !p || String(e.project) === p.id).map(e => ({ t: e.company, s: `${new Date(e.at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${e.hold ? `. On hold: ${e.hold}` : ''}` }));
const scores = p => (p.know?.practice || []).map(([at, page, who, found, of]) => ({ t: `${who}, ${page.replace(/-/g, ' ')}`, s: `Found ${found} of ${of} known problems, ${nodate(at)}`, part: found / of })).reverse();
const pages = p => (p.know?.pages || []).map(([t, file]) => ({ t, url: p.know.url + file }));
const some = branches => branches.filter(b => (b.leaves || b.kids).length);

function expert(p) {
  const e = p.know?.expert || {}, lines = a => (a || []).map(t => ({ t }));
  return some([
    { k: 'open', name: 'Open questions', leaves: lines(e.open) },
    { k: 'advice', name: 'Advice given', leaves: (e.advice || []).map(([at, t, sure, , out]) => ({ t, s: `${nodate(at)}. ${sure ? `How sure: ${sure}. ` : ''}${out || ''}` })) },
    { k: 'lessons', name: 'Lessons from practice', leaves: (e.lessons || []).map(([at, t, fix]) => ({ t, s: `${nodate(at)}. ${fix ? 'Fix: ' + fix : ''}` })) },
    { k: 'unsure', name: 'Not sure yet', leaves: lines(e.unsure) },
    { k: 'well', name: 'Knows well', leaves: lines(e.well) },
  ]);
}
function projectBranches(p, v, ui) {
  const waiting = [...p.asks.map(a => ({ t: a.q })), ...p.costs.filter(c => c.due.length).map(c => ({ t: `Was ${c.name} charged?` })), ...(p.signal[0] === 'stop' || p.signal[0] === 'slow' || p.signal[0] === 'check' ? [{ t: p.signal[1] }] : [])];
  const stands = Object.entries(p.sections).find(([k]) => /^where this stands/i.test(k))?.[1];
  const kids = expert(p), e = p.know?.expert;
  return some([
    { k: 'waiting', name: 'Waiting on you', hot: true, leaves: waiting },
    { k: 'work', name: 'Work done', live: recent(p), sum: p.updates[0] && ago(p.updates[0].at), leaves: work(p.updates) },
    { k: 'next', name: 'Next step', leaves: [{ t: p.next || 'Nothing set yet' }, ...(stands ? [{ md: stands }] : [])] },
    { k: 'expert', name: 'Expert', sum: e?.run && `Studied ${e.run.replace(/ \(.*/, '')}`, kids },
    { k: 'practice', name: 'Practice scores', leaves: scores(p) },
    { k: 'emails', name: 'Emails going out', leaves: sending(v, p) },
    { k: 'demand', name: 'Signs of demand', leaves: work(p.traction) },
    { k: 'decided', name: 'Your decisions', leaves: work(p.decisions) },
    { k: 'costs', name: 'Costs', sum: ui.cash(p.spent) + ' spent', leaves: p.costs.map(c => ({ t: c.name, s: `${ui.price(c)}. ${ui.costState(c)}` })) },
    { k: 'ideas', name: 'Ideas', leaves: work(p.ideas) },
    { k: 'pages', name: 'Research pages', leaves: pages(p) },
  ]).map(b => ({ ...b, sum: b.sum || plural((b.leaves || b.kids).length, b.k === 'waiting' ? 'thing' : 'item') }));
}

// The places around the projects. Each opens like a project does.
function places(v, live, ideas, ui) {
  const changes = v.approvals?.items || [], ready = changes.filter(c => c.state === 'ready'), going = sending(v);
  const per = (f, list = live) => some(list.map(p => ({ k: p.id, name: p.name, project: p, leaves: f(p) }))).map(b => ({ ...b, sum: plural(b.leaves.length, 'item') }));
  const mail = v.mail?.items || [], demand = per(p => work(p.traction)), waits = per(p => projectBranches(p, v, ui).find(b => b.k === 'waiting')?.leaves || [], [...live, ...ideas]);
  const wait = waits.reduce((a, b) => a + b.leaves.length, 0) + ready.length;
  return {
    you: { name: 'You', about: 'You make every decision. Advice comes up to you, and nothing goes to a customer without your yes.', line: wait ? `${plural(wait, 'decision')} waiting` : 'Nothing waiting on you', hot: wait > 0,
      branches: some([{ k: 'changes', name: 'Changes to approve', hot: true, sum: plural(ready.length, 'change'), leaves: ready.map(c => ({ t: c.title, s: c.text })) }, ...waits.map(b => ({ ...b, hot: true })),
        { k: 'mail', name: 'Emails to read', sum: plural(mail.length, 'email'), leaves: mail.map(m => ({ t: m.name, s: m.subject || m.domain })) }]), empty: 'Nothing is waiting on you right now.' },
    claude: { name: 'Claude', about: 'Coordinates the work and brings the experts’ advice to you in the chat.', line: `Coordinates the experts. ${plural(live.reduce((a, p) => a + p.updates.filter(u => Date.now() - new Date(u.at) < DAY).length, 0), 'update')} in the last day`,
      branches: some([{ k: 'changes', name: 'Changes in progress', sum: plural(changes.length, 'change'), leaves: changes.map(c => ({ t: c.title, s: { ready: 'Waiting for your approval', testing: 'Being tested', declined: 'You said not yet', stuck: c.why }[c.state] || 'Approved' })) }, ...per(p => work(p.updates)).map(b => ({ ...b, live: recent(b.project) }))]), empty: 'No work has been recorded yet.' },
    customers: { name: 'Customers', about: 'They only get work you’ve approved.', line: demand.length ? plural(demand.reduce((a, b) => a + b.leaves.length, 0), 'sign') + ' of demand' : going.length ? `None yet. ${plural(going.length, 'email')} going out` : 'None yet',
      branches: some([{ k: 'emails', name: 'Emails going out', sum: plural(going.length, 'email'), leaves: going }, ...demand]), empty: 'No emails are waiting to go out, and nobody has shown interest yet.' },
    lab: { name: 'Practice lab', about: 'Where the experts practice on made-up faults, mostly with plain code.', line: plural(live.reduce((a, p) => a + scores(p).length, 0), 'score') + ' recorded', branches: per(scores), empty: 'No practice scores yet.' },
    library: { name: 'What SOMNIA knows', about: 'Every project’s research, decisions and status, kept in one place.', line: plural(live.reduce((a, p) => a + pages(p).length, 0), 'research page'), branches: per(pages), empty: 'No research pages yet.' },
    ideas: { name: 'Ideas', about: 'Not started. Each gets its own expert once you choose it.', branches: some([...ideas.map(p => ({ k: p.id, name: p.name, sum: 'Not started', leaves: [{ t: p.sections.Goal || p.next || 'No details yet' }, { t: 'Next: ' + (p.next || 'nothing set yet') }] })), { k: 'inbox', name: 'Saved ideas', sum: plural(v.inbox.length, 'idea'), leaves: v.inbox.map(i => ({ t: i.name })) }]), empty: 'No ideas are waiting.' },
  };
}

// ---- drawing ----
const SHOWN = 8;
export function mapPage(v, path, ui) {
  const { esc, inline, moon } = ui, [at, open, sub] = path;
  const live = v.projects.filter(p => !['idea', 'stopped'].includes(p.status)).sort((a, b) => (a.status === 'paused') - (b.status === 'paused') || b.updates.length - a.updates.length);
  const ideas = v.projects.filter(p => p.status === 'idea'), spots = places(v, live, ideas, ui);
  const project = at && live.find(p => p.id === at), spot = !project && Object.hasOwn(spots, at || '') && spots[at];
  const go = n => `data-a="map" data-n="${esc(n)}"`;
  const disc = (key, p) => `<i class="disc ${p ? '' : key}" style="view-transition-name:disc-${esc(key)}">${p ? moon(p.status) : ''}</i>`;
  const leaf = (l, from) => `<li class="leaf" data-from="${from}">${l.md ? `<div class="md">${ui.markdown(l.md)}</div>` : l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.t)}</a>` : `<span>${inline(l.t)}</span>`}${l.part >= 0 ? `<span class="track" aria-hidden="true"><i style="width:${l.part * 100}%;background:var(--moon)"></i></span>` : ''}${l.s ? `<small>${esc(l.s)}</small>` : ''}</li>`;
  const leaves = (b, from, more) => `<ul class="leaves">${b.leaves.slice(0, SHOWN).map(l => leaf(l, from)).join('')}${b.leaves.length > SHOWN ? `<li class="leaf more" data-from="${from}">${b.leaves.length - SHOWN} more${more ? ` <button class="linky" data-a="open" data-p="${esc(more)}">on the project page</button>` : ''}</li>` : ''}</ul>`;

  if (project || spot) {
    const branches = project ? projectBranches(project, v, ui) : spot.branches;
    const chosen = branches.find(b => b.k === open) || (open !== 'none' && ui.wide && (branches.find(b => b.hot) || branches[0]));
    const name = project ? project.name : spot.name, about = project ? project.sections.Goal || project.sections['Your idea'] || '' : spot.about;
    return `${top([[at, name]], ui)}<main class="map focus" style="--n:${branches.length}"><svg class="lines" aria-hidden="true"></svg>
<div class="center" id="m-top">${disc(at, project)}<h2 id="pt" tabindex="-1">${esc(name)}</h2><p class="soft">${esc(brief(about, 240))}</p>${project ? `<button class="btn" data-a="open" data-p="${esc(at)}">Open project page</button>` : at === 'you' && branches.length ? '<button class="btn" data-a="home">Answer on the dashboard</button>' : ''}</div>
${branches.map((b, i) => {
      const on = b === chosen, n = `${at}/${b.k}`, more = project ? at : b.project?.id;
      return `<button class="branch ${on ? 'on' : ''} ${b.hot ? 'hot' : ''} ${b.live ? 'live' : ''}" id="m-b${i}" style="--row:${i + 1}" data-from="m-top" ${go(on ? `${at}/none` : n)} aria-expanded="${on}"><b>${esc(b.name)}</b><small>${esc(b.sum || '')}</small></button>
${on ? `<div class="out">${b.leaves ? leaves(b, `m-b${i}`, more) : b.kids.map((k, j) => { const up = k.k === sub || !sub && !j && ui.wide; return `<button class="branch small ${up ? 'on' : ''}" id="m-k${j}" data-from="m-b${i}" ${go(up ? `${n}/none` : `${n}/${k.k}`)} aria-expanded="${up}"><b>${esc(k.name)}</b><small>${plural(k.leaves.length, 'item')}</small></button>${up ? leaves(k, `m-k${j}`) : ''}`; }).join('')}</div>` : ''}`;
    }).join('') || `<p class="soft">${esc(spot.empty)}</p>`}</main>`;
  }

  const node = (key, s, from, cls = '') => `<button class="node ${cls} ${s.hot ? 'hot' : ''}" id="m-${key}" ${from ? `data-from="${from}"` : ''} ${go(key)}>${disc(key)}<b>${esc(s.name)}</b><small>${esc(s.line || '')}</small></button>`;
  const planet = p => {
    const wait = projectBranches(p, v, ui).some(b => b.k === 'waiting'), last = p.updates[0];
    return `<button class="node planet ${recent(p) ? 'live' : ''} ${p.status === 'paused' ? 'rest' : ''}" id="m-${esc(p.id)}" data-from="m-claude" ${go(p.id)}>${disc(p.id, p)}<b>${esc(p.name)}</b>${p.know?.expert ? '<small class="has">Has its own expert</small>' : ''}${wait ? '<small class="flag">Needs you</small>' : ''}<span class="now">${esc(last ? brief(last.t, 95) : p.next || 'No work recorded yet')}</span><small>${last ? ago(last.at) : ''}${p.status === 'paused' ? `${last ? ', ' : ''}on hold` : ''}</small></button>`;
  };
  const count = ideas.length + v.inbox.length;
  return `${top([], ui)}<main class="map sky-map"><svg class="lines" aria-hidden="true"></svg><h2 id="pt" class="hide" tabindex="-1">Work map</h2>
<div class="tier one">${node('you', spots.you)}${node('customers', spots.customers, 'm-you', 'aside')}</div>
<p class="flow">Your decisions go down, and advice comes back up.</p>
<div class="tier">${node('claude', spots.claude, 'm-you')}</div>
<div class="tier planets">${live.map(planet).join('') || '<p class="soft">Start a project and its branch appears here.</p>'}${count ? `<button class="node planet rest" id="m-ideas" data-from="m-claude" ${go('ideas')}>${disc('ideas', { status: 'stopped' })}<b>${plural(count, 'idea')}</b><span class="now">Not started. Choose one to give it a branch.</span></button>` : ''}</div>
<ul class="maplegend"><li><i class="live"></i>Worked on in the last day</li><li><i></i>Quiet</li><li><i class="rest"></i>On hold or not started</li></ul>
<div class="ground">${ui.hills}<div class="tier">${node('lab', spots.lab)}${node('library', spots.library)}</div></div></main>`;
}
const top = (trail, { esc, back }) => `<nav class="switch" aria-label="Work map"><div class="wrap"><button class="btn go back" data-a="${trail.length ? 'map' : 'home'}" data-n="">${back}${trail.length ? 'Work map' : 'Dashboard'}</button><div class="chips trail">${trail.map(([, n]) => `<strong>${esc(n)}</strong>`).join('') || '<strong>Work map</strong>'}</div></div></nav>`;

// ---- branches between the nodes ----
export function drawLines(grow) {
  const map = document.querySelector('.map'), svg = map?.querySelector('.lines');
  if (!svg) return;
  const box = map.getBoundingClientRect(), wide = matchMedia('(min-width:860px)').matches, focus = map.classList.contains('focus');
  const spot = el => { const r = (el.querySelector('.disc') || el).getBoundingClientRect(), all = el.getBoundingClientRect(); return { l: r.left - box.left, r: r.right - box.left, t: r.top - box.top, b: r.bottom - box.top, x: (r.left + r.right) / 2 - box.left, y: (r.top + r.bottom) / 2 - box.top, end: all.right - box.left, foot: all.bottom - box.top }; };
  const out = [...map.querySelectorAll('[data-from]')].map(el => {
    const from = map.querySelector('#' + CSS.escape(el.dataset.from)), a = spot(from), b = spot(el), kind = ['live', 'rest', 'hot', 'on', 'aside'].filter(c => el.classList.contains(c)).join(' ');
    let d;
    if (el.classList.contains('aside') && wide) d = `M${a.r + 8},${b.y}H${b.l - 8}`;
    else if (!focus && wide) { const y = a.foot + 6, m = (y + b.t) / 2; d = `M${a.x},${y}C${a.x},${m} ${b.x},${m} ${b.x},${b.t - 8}`; }
    else if (focus && wide && !from.matches('.small')) { const x = a.end + (from.id === 'm-top' ? 0 : 6), m = (x + b.l) / 2; d = `M${from.id === 'm-top' ? a.r + 10 : x},${a.y}H${x}C${m},${a.y} ${m},${b.y} ${b.l - 8},${b.y}`; }
    else if (from.querySelector('.disc') && b.l < a.x) d = `M${a.x},${a.b + 8}V${b.t - 6}`;
    else { const x = (from.querySelector('.disc') ? a.x : a.l + 14), r = Math.min(16, Math.max(4, b.l - x - 6)), y = from.querySelector('.disc') ? (focus ? a.foot : a.b) + 6 : a.foot + 2; d = `M${x},${y}V${b.y - r}Q${x},${b.y} ${x + r},${b.y}H${b.l - 6}`; }
    return `<path class="${kind}" pathLength="1" d="${d}"/>`;
  });
  svg.innerHTML = out.join('');
  svg.classList.toggle('grow', !!grow);
}
