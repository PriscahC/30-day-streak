// 30-Day Streak web app. Static, no build step.
// Public activity lives in the public repo; money lives in a private repo (optional) or this device only.

const OWNER = 'PriscahC';
const REPO = 'PriscahC/30-day-streak';
const BRANCH = 'main';
const START = '2026-12-02';
const DAYS = 30;
const TZ = 'Africa/Nairobi';
const T = { contacts: 10, meetings: 1, booked: 2, aiLeads: 3 };
const MONTH = { contacts: 250, meetings: 30, apps: 4, aiLeads: 60 };
const SCORE_HEADER = 'date,day,contacts,meetings_booked,meetings_held,applications,ai_leads,ai_calls,ai_sales,tiktok,duolingo,score,status';
const MONEY_HEADER = 'date,api_kes,britam_income_kes,ai_income_kes,ad_spend_kes';

// ---------- settings ----------
const S = {
  get: (k, d = '') => localStorage.getItem('streak.' + k) ?? d,
  set: (k, v) => localStorage.setItem('streak.' + k, v),
};
const token = () => S.get('token').trim();
const privateRepo = () => S.get('privateRepo').trim();

// ---------- dates (always EAT) ----------
function eatParts(d = new Date()) {
  const o = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).forEach(p => (o[p.type] = p.value));
  return o;
}
const todayEAT = () => { const o = eatParts(); return `${o.year}-${o.month}-${o.day}`; };
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayNum = iso => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(START + 'T00:00:00Z')) / 864e5) + 1;
const defaultCheckinDate = () => (+eatParts().hour < 4 ? addDays(todayEAT(), -1) : todayEAT());
const fmtDate = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const kes = n => 'KES ' + Math.round(n).toLocaleString('en-KE');

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}

// ---------- GitHub API ----------
async function gh(path, opts = {}) {
  const headers = { Accept: 'application/vnd.github+json', ...(opts.headers || {}) };
  if (token()) headers.Authorization = 'Bearer ' + token();
  if (opts.body) headers['Content-Type'] = 'application/json';
  const res = await fetch('https://api.github.com' + path, { ...opts, headers, cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) {
    const err = new Error(res.status === 401 ? 'GitHub token is invalid or expired (check Settings).' :
      res.status === 403 ? 'GitHub refused: token lacks access, or rate limit hit. Check Settings.' :
      `GitHub error ${res.status}`);
    err.status = res.status; throw err;
  }
  return res.status === 204 ? {} : res.json();
}
const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), c => c.charCodeAt(0)));
async function readFile(repo, path) {
  const j = await gh(`/repos/${repo}/contents/${path}?ref=${BRANCH}`);
  return j ? b64dec(j.content) : null;
}
async function listDir(repo, path) {
  const j = await gh(`/repos/${repo}/contents/${path}?ref=${BRANCH}`);
  return Array.isArray(j) ? j : [];
}
// One atomic commit with several files (Git Data API). Retries if the branch moved.
async function commitFiles(repo, files, message) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = await gh(`/repos/${repo}/git/ref/heads/${BRANCH}`);
    if (!ref) throw new Error(`Repo ${repo} not found, or the token can't see it.`);
    const parent = await gh(`/repos/${repo}/git/commits/${ref.object.sha}`);
    const tree = await gh(`/repos/${repo}/git/trees`, { method: 'POST', body: JSON.stringify({
      base_tree: parent.tree.sha,
      tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
    }) });
    const commit = await gh(`/repos/${repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [ref.object.sha] }) });
    try {
      await gh(`/repos/${repo}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
      return commit;
    } catch (e) { if (e.status !== 422 || attempt === 2) throw e; }
  }
}

// ---------- CSV ----------
function parseCSV(text) {
  if (!text) return [];
  const [head, ...rows] = text.trim().split('\n');
  const keys = head.split(',');
  return rows.filter(Boolean).map(r => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
}
function upsertCSV(text, header, row, date) {
  const lines = (text && text.trim() ? text : header).trim().split('\n');
  const body = lines.slice(1).filter(l => l && !l.startsWith(date + ','));
  body.push(row); body.sort();
  return [lines[0], ...body].join('\n') + '\n';
}

// ---------- data ----------
const state = { scoreText: '', rows: [], byDate: {}, money: [], moneyText: '', moneySource: 'device', loaded: false, error: '' };

async function loadData() {
  state.error = '';
  try {
    state.scoreText = (await readFile(REPO, 'data/scorecard.csv')) || '';
  } catch (e) { state.error = e.message; }
  state.rows = parseCSV(state.scoreText).map(r => {
    const n = {}; for (const k in r) n[k] = (k === 'date' || k === 'status') ? r[k] : +r[k]; return n;
  });
  state.byDate = Object.fromEntries(state.rows.map(r => [r.date, r]));

  if (privateRepo() && token()) {
    try {
      state.moneyText = (await readFile(privateRepo(), 'money.csv')) || '';
      state.moneySource = 'private repo';
    } catch (e) { state.error = state.error || 'Private repo: ' + e.message; state.moneyText = ''; }
  } else {
    state.moneyText = S.get('money', '');
    state.moneySource = 'device';
  }
  state.money = parseCSV(state.moneyText).map(r => ({ date: r.date, api: +r.api_kes || 0, britam: +r.britam_income_kes || 0, ai: +r.ai_income_kes || 0, ads: +r.ad_spend_kes || 0 }));
  state.loaded = true;
}

const doneRows = () => state.rows.filter(r => r.status === 'done');
function totals() {
  const t = { contacts: 0, booked: 0, meetings: 0, apps: 0, aiLeads: 0, aiCalls: 0, aiSales: 0, tiktok: 0, duo: 0 };
  for (const r of doneRows()) {
    t.contacts += r.contacts; t.booked += r.meetings_booked; t.meetings += r.meetings_held; t.apps += r.applications;
    t.aiLeads += r.ai_leads; t.aiCalls += r.ai_calls; t.aiSales += r.ai_sales; t.tiktok += r.tiktok; t.duo += r.duolingo;
  }
  return t;
}
function streak() {
  let d = todayEAT();
  if (state.byDate[d]?.status !== 'done') d = addDays(d, -1); // today not logged yet doesn't break it
  let n = 0;
  while (state.byDate[d]?.status === 'done') { n++; d = addDays(d, -1); }
  return n;
}
function scoreOf(v) {
  return (v.contacts >= T.contacts) + (v.meetings >= T.meetings || v.booked >= T.booked) + (v.aiLeads >= T.aiLeads) + (v.tiktok ? 1 : 0) + (v.duo ? 1 : 0);
}

// ---------- manager (firm) ----------
function managerNotes() {
  const notes = [];
  const today = todayEAT(), hour = +eatParts().hour, d = Math.min(Math.max(dayNum(today), 1), DAYS);
  const t = totals(), done = doneRows();
  if (dayNum(today) < 1) return ['The sprint starts Dec 2. Load your prospect list now so Day 1 starts with calls, not admin.'];
  if (!state.byDate[today] || state.byDate[today].status !== 'done') {
    notes.push(hour >= 18 ? `It's ${eatParts().hour}:${eatParts().minute}. No check-in yet. Numbers before sleep.` : 'Today is open. 10 contacts before lunch, then meetings.');
  }
  const missed = state.rows.filter(r => r.status === 'missed').length;
  if (missed) notes.push(`${missed} missed check-in${missed > 1 ? 's' : ''} on the record. Don't add another.`);
  const expApps = Math.ceil(MONTH.apps * d / DAYS), expMeet = Math.round(MONTH.meetings * d / DAYS);
  if (d >= 5 && t.apps < expApps) notes.push(`Applications: ${t.apps} vs ${expApps} needed by now. Book needs-analysis meetings, not "follow-ups".`);
  if (d >= 3 && t.meetings < expMeet) notes.push(`Meetings held: ${t.meetings} vs ${expMeet} on pace. Every conversation should end with a date in the diary.`);
  if (done.length >= 2) {
    const avg = t.contacts / done.length;
    if (avg < T.contacts) notes.push(`You're averaging ${avg.toFixed(1)} contacts a day. Target is 10. That's the whole game.`);
  }
  const last3 = done.slice(-3);
  if (last3.length === 3 && last3.some(r => !r.tiktok)) notes.push('TikTok slipped in the last 3 days. It is your free lead engine, post daily.');
  if (last3.length === 3 && last3.some(r => !r.duolingo)) notes.push('Duolingo slipped. 30 minutes. No negotiation.');
  if (t.aiLeads >= 10 && t.aiSales === 0) notes.push(`${t.aiLeads} AI leads and zero sales. Get them on a call or into the free class, then pitch.`);
  if (notes.length <= 1 && done.length) notes.push('On pace. Don\'t get comfortable: ask for 3 referrals at every meeting.');
  return notes.slice(0, 4);
}

// ---------- chart: prospects contacted per day ----------
function contactsChart() {
  const W = 600, H = 190, pl = 26, pr = 6, pt = 14, pb = 22;
  const slot = (W - pl - pr) / DAYS, bw = Math.max(4, slot - 2);
  const vals = Array.from({ length: DAYS }, (_, i) => {
    const d = addDays(START, i), r = state.byDate[d];
    return { d, day: i + 1, v: r?.status === 'done' ? r.contacts : null, missed: r?.status === 'missed' };
  });
  const top = Math.ceil(Math.max(15, ...vals.map(x => x.v || 0)) / 5) * 5;
  const step = top <= 20 ? 5 : 10;
  const y = v => pt + (H - pt - pb) * (1 - v / top);
  const base = y(0);
  let g = '';
  for (let v = 0; v <= top; v += step) g += `<line class="gridline" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  let bars = '', hits = '';
  vals.forEach((x, i) => {
    const bx = pl + i * slot + (slot - bw) / 2;
    if (x.v) {
      const by = y(x.v), r = Math.min(4, bw / 2, base - by);
      bars += `<path class="bar${x.v < T.contacts ? ' dim' : ''}" d="M${bx},${base} V${by + r} Q${bx},${by} ${bx + r},${by} H${bx + bw - r} Q${bx + bw},${by} ${bx + bw},${by + r} V${base} Z"/>`;
    } else if (x.missed) {
      bars += `<rect class="missed" x="${bx}" y="${base - 3}" width="${bw}" height="3" rx="1.5"/>`;
    }
    hits += `<rect class="hit" data-i="${i}" x="${pl + i * slot}" y="${pt}" width="${slot}" height="${H - pt - pb}"/>`;
  });
  const ty = y(T.contacts);
  const xl = [1, 8, 15, 22, 30].map(dn => `<text class="axis" x="${pl + (dn - 1) * slot + slot / 2}" y="${H - 6}" text-anchor="middle">Day ${dn}</text>`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Prospects contacted per day, target 10">
    ${g}${bars}<line class="target" x1="${pl}" x2="${W - pr}" y1="${ty}" y2="${ty}"/>
    <text class="axis" x="${W - pr}" y="${ty - 5}" text-anchor="end">Target 10</text>${xl}${hits}</svg>`;
  return { svg, vals };
}
function wireChart(el, vals) {
  const tip = el.querySelector('.tip'), svg = el.querySelector('svg');
  const show = rect => {
    el.querySelectorAll('.hit.on').forEach(h => h.classList.remove('on')); rect.classList.add('on');
    const x = vals[+rect.dataset.i];
    const future = x.d > todayEAT();
    tip.textContent = `Day ${x.day} · ${fmtDate(x.d)} · ` + (x.v != null ? `${x.v} contacts` : x.missed ? 'Missed' : future ? 'Upcoming' : 'Not logged');
    const b = rect.getBoundingClientRect(), c = el.getBoundingClientRect();
    tip.style.left = Math.min(Math.max(b.left - c.left + b.width / 2, 70), c.width - 70) + 'px';
    tip.style.top = '8px'; tip.hidden = false;
  };
  svg.addEventListener('pointerover', e => e.target.classList.contains('hit') && show(e.target));
  svg.addEventListener('pointerdown', e => e.target.classList.contains('hit') && show(e.target));
  svg.addEventListener('pointerleave', () => { tip.hidden = true; el.querySelectorAll('.hit.on').forEach(h => h.classList.remove('on')); });
}

// ---------- views ----------
function tile(label, value, target, suffix = '') {
  const pct = target ? Math.min(100, Math.round(value / target * 100)) : 0;
  return `<div class="tile"><div class="label">${esc(label)}</div>
    <div class="value">${esc(value)}${suffix}${target ? ` <small>/ ${esc(target.toLocaleString ? target.toLocaleString('en-KE') : target)}</small>` : ''}</div>
    ${target ? `<div class="meter" role="meter" aria-valuenow="${value}" aria-valuemin="0" aria-valuemax="${target}"><div style="width:${pct}%"></div></div>` : ''}</div>`;
}
function paceRow(label, actual, expected) {
  const ok = actual >= expected;
  return `<div class="pace-row"><span>${esc(label)}: <strong>${actual}</strong> <span class="muted small">(pace: ${expected})</span></span>
    <span class="status ${ok ? 'good' : 'bad'}">${ok ? '✓ On pace' : '⚠ Behind'}</span></div>`;
}

function viewToday() {
  const today = todayEAT(), d = dayNum(today), t = totals();
  const dd = Math.min(Math.max(d, 1), DAYS);
  const logged = state.byDate[today]?.status === 'done';
  const notes = managerNotes();
  const m = state.money.reduce((a, r) => ({ api: a.api + r.api, income: a.income + r.britam + r.ai, britam: a.britam + r.britam, ai: a.ai + r.ai, ads: a.ads + r.ads }), { api: 0, income: 0, britam: 0, ai: 0, ads: 0 });
  const incomeT = +S.get('incomeTarget', 0), apiT = +S.get('apiTarget', 0);
  const { svg, vals } = contactsChart();

  $('#view').innerHTML = `
    ${state.error ? `<div class="card error">${esc(state.error)}</div>` : ''}
    <div class="card">
      <div class="eyebrow">${d < 1 ? 'Starts Dec 2' : d > DAYS ? 'Sprint complete' : `Day ${d} of ${DAYS}`}</div>
      <div class="month-bar" aria-hidden="true"><div style="width:${Math.min(100, Math.max(0, d) / DAYS * 100)}%"></div></div>
      <div style="margin-top:14px">${logged
        ? `<div class="status good">✓ Checked in today. Score ${state.byDate[today].score}/5</div>`
        : `<a class="cta" href="#checkin">Do tonight's check-in</a>`}</div>
    </div>

    <div class="card manager"><h2>Manager says</h2><ul>${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>

    <div class="card"><h2>Pace check</h2>
      ${paceRow('Britam applications', t.apps, Math.ceil(MONTH.apps * dd / DAYS))}
      ${paceRow('Meetings held', t.meetings, Math.round(MONTH.meetings * dd / DAYS))}
      ${paceRow('Prospects contacted', t.contacts, Math.round(MONTH.contacts * dd / DAYS))}
    </div>

    <div class="card"><h2>Month so far</h2><div class="tiles">
      ${tile('Prospects contacted', t.contacts, MONTH.contacts)}
      ${tile('Meetings held', t.meetings, MONTH.meetings)}
      ${tile('Applications', t.apps, MONTH.apps)}
      ${tile('AI leads', t.aiLeads, MONTH.aiLeads)}
      ${tile('TikTok days', t.tiktok, DAYS)}
      ${tile('Duolingo days', t.duo, DAYS)}
      ${tile('AI calls · sales', `${t.aiCalls} · ${t.aiSales}`)}
      ${tile('Meetings booked', t.booked)}
    </div></div>

    <div class="card"><h2>Money <span class="muted small">(private · ${esc(state.moneySource)})</span></h2><div class="tiles">
      ${tile('Total income', kes(m.income), 0)}
      ${tile('API submitted', kes(m.api), 0)}
      ${tile('Britam · AI', `${kes(m.britam)} · ${kes(m.ai)}`)}
      ${tile('Ad spend', kes(m.ads))}
    </div>
    ${incomeT || apiT ? `<div class="stack" style="margin-top:12px">
      ${incomeT ? `<div class="small">Income: ${Math.round(m.income / incomeT * 100)}% of ${kes(incomeT)}<div class="meter"><div style="width:${Math.min(100, m.income / incomeT * 100)}%"></div></div></div>` : ''}
      ${apiT ? `<div class="small">API: ${Math.round(m.api / apiT * 100)}% of ${kes(apiT)}<div class="meter"><div style="width:${Math.min(100, m.api / apiT * 100)}%"></div></div></div>` : ''}
    </div>` : `<p class="small muted">Set your income and API targets in <a href="#settings">Settings</a>.</p>`}
    </div>

    <div class="card"><h2>Prospects contacted per day</h2>
      <p class="small muted" style="margin:-6px 0 8px">Faded bars are below the target of 10. Tap a bar for details. Full table in History.</p>
      <div class="chart" id="chart">${svg}<div class="tip" hidden></div></div>
    </div>`;
  wireChart($('#chart'), vals);
}

function stepper(id, label, value) {
  return `<div class="field"><label for="${id}">${label}</label><div class="stepper">
    <button type="button" data-step="-1" data-for="${id}" aria-label="Decrease">−</button>
    <input type="number" id="${id}" name="${id}" min="0" inputmode="numeric" value="${value}">
    <button type="button" data-step="1" data-for="${id}" aria-label="Increase">+</button></div></div>`;
}
function moneyField(id, label, value) {
  return `<div class="field money"><label for="${id}">${label}</label><input type="number" id="${id}" name="${id}" min="0" inputmode="numeric" value="${value || ''}" placeholder="0"></div>`;
}
function toggle(id, label, on) {
  return `<div class="field"><span>${label}</span><div class="toggle" data-toggle="${id}">
    <button type="button" data-v="1" aria-pressed="${on ? 'true' : 'false'}">Yes</button>
    <button type="button" data-v="0" aria-pressed="${on ? 'false' : 'true'}">No</button></div></div>`;
}

async function viewCheckin(date) {
  date = date || defaultCheckinDate();
  if (!token()) {
    $('#view').innerHTML = `<div class="card"><h2>Connect GitHub first</h2><p>The check-in saves straight to your GitHub repo, so this device needs a token. It takes 2 minutes.</p><a class="cta" href="#settings">Go to Settings</a></div>`;
    return;
  }
  const r = state.byDate[date]?.status === 'done' ? state.byDate[date] : null;
  const mr = state.money.find(x => x.date === date) || {};
  let prev = {};
  if (r) {
    try {
      const log = await readFile(REPO, `logs/${date}.md`) || '';
      const g = re => (log.match(re)?.[1] || '').trim().replace(/^-$/, '');
      prev = { topic: g(/- TikTok: (?:✅|❌) ?(.*)/), win: g(/\*\*Win:\*\* (.*)/), blocker: g(/\*\*Blocker:\*\* (.*)/), t1: g(/^1\. (.*)$/m), t2: g(/^2\. (.*)$/m), t3: g(/^3\. (.*)$/m) };
    } catch { /* prefill is best-effort */ }
  }
  const v = (k, d = 0) => (r ? r[k] : d);

  $('#view').innerHTML = `
    <form id="ci" class="stack" autocomplete="off">
      <div class="card">
        <div class="field"><label for="date">Check-in for</label><input type="date" id="date" name="date" value="${date}" min="${START}" max="${todayEAT()}"></div>
        ${r ? `<p class="small muted">Already logged. Saving will update it.</p>` : ''}
        ${dayNum(date) >= 1 ? `<div class="eyebrow">Day ${dayNum(date)}</div>` : ''}
      </div>
      <div class="card"><fieldset><legend>💼 Britam</legend>
        ${stepper('contacts', 'Prospects contacted', v('contacts'))}
        ${stepper('booked', 'New meetings booked', v('meetings_booked'))}
        ${stepper('meetings', 'Needs-analysis meetings held', v('meetings_held'))}
        ${stepper('apps', 'Applications submitted', v('applications'))}
      </fieldset></div>
      <div class="card"><fieldset><legend>🤖 AI lessons</legend>
        ${stepper('aiLeads', 'New leads / DMs / inquiries', v('ai_leads'))}
        ${stepper('aiCalls', 'Discovery calls held', v('ai_calls'))}
        ${stepper('aiSales', 'Seats / clients sold', v('ai_sales'))}
      </fieldset></div>
      <div class="card"><fieldset><legend>🔥 Habits</legend>
        ${toggle('tiktok', 'TikTok posted', v('tiktok'))}
        <input class="wide" type="text" name="topic" placeholder="TikTok topic or link (optional)" value="${esc(prev.topic)}">
        ${toggle('duo', 'Duolingo Chinese 30 min', v('duolingo'))}
      </fieldset></div>
      <div class="card"><fieldset><legend>💰 Money</legend>
        <p class="private-note">Private. Saved to ${privateRepo() ? 'your private repo' : 'this device only'}, never to the public repo.</p>
        ${moneyField('api', 'API submitted (KES)', mr.api)}
        ${moneyField('britam', 'Britam commission received', mr.britam)}
        ${moneyField('ai', 'AI lessons income', mr.ai)}
        ${moneyField('ads', 'Ad spend', mr.ads)}
      </fieldset></div>
      <div class="card"><fieldset class="stack"><legend>📝 Reflection <span class="muted small">(public, no client names)</span></legend>
        <input class="wide" type="text" name="win" placeholder="Biggest win" value="${esc(prev.win)}">
        <input class="wide" type="text" name="blocker" placeholder="Biggest blocker" value="${esc(prev.blocker)}">
        <input class="wide" type="text" name="t1" placeholder="Tomorrow priority #1" value="${esc(prev.t1)}">
        <input class="wide" type="text" name="t2" placeholder="Tomorrow priority #2" value="${esc(prev.t2)}">
        <input class="wide" type="text" name="t3" placeholder="Tomorrow priority #3" value="${esc(prev.t3)}">
      </fieldset></div>
      <div class="score-preview" id="preview"></div>
      <button class="cta" type="submit" id="save">Save & commit</button>
    </form>`;

  const form = $('#ci');
  const read = () => {
    const f = new FormData(form), n = k => Math.max(0, parseInt(f.get(k), 10) || 0);
    const tg = id => form.querySelector(`[data-toggle="${id}"] [aria-pressed="true"]`)?.dataset.v === '1';
    return {
      date: f.get('date'), contacts: n('contacts'), booked: n('booked'), meetings: n('meetings'), apps: n('apps'),
      aiLeads: n('aiLeads'), aiCalls: n('aiCalls'), aiSales: n('aiSales'), tiktok: tg('tiktok'), duo: tg('duo'),
      topic: oneLine(f.get('topic')), api: n('api'), britam: n('britam'), ai: n('ai'), ads: n('ads'),
      win: oneLine(f.get('win')), blocker: oneLine(f.get('blocker')), t1: oneLine(f.get('t1')), t2: oneLine(f.get('t2')), t3: oneLine(f.get('t3')),
    };
  };
  const preview = () => { $('#preview').textContent = `Score: ${scoreOf(read())}/5`; };
  form.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.step) { const i = $('#' + b.dataset.for); i.value = Math.max(0, (parseInt(i.value, 10) || 0) + +b.dataset.step); }
    if (b.parentElement.dataset.toggle) b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    preview();
  });
  form.addEventListener('input', preview);
  $('#date').addEventListener('change', e => { if (e.target.value) viewCheckin(e.target.value); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const x = read();
    if (dayNum(x.date) < 1 || x.date > todayEAT()) return toast('Pick a date between Dec 2 and today.');
    const btn = $('#save'); btn.disabled = true; btn.textContent = 'Saving…';
    try { await saveCheckin(x); location.hash = '#saved'; }
    catch (err) { toast(err.message, 6000); btn.disabled = false; btn.textContent = 'Save & commit'; }
  });
  preview();
}

function buildLog(x, day, score) {
  const hit = (v, t) => (v >= t ? '✅' : '❌'), mark = b => (b ? '✅' : '❌');
  return `# Day ${day}: ${x.date}

**Score: ${score}/5**

## Britam
| Metric | Today | Target |
|---|---|---|
| Prospects contacted | ${x.contacts} | ${T.contacts} ${hit(x.contacts, T.contacts)} |
| Meetings booked | ${x.booked} | 2 |
| Meetings held | ${x.meetings} | ${T.meetings} ${hit(x.meetings, T.meetings)} |
| Applications submitted | ${x.apps} | 1/week |

## AI lessons
| Metric | Today | Target |
|---|---|---|
| New leads | ${x.aiLeads} | ${T.aiLeads} ${hit(x.aiLeads, T.aiLeads)} |
| Discovery calls | ${x.aiCalls} | - |
| Sales | ${x.aiSales} | - |

## Habits
- TikTok: ${mark(x.tiktok)} ${x.topic}
- Duolingo Chinese (30 min): ${mark(x.duo)}

## Reflection
- **Win:** ${x.win || '-'}
- **Blocker:** ${x.blocker || '-'}

## Tomorrow
1. ${x.t1 || '-'}
2. ${x.t2 || '-'}
3. ${x.t3 || '-'}
`;
}

async function saveCheckin(x) {
  const day = dayNum(x.date), score = scoreOf(x);
  // Re-read the scorecard right before writing so we never clobber a newer version.
  const current = (await readFile(REPO, 'data/scorecard.csv')) || '';
  const row = [x.date, day, x.contacts, x.booked, x.meetings, x.apps, x.aiLeads, x.aiCalls, x.aiSales, +x.tiktok, +x.duo, score, 'done'].join(',');
  await commitFiles(REPO, {
    [`logs/${x.date}.md`]: buildLog(x, day, score),
    'data/scorecard.csv': upsertCSV(current, SCORE_HEADER, row, x.date),
  }, `Day ${day} (${x.date}): score ${score}/5`);

  const mrow = [x.date, x.api, x.britam, x.ai, x.ads].join(',');
  if (privateRepo()) {
    const cur = (await readFile(privateRepo(), 'money.csv')) || '';
    await commitFiles(privateRepo(), { 'money.csv': upsertCSV(cur, MONEY_HEADER, mrow, x.date) }, `Money ${x.date}`);
  } else {
    S.set('money', upsertCSV(S.get('money', ''), MONEY_HEADER, mrow, x.date));
  }
  state.lastSaved = { day, score };
  await loadData();
}

function viewSaved() {
  const s = state.lastSaved;
  if (!s) { location.hash = '#today'; return; }
  const verdict = s.score === 5 ? 'Full score. That\'s the standard now, not the exception.'
    : s.score >= 3 ? 'Decent, not done. Fix the missing piece first thing tomorrow.'
    : 'Weak day. Tomorrow starts with 10 calls before anything else.';
  $('#view').innerHTML = `<div class="card" style="text-align:center">
    <div style="font-size:3rem" aria-hidden="true">🔥</div>
    <h2>Day ${s.day} committed: ${s.score}/5</h2>
    <p>${esc(verdict)}</p>
    <p class="small muted">Saved to GitHub. Your README updates within a minute.</p>
    <a class="cta" href="#today">Back to dashboard</a></div>`;
}

function mdToHtml(src) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const lines = src.split('\n'); let html = '', i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith('|')) {
      const rows = []; while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
      html += '<table><thead><tr>' + cells(rows[0]).map(c => `<th>${c}</th>`).join('') + '</tr></thead><tbody>' +
        rows.slice(2).map(r => '<tr>' + cells(r).map(c => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
      continue;
    }
    if (/^- /.test(l)) { html += '<ul>'; while (i < lines.length && /^- /.test(lines[i])) html += `<li>${inline(lines[i++].slice(2))}</li>`; html += '</ul>'; continue; }
    if (/^\d+\. /.test(l)) { html += '<ol>'; while (i < lines.length && /^\d+\. /.test(lines[i])) html += `<li>${inline(lines[i++].replace(/^\d+\. /, ''))}</li>`; html += '</ol>'; continue; }
    const h = l.match(/^(#{1,3}) (.*)/);
    if (h) html += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`;
    else if (l.trim()) html += `<p>${inline(l)}</p>`;
    i++;
  }
  return html;
}

function viewHistory() {
  const rows = [...state.rows].reverse();
  $('#view').innerHTML = rows.length ? rows.map(r => `
    <div class="card">
      <button class="day" data-date="${r.date}" aria-expanded="false">
        <div class="day-head"><strong>Day ${r.day} · ${fmtDate(r.date)}</strong>
          ${r.status === 'done' ? `<span class="status ${r.score >= 4 ? 'good' : r.score <= 2 ? 'bad' : ''}">${r.score >= 4 ? '✓' : r.score <= 2 ? '⚠' : '•'} ${r.score}/5</span>` : '<span class="status bad">✕ Missed</span>'}</div>
        ${r.status === 'done' ? `<div class="day-nums">${r.contacts} contacts · ${r.meetings_held} meetings · ${r.applications} apps · ${r.ai_leads} AI leads · TikTok ${r.tiktok ? '✅' : '❌'} · Duolingo ${r.duolingo ? '✅' : '❌'}</div>` : ''}
      </button>
      <div class="log" hidden></div>
    </div>`).join('') : '<div class="card">No check-ins yet. Tonight is Day 1.</div>';
  $('#view').addEventListener('click', async e => {
    const b = e.target.closest('.day'); if (!b) return;
    const box = b.nextElementSibling, open = b.getAttribute('aria-expanded') === 'true';
    b.setAttribute('aria-expanded', String(!open)); box.hidden = open;
    if (!open && !box.dataset.loaded) {
      box.textContent = 'Loading…';
      try { box.innerHTML = mdToHtml((await readFile(REPO, `logs/${b.dataset.date}.md`)) || 'No log file.'); box.dataset.loaded = '1'; }
      catch (err) { box.textContent = err.message; }
    }
  });
}

function viewSettings() {
  $('#view').innerHTML = `
    <form id="st" class="stack">
      <div class="card stack"><h2>GitHub connection</h2>
        <p class="small">Create a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">fine-grained token</a>:
          Repository access → <em>Only select repositories</em> → <strong>30-day-streak</strong> (and your private repo if you use one).
          Permissions → <strong>Contents: Read and write</strong>. Expiry: 60 days.</p>
        <label class="small" for="token">Token (stored only on this device)</label>
        <input class="wide" type="password" id="token" value="${esc(S.get('token'))}" placeholder="github_pat_…">
        <label class="small" for="privateRepo">Private repo for money (optional, e.g. ${OWNER}/30-day-streak-private)</label>
        <input class="wide" type="text" id="privateRepo" value="${esc(S.get('privateRepo'))}" placeholder="Leave empty to keep money on this device only">
      </div>
      <div class="card stack"><h2>Private targets</h2>
        <p class="small muted">Stored on this device only.</p>
        <div class="field money"><label for="incomeTarget">Month income target (KES)</label><input type="number" id="incomeTarget" inputmode="numeric" value="${esc(S.get('incomeTarget'))}"></div>
        <div class="field money"><label for="apiTarget">Month API target (KES)</label><input type="number" id="apiTarget" inputmode="numeric" value="${esc(S.get('apiTarget'))}"></div>
      </div>
      <button class="cta" type="submit">Save & test connection</button>
      <p id="st-msg" class="small"></p>
    </form>`;
  $('#st').addEventListener('submit', async e => {
    e.preventDefault();
    ['token', 'privateRepo', 'incomeTarget', 'apiTarget'].forEach(k => S.set(k, $('#' + k).value.trim()));
    const msg = $('#st-msg'); msg.className = 'small'; msg.textContent = 'Testing…';
    try {
      const repo = await gh(`/repos/${REPO}`);
      if (!repo?.permissions?.push) throw new Error('Token can read but not write to 30-day-streak. Give it Contents: Read and write.');
      if (privateRepo()) {
        const p = await gh(`/repos/${privateRepo()}`);
        if (!p) throw new Error(`Can't see ${privateRepo()}. Add it to the token's repositories.`);
        if (!p.private) throw new Error(`${privateRepo()} is PUBLIC. Money must go to a private repo.`);
        if (!p.permissions?.push) throw new Error(`Token can't write to ${privateRepo()}.`);
      }
      msg.className = 'small status good'; msg.textContent = '✓ Connected. You\'re ready to check in.';
      await loadData(); renderHeader();
    } catch (err) { msg.className = 'small error'; msg.textContent = '⚠ ' + err.message; }
  });
}

// ---------- shell ----------
function renderHeader() {
  const d = dayNum(todayEAT());
  $('#hdr-date').textContent = fmtDate(todayEAT()) + (d >= 1 && d <= DAYS ? ` · Day ${d}` : '');
  $('#hdr-streak').textContent = `🔥 ${streak()}`;
}
async function route() {
  const tab = (location.hash || '#today').slice(1);
  document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab || (tab === 'saved' && a.dataset.tab === 'checkin')));
  if (!state.loaded) { $('#view').innerHTML = '<div class="card muted">Loading…</div>'; await loadData(); renderHeader(); }
  const views = { today: viewToday, checkin: () => viewCheckin(), history: viewHistory, settings: viewSettings, saved: viewSaved };
  const view = $('#view').cloneNode(false); $('#view').replaceWith(view); // drop old listeners
  await (views[tab] || viewToday)();
  renderHeader();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();
