// The Rupee Magazine (RM Inbox) — feeds The Rupee Magazine studio through the GitHub REST API.
// The token lives only in this browser's localStorage and is sent only to api.github.com.
'use strict';
const $ = id => document.getElementById(id);
const API = 'https://api.github.com';
const APP_VERSION = '2026-12-30a';   // shown in More's footer: which build the phone is running
const K = { tok: 'rm.token', repo: 'rm.repo', branch: 'rm.branch', tab: 'rm.tab' };
const MAX_VIDEO = 90 * 1024 * 1024, MAX_SIDE = 2000, JPEG_Q = 0.85;

const store = {
  get: k => { try { return localStorage.getItem(k) || '' } catch { return '' } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch {} },
  del: k => { try { localStorage.removeItem(k) } catch {} },
};
// Claude accounts (editor 2026-11-27): main token = Account Google (first), B = Account Outlook
const ACCT = { main: 'Account Google', B: 'Account Outlook', A: 'Account A' };     // editor: Google first
const ACCT_ORDER = ['main', 'B', 'A'];
const cfg = () => ({ tok: store.get(K.tok), repo: store.get(K.repo) || 'Arcbha/Finance_Repo', branch: store.get(K.branch) || 'main' });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
// DD-MM-YYYY everywhere in the app (editor 2026-12-08: "Change DD-MM-YYYY format everywhere in the app"), in IST.
// A bare YYYY-MM-DD is a calendar day (no time zone shift); anything else is an instant shown on the IST calendar.
const DMY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' });
const dmy = v => {
  if (v == null || v === '') return '';
  const m = typeof v === 'string' && v.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const d = v instanceof Date ? v : new Date(v); if (isNaN(d)) return String(v);
  const p = Object.fromEntries(DMY.formatToParts(d).map(x => [x.type, x.value])); return `${p.day}-${p.month}-${p.year}` };
// a date-time string written by the studio ("2026-12-09 07:00", "2026-12-09T07:00") shown as "09-12-2026 07:00"
const dmyText = s => String(s ?? '').replace(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, '$3-$2-$1').replace(/(\d{4})T(\d{2}:\d{2})/, '$1 $2');
const slugify = s => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
const tagList = s => s.split(',').map(t => t.trim()).filter(Boolean);
const b64utf8 = s => btoa(unescape(encodeURIComponent(s)));
const utf8b64 = s => decodeURIComponent(escape(atob(s.replace(/\n/g, ''))));

function msg(id, kind, html) { const m = $(id); m.className = 'msg on ' + kind; m.innerHTML = html }
// tap twice to confirm: native confirm() pop-ups are silently blocked in some phone browsers and in-app web views,
// which made Remove look dead (editor, 2026-11-09). First tap arms the button for 4 s, second tap runs.
function armTap(btn, label) {
  if (btn.dataset.armed === '1') { clearTimeout(btn._t); return true }
  const old = btn.innerHTML; btn.dataset.armed = '1'; btn.innerHTML = label; btn.classList.add('armed');
  btn._t = setTimeout(() => { btn.dataset.armed = ''; btn.innerHTML = old; btn.classList.remove('armed') }, 4000);
  return false;
}
const show = id => { const m = $(id); if (m) m.scrollIntoView({ block: 'center' }) };
function clearMsg(id) { $(id).className = 'msg' }
function bar(id, frac) { const b = $(id); if (frac == null) { b.className = 'bar'; return } b.className = 'bar on'; b.firstChild.style.width = Math.round(frac * 100) + '%' }

// ---------- errors in plain words ----------
class GhError extends Error { constructor(status, text) { super(plain(status, text)); this.status = status } }
function plain(status, text) {
  const t = (text || '').toLowerCase();
  if (status === 0) return 'No connection to GitHub. Check your network and try again.';
  if (status === 401) return 'GitHub rejected the token. It may have expired or been revoked. Tap “Forget token” and paste a new one.';
  if (status === 403 && t.includes('rate limit')) return 'GitHub’s rate limit was hit. Wait a few minutes and try again.';
  if (status === 403) return 'The token is missing a permission. It needs Contents: Read and write and Actions: Read-only on Finance_Repo (github.com → Settings → Developer settings → Fine-grained tokens → this token → Repository access must include Finance_Repo).' + (text ? ` GitHub said: “${text}”` : '');
  if (status === 404) return 'Not found. Check the repository and branch names, and that the token includes Finance_Repo.';
  if (status === 409) return 'The repository is empty or the branch is missing.';
  if (status === 413 || t.includes('too large')) return 'The file is too large for GitHub (limit about 100 MB).';
  if (status === 422 && t.includes('update is not a fast forward')) return 'Someone else saved at the same moment.';
  if (status >= 500) return 'GitHub is having trouble right now (' + status + '). Try again in a minute.';
  return 'GitHub said: ' + (text || status);
}
async function api(path, opts = {}) {
  const { tok } = cfg();
  let r;
  try {
    r = await fetch(API + path, { cache: 'no-store', ...opts, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: 'Bearer ' + tok, ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
  } catch { throw new GhError(0) }
  if (r.status === 204) return null;
  const txt = await r.text();
  if (!r.ok) { let m = txt; try { m = JSON.parse(txt).message } catch {} throw new GhError(r.status, m) }
  return txt ? JSON.parse(txt) : null;
}
// blob upload via XHR so large files report progress
function postBlob(b64, onProgress) {
  const { tok, repo } = cfg();
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${API}/repos/${repo}/git/blobs`);
    x.setRequestHeader('Authorization', 'Bearer ' + tok);
    x.setRequestHeader('Accept', 'application/vnd.github+json');
    x.setRequestHeader('Content-Type', 'application/json');
    if (onProgress) x.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => { if (x.status >= 200 && x.status < 300) res(JSON.parse(x.responseText).sha); else { let m = x.responseText; try { m = JSON.parse(m).message } catch {} rej(new GhError(x.status, m)) } };
    x.onerror = () => rej(new GhError(0));
    x.send(JSON.stringify({ content: b64, encoding: 'base64' }));
  });
}

// ---------- one commit for many files (Git Data API: blobs → tree → commit → ref) ----------
// files: [{path, b64}] to add, [{path, del:true}] to remove
async function commitFiles(files, message, onProgress, rebuild) {
  const { repo, branch } = cfg();
  const total = files.reduce((n, f) => n + (f.b64 ? f.b64.length : 0), 0) || 1;
  let done = 0;
  const entries = [];
  for (const f of files) {
    if (f.del) { entries.push({ path: f.path, mode: '100644', type: 'blob', sha: null }); continue }
    if (f.sha) { entries.push({ path: f.path, mode: '100644', type: 'blob', sha: f.sha }); continue }
    const sha = await postBlob(f.b64, p => onProgress && onProgress(.9 * (done + p * f.b64.length) / total));
    done += f.b64.length;
    entries.push({ path: f.path, mode: '100644', type: 'blob', sha });
  }
  for (let attempt = 1; ; attempt++) {           // blobs are reused; only tree/commit/ref retry on a race
    try {
      const ref = await api(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      const head = await api(`/repos/${repo}/git/commits/${ref.object.sha}`);
      const extra = [];
      if (rebuild) for (const f of await rebuild(ref.object.sha)) extra.push({ path: f.path, mode: '100644', type: 'blob', sha: await postBlob(f.b64) });
      const tree = await api(`/repos/${repo}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: head.tree.sha, tree: [...entries, ...extra] }) });
      const commit = await api(`/repos/${repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [ref.object.sha] }) });
      await api(`/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false }) });
      onProgress && onProgress(1);
      return commit;
    } catch (e) {
      if (attempt < 4 && (e.status === 422 || e.status === 409)) { await new Promise(r => setTimeout(r, 600 * attempt)); continue }
      throw e;
    }
  }
}

// ---------- build requests + live bar (editor 2026-11-26) ----------
// A request is studio/schedule/build/<stem>.json → Finance_Repo's build-now Action (Claude account failover, queue, auto-retry
// after a usage limit). While it runs, engine/live_push.sh keeps live.json on the `live` branch: stage, agent, account.
const istStamp = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
function buildFile(slug, kind, note = '', extra = {}) {
  return { path: `studio/schedule/build/build-${istStamp()}-${slug}`.slice(0, 110) + '.json',
    b64: b64utf8(JSON.stringify({ slug, kind, note, action: 'build-now', ...extra, added: new Date().toISOString(), status: 'pending', by: 'rm-inbox' }, null, 2) + '\n') };
}
const KIND_WORD = { menu: 'Deep-dive menu', midday: 'Midday deep dive', evening: 'Evening deep dive', carousel: 'Carousel', poster: 'Poster', reel: 'Reel', premarket: 'Pre-market post', postmarket: 'Post-market post', revise: 'Fix', rate: 'Rating', resume: 'Answer', continue: 'Chat run, continued' };
let artStatusAt = 0;
function drawArtPrompt(st) {                       // editor 2026-11-27: "once artworks are all exhausted it can give a prompt at the header"
  const el = $('artPrompt'), off = (() => { try { return localStorage.getItem('rm.artPromptOff') === new Date().toDateString() } catch { return false } })();
  const show = st && (st.exhausted || sameStudioDay(st.missed?.date)) && !off;     // editor 2026-11-27: bookmarks are never re-used; say when none are left
  el.classList.toggle('hide', !show);
  const miss = sameStudioDay(st?.missed?.date) ? `The ${st.missed.slot === 'postmarket' ? 'post-market' : st.missed.slot === 'premarket' ? 'pre-market' : esc(st.missed.slot)} post on ${esc(fmtDate(st.missed.date))} had no unused bookmark, so its cover was drawn in code. ` : '';
  if (show) el.innerHTML = `<span>${miss}${!st.exhausted ? '' : st.pictures ? 'Every bookmark has been used.' : 'No bookmarks saved yet.'} <b>Add bookmarks</b></span><button type="button" aria-label="Hide for today">×</button>`;
}
let liveTimer = null, liveOpen = false, liveReq = {}, liveJobs = {}, liveBusy = false, chatJobs = [], chatScan = 0;
// Questions from chat sessions (editor 2026-11-26: "can a prompt come in the app to go and check the Claude app"): a chat run
// that stops for the editor (jobs.py block) pushes its job file to its own claude/* branch with where: "chat" + session_url.
// One GraphQL call (every 2 min) reads studio/jobs on the 12 most recently updated claude/* branches.
async function scanChatJobs() {
  const [o, n] = cfg().repo.split('/');
  const q = `query($o:String!,$n:String!){repository(owner:$o,name:$n){refs(refPrefix:"refs/heads/claude/",first:12,orderBy:{field:TAG_COMMIT_DATE,direction:DESC}){nodes{name target{... on Commit{committedDate file(path:"studio/jobs"){object{... on Tree{entries{name object{... on Blob{text}}}}}}}}}}}}`;
  const r = await api('/graphql', { method: 'POST', body: JSON.stringify({ query: q, variables: { o, n } }) });
  const out = [];
  for (const b of (((r.data || {}).repository || {}).refs || {}).nodes || []) {
    const t = b.target || {};
    if (!t.committedDate || Date.now() - Date.parse(t.committedDate) > 3 * 864e5) continue;
    for (const e of ((t.file || {}).object || {}).entries || []) {
      if (!e.name.endsWith('.json') || !e.object || !e.object.text) continue;
      try { const j = JSON.parse(e.object.text); if (j.status === 'blocked') out.push({ ...j, branch: b.name }) } catch {}
    }
  }
  return out;
}
const mins = iso => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
const dur = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
async function dirList(path) {
  const { repo, branch } = cfg();
  return api(`/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`).catch(e => { if (e.status === 404) return []; throw e });
}
function pollLive(ms) { clearTimeout(liveTimer); liveTimer = setTimeout(loadLive, ms) }
const sameStudioDay = value => !!value && dmy(value) === dmy(Date.now());
const freshLive = lv => Math.abs(Date.now() - Date.parse(lv?.updated)) < 300000;
const jobTime = j => j.m.updated || j.m.added || j.m.created;
function activity(requests, jobs, lv) {
  const rows = [], hist = [], blocked = [], older = [], seen = new Set();
  const live = new Map((freshLive(lv) ? lv.runs || [] : []).filter(r => r.status === 'running').map(r => [r.id + '.json', r]));
  const stamp = r => Date.parse(r.m.finished || r.m.added) || 0;
  const sorted = Object.entries(requests).filter(([,v]) => v.m).map(([name,{m}]) => ({name,m}))
    .sort((a,b) => (Date.parse(b.m.added) - Date.parse(a.m.added)) || b.name.localeCompare(a.name));
  for (const {name,m} of sorted) {
    const L = live.get(name);
    const st = L && ['pending','limited','running'].includes(m.status) ? 'running' : m.status || 'pending';
    if (!['running','pending','limited','done','failed'].includes(st)) continue;
    const r = {name,m,st,L}, key = m.kind === 'rate' ? name : m.slug || name;
    const recent = sameStudioDay(m.finished || m.added);
    const inactive = !L && (!recent || (st === 'running' && mins(m.added) > 180) || (st === 'done' && mins(m.finished || m.added) > 90));
    if (inactive || (seen.has(key) && !L) || (m.kind === 'rate' && st === 'done')) {
      if (Date.now() - stamp(r) < 7 * 86400000) hist.push(r);
    } else rows.push(r);
    seen.add(key);
  }
  for (const j of jobs.slice().sort((a,b) => (Date.parse(jobTime(b)) || 0) - (Date.parse(jobTime(a)) || 0))) {
    const related = rows.find(r => r.m.slug === j.m.id && r.m.kind !== 'rate');
    if (related && (related.L || (related.st !== 'failed' && stamp(related) > (Date.parse(jobTime(j)) || 0)))) continue;
    if (!sameStudioDay(jobTime(j))) { older.push(j); continue }
    if (related) rows.splice(rows.indexOf(related),1);
    blocked.push({...j, failure:related?.st === 'failed' ? related : null});
  }
  return {rows, hist, blocked, older};
}
async function syncLiveFiles(cache, files) {
  const current = new Set(files.map(f => f.name));
  for (const name of Object.keys(cache)) if (!current.has(name)) delete cache[name];
  const todo = files.filter(f => !cache[f.name]?.m || cache[f.name].sha !== f.sha);
  await Promise.all(Array.from({length: Math.min(4, todo.length)}, async () => {
    while (todo.length) {
      const f = todo.shift();
      cache[f.name] = {sha:f.sha, m:await jsonAt(f.path)};
    }
  }));
}
async function loadLive() {
  if (!cfg().tok || liveBusy) return; liveBusy = true;
  let next = 90000;
  try {
    const { repo } = cfg();
    const [lv, reqs, jobs] = await Promise.all([
      api(`/repos/${repo}/contents/live.json?ref=live`).then(r => JSON.parse(utf8b64(r.content))).catch(() => ({ runs: [] })),
      dirList('studio/schedule/build'), dirList('studio/jobs')]);
    const latest = reqs.filter(f => f.name.endsWith('.json')).sort((a,b) => b.name.localeCompare(a.name)).slice(0,25);
    await syncLiveFiles(liveReq, latest);
    await syncLiveFiles(liveJobs, jobs.filter(f => f.name.endsWith('.json') && f.name !== 'autoresume.json'));
    if (Date.now() - artStatusAt > 600000) { artStatusAt = Date.now(); jsonAt('studio/artwork/status.json').then(drawArtPrompt).catch(() => {}) }
    if (Date.now() - chatScan > 120000) { chatScan = Date.now(); chatJobs = await scanChatJobs().catch(() => chatJobs) }
    const mainJobs = Object.fromEntries(Object.values(liveJobs).filter(j => j.m).map(j => [j.m.id, j.m]));
    const blocked = Object.values(liveJobs).filter(j => j.m && j.m.status === 'blocked');
    for (const j of chatJobs) {                          // newest copy wins: skip when main has it as recent or newer
      const m = mainJobs[j.id];
      if (m && (m.updated || '') >= (j.updated || '')) continue;
      if (!blocked.some(x => x.m.id === j.id)) blocked.push({ m: j, chatOnly: true });
    }
    if (!cfg().tok) return;
    if (nowBrief && !sameStudioDay(nowBrief.b.date || nowBrief.path.split('/')[2])) {
      nowBrief = null; $('nowBrief').replaceChildren(); drawHistory(planPaths);
    }
    const view = activity(liveReq, blocked, lv), rows = view.rows;
    drawLive(rows, view.blocked, lv, view.hist, view.older);
    $('noteStatus').textContent = 'Today · ' + dmy(Date.now()) + ' IST';
    if (rows.some(r => ['running', 'pending'].includes(r.st))) next = 20000;
  } catch (e) {
    $('live').classList.add('hide'); $('bellN').classList.add('hide');
    $('noteStatus').textContent = 'Could not refresh. Saved activity may be out of date.';
  }
  finally { liveBusy = false }
  if (cfg().tok) pollLive(document.visibilityState === 'visible' ? next : 300000);
}
function drawLive(rows, blocked, lv, hist = [], older = []) {
  const by = s => rows.filter(r => r.st === s);
  const run = by('running'), wait = by('pending'), lim = by('limited'), bad = by('failed'), done = by('done');
  const any = rows.length + blocked.length - done.length;
  $('live').classList.toggle('hide', !any);
  const nBadge = blocked.length + lim.length + bad.length;          // what wants a look: needs you · paused · failed
  $('bell').classList.remove('hide'); $('bellN').textContent = nBadge; $('bellN').classList.toggle('hide', !nBadge);
  $('bell').setAttribute('aria-label', nBadge ? 'Notifications, ' + nBadge + ' need attention' : 'Notifications');
  if (!any) $('liveSum').textContent = '';
  const lead = run[0], dot = run.length ? 'run' : blocked.length || lim.length || wait.length ? 'wait' : bad.length ? 'err' : 'ok';
  const what = r => `${esc(r.m.slug)}${r.L && r.L.agent ? ` · ${esc(r.L.agent)}` : ''}${r.L && r.L.stage ? ` · ${esc(r.L.stage)}` : ''}${r.L && r.L.progress ? ` ${esc(r.L.progress)}` : ''}`;
  const sum = !any ? '' : lead ? `<b>Building</b> <span>${what(lead)} · ${dur(mins((lead.L && lead.L.started) || lead.m.added))}</span>`
    : blocked.length ? `<b>Needs you</b> <span>${blocked[0].chatOnly ? 'check the Claude app · ' : ''}${esc(blocked[0].m.id)}</span>`
    : lim.length ? `<b>Paused</b> <span>usage limit — continues by itself</span>`
    : wait.length ? `<b>Starting</b> <span>${esc(wait[0].m.slug)}</span>`
    : bad.length ? `<b>Failed</b> <span>${esc(bad[0].m.slug)}</span>` : `<b>Ready</b> <span>${esc(done[0].m.slug)} — in Studio</span>`;
  const more = any - 1;
  if (any) $('liveSum').innerHTML = `<span class="dot ${dot}"></span><span class="t">${sum}${more > 0 ? ` <span>· +${more} more</span>` : ''}</span><span class="chev">›</span>`;
  const title = r => `${esc(KIND_WORD[r.m.kind] || r.m.kind)} · ${esc(r.m.slug)}`;
  const row = (d, h, sub, extra = '', at = '') => `<div class="lrow"><span class="dot ${d}"></span><div class="b"><div class="h">${h}</div>${sub ? `<div class="d">${sub}</div>` : ''}${at ? `<div class="tm">${esc(whenIST(at))}</div>` : ''}${extra}</div></div>`;
  const out = [], sec = t => out.push(`<div class="nsec">${t}</div>`);
  if (blocked.length) sec('Needs you');
  const retry = r => `<button class="btn ghost small" data-retry="${esc(r.name)}">Retry</button>`;
  const reason = (message, log = '') => {
    const raw = String(message || 'Waiting for input');
    const short = /seedream.*403/is.test(raw) ? 'Seedream denied access. Check model activation before retrying.'
      : /failed to refresh token|refresh token was already used/i.test(raw) ? 'Codex needs a new sign-in before retrying.'
      : raw.length > 130 ? raw.slice(0,127)+'…' : raw;
    const extra = [short !== raw ? raw : '',log].filter(Boolean).join(' · ');
    return esc(short)+(extra ? `<details class="log"><summary>Technical details</summary>${esc(extra)}</details>` : '');
  };
  const openQuestions = new Set([...$('liveList').querySelectorAll('details.reply[open]')].map(x => x.dataset.job));
  const question = j => {
    const open = `<a class="btn ${j.chatOnly ? 'primary' : 'ghost'} small" href="${esc(j.m.session_url || 'https://claude.ai/code')}" target="_blank" rel="noopener">Open the chat ↗</a>`;
    const questionOpen = openQuestions.has(j.m.id);
    return (j.chatOnly
      ? row('wait', `Needs you in the Claude app · ${esc(j.m.id)}`, `${esc(j.m.blocked || 'waiting on you')}<br>This run is in a Claude chat — answer it there.`, `<div class="row2">${open}</div>`)
      : row('wait', `${esc(j.m.id)}`, reason(j.m.blocked,j.failure?.m.error),
        `<details class="reply" data-job="${esc(j.m.id)}"${questionOpen?' open':''}><summary>Review &amp; respond</summary>${j.failure ? retry(j.failure) : ''}<details class="ctx" data-ctx="${esc(j.m.id)}" data-ctxpath="${esc(j.m.context || '')}"><summary>See what it picked</summary><div class="ctxb">Loading…</div></details><div class="row2"><input placeholder="Your answer" data-ans-in="${esc(j.m.id)}"><button class="btn primary small" data-ans="${esc(j.m.id)}">Send</button>${j.m.where === 'chat' && j.m.session_url ? open : ''}</div></details>`, jobTime(j)));
  }
  out.push(...blocked.map(question));
  if (!any && !done.length) out.push('<div class="nempty">You’re all caught up for today.</div>');
  if (run.length || wait.length) sec('Building');
  for (const r of run) {
    const L = r.L || {};
    out.push(row('run', title(r),
      `${L.agent ? `<b>${esc(L.agent)}</b> · ` : ''}${esc(L.stage || 'starting')}${L.progress ? ' ' + esc(L.progress) : ''} · ${dur(mins(L.started || r.m.added))}${L.account ? ` · ${esc(ACCT[L.account] || 'account ' + L.account)}` : ''}${mins(lv.updated) > 3 ? ` · no update for ${dur(mins(lv.updated))}` : ''}`,
      (L.trail || []).length ? `<div class="trail">${L.trail.slice(-5).map((t, i, a) => i === a.length - 1 ? `<b>${esc(t)}</b>` : esc(t)).join(' → ')}</div>` : ''));
  }
  for (const r of wait) out.push(row('wait', title(r), 'waiting for GitHub to start it', '', r.m.added));
  if (lim.length) sec('Paused');
  for (const r of lim) out.push(row('wait', title(r), esc(r.m.error || 'paused at a usage limit — continues by itself'), '', r.m.finished || r.m.added));
  if (bad.length) sec('Failed');
  for (const r of bad) out.push(row('err', title(r), reason(r.m.error || 'failed'),
    `<div class="row2"><button class="btn ghost small" data-retry="${esc(r.name)}">Retry</button></div>`, r.m.finished || r.m.added));
  if (done.length) sec('Ready');
  for (const r of done) out.push(row('ok', title(r), `ready${r.m.verdict ? ' · ' + esc(r.m.verdict.slice(0, 80)) : ''} — open Studio`, '', r.m.finished));
  const archive = (id,label,content) => '<details class="archive" id="'+id+'"'+($(id)?.open?' open':'')+'><summary>'+label+'</summary>'+content+'</details>';
  if (older.length) out.push(archive('olderQuestions','Older questions ('+older.length+')',older.map(question).join('')));
  if (hist.length) out.push(archive('olderActivity','Recent history ('+hist.length+')',histHtml(hist)));
  const keep = {}; $('liveList').querySelectorAll('details.ctx[open]').forEach(x => keep[x.dataset.ctx] = 1);
  // never wipe an answer being typed (editor 2026-12-01: typed "Build it", sent, nothing happened — the 20 s redraw had emptied the box)
  const typed = {}; $('liveList').querySelectorAll('[data-ans-in]').forEach(x => { if (x.value) typed[x.dataset.ansIn] = x.value });
  const act = document.activeElement;
  if (act && act.matches && act.matches('#liveList [data-ans-in]')) return;      // typing right now: redraw on the next poll
  const openLogs = new Set([...$('liveList').querySelectorAll('details.log[open]')].map(el => el.closest('.b').querySelector('.h').textContent));
  $('liveList').innerHTML = out.join('');
  $('liveList').querySelectorAll('details.log').forEach(el => { el.open = openLogs.has(dmyText(el.closest('.b').querySelector('.h').textContent)) });
  $('liveList').querySelectorAll('[data-ans-in]').forEach(x => { if (typed[x.dataset.ansIn]) x.value = typed[x.dataset.ansIn] });
  $('liveList').querySelectorAll('details.ctx').forEach(x => { if (keep[x.dataset.ctx]) { x.open = true; loadCtx(x) } });
}
$('artPrompt').addEventListener('click', e => {
  if (e.target.closest('button')) { try { localStorage.setItem('rm.artPromptOff', new Date().toDateString()) } catch {} $('artPrompt').classList.add('hide'); return }
  store.set('rm.sub.saved', 'bookmarks'); showTab('saved'); window.scrollTo({ top: 0 });
});
// the Notifications page (editor 2026-12-01): the bell (every tab) or a tap on the live bar opens it
function histHtml(hist) {
  if (!hist.length) return '';
  const W = { running: ['wait','Last reported running'], pending: ['wait','Last reported queued'], done: ['ok', 'ready'], failed: ['err', 'failed'], limited: ['wait', 'paused'], retry: ['wait', 'retrying'] };
  return hist.sort((a, b) => (b.m.finished || b.m.added || '').localeCompare(a.m.finished || a.m.added || '')).map(r => {
    const [d, w] = W[r.st] || ['wait', r.st];
    return `<div class="lrow"><span class="dot ${d}"></span><div class="b"><div class="h">${esc(KIND_WORD[r.m.kind] || r.m.kind)} · ${esc(r.m.slug)}</div><div class="d">${esc(w)}${r.st === 'failed' && r.m.error ? ' — ' + esc(r.m.error.slice(0, 160)) : r.m.verdict ? ' · ' + esc(r.m.verdict.slice(0, 80)) : ''}</div><div class="tm">${esc(whenIST(r.m.finished || r.m.added))}</div></div></div>` }).join('');
}
// what a blocked run has drafted, shown under its question (editor 2026-12-01: "the post which is asking my input — where do I see
// the news selected"): the job's `context` file, else the pre/post-market picks (news/inbox/<id>/picks.md) or the deep-dive menu
const ctxCache = {};
const mdLite = t => esc(t).split('\n').map(l => /^#+\s/.test(l) ? `<b>${l.replace(/^#+\s*/, '')}</b>` : /^\d+\.\s|^- /.test(l) ? `<div class="ci">${l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</div>` : l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')).join('<br>').replace(/(<\/div>)<br>/g, '$1');
async function loadCtx(el) {
  const id = el.dataset.ctx, box = el.querySelector('.ctxb');
  if (ctxCache[id]) { box.innerHTML = ctxCache[id]; return }
  const dm = id.match(/^(midday|evening)-(\d{4}-\d{2}-\d{2})/);
  const tries = [el.dataset.ctxpath, `news/inbox/${id}/picks.md`, dm && `news/deepdive/${dm[2]}/${dm[1]}.json`, `studio/carousels/${id}/notes.md`].filter(Boolean);
  for (const p of tries) {
    try { const t = await fileText(p);
      box.innerHTML = ctxCache[id] = (p.endsWith('.json') ? (() => { const j = JSON.parse(t); return (j.candidates || []).map((c, i) => `<div class="ci">${i + 1}. <b>${esc(c.title || c.subject || '')}</b> — ${esc(c.why || c.angle || '')}</div>`).join('') || mdLite(t.slice(0, 3000)) })() : mdLite(t.slice(0, 6000)));
      return } catch {}
  }
  box.textContent = 'Nothing drafted yet for this run.';
}
document.addEventListener('toggle', e => { if (e.target.matches && e.target.matches('details.ctx') && e.target.open) loadCtx(e.target) }, true);
function openNotes() { liveOpen = true; $('noteSheet').classList.remove('hide'); document.body.style.overflow = 'hidden'; pollLive(300) }
document.addEventListener('keydown',e=>{ if(liveOpen && e.key==='Escape') closeNotes() });
function closeNotes() { liveOpen = false; $('noteSheet').classList.add('hide'); document.body.style.overflow = '' }
$('liveSum').onclick = openNotes; $('bell').onclick = openNotes; $('noteClose').onclick = closeNotes;
$('liveList').addEventListener('click', async e => {
  const ans = e.target.closest('[data-ans]'), rt = e.target.closest('[data-retry]');
  if (ans) {
    const id = ans.dataset.ans, inp = $('liveList').querySelector(`[data-ans-in="${CSS.escape(id)}"]`), v = inp ? inp.value.trim() : '';
    const say = (t, bad) => { let n = ans.closest('.b').querySelector('.ansmsg'); if (!n) { n = document.createElement('div'); n.className = 'ansmsg'; ans.closest('.row2').after(n) } n.textContent = t; n.classList.toggle('bad', !!bad) };
    if (!v) { say('Type your answer first.', true); if (inp) inp.focus(); return }
    ans.disabled = true; ans.textContent = 'Sending…';
    try { await commitFiles([buildFile(id, 'resume', v, { action: 'answer-studio' })], `rm-inbox: answer for ${id}`); ans.textContent = 'Sent'; inp.value = ''; inp.blur();
      say('Sent — the run picks it up and continues (it shows under Building). If every Claude account is at its limit it starts after the reset.'); pollLive(2500) }
    catch (err) { ans.disabled = false; ans.textContent = 'Send'; say('Not sent: ' + err.message + ' — tap Send again.', true) }
  }
  if (rt) {
    const m = (liveReq[rt.dataset.retry] || {}).m; if (!m) return;
    rt.disabled = true;
    try { await commitFiles([buildFile(m.slug, m.kind, m.note || '', { ...(m.item ? { item: m.item } : {}), action: 'retry-build', retry_of: rt.dataset.retry })], `rm-inbox: retry ${m.slug}`); rt.textContent = 'Queued'; pollLive(2500) }
    catch (err) { rt.disabled = false; rt.textContent = 'Retry failed — tap again' }
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) { pollLive(300); if (cfg().tok && store.get(K.tab)==='studio' && subOf('studio')==='analytics') loadAnalytics(true) } });

// ---------- Edit sheet: change a carousel slide inside the app (editor 2026-11-26: "can this be prompted inside the app rather
// than leaving the app to Claude … same goes for colour and all other changes") ----------
// Words are the slide's own text fields from carousel.json (applied verbatim); an area is a box drawn on the slide (0–1 coords)
// + an action; colour is a mood for the colorist or an exact colour the editor picks (recorded as the editor's palette, so the
// colour gate holds). Everything goes in ONE revise request: studio/schedule/build/<stem>.json "edits" + the marked-up slide
// PNGs next to it. The caption is saved straight away (no rebuild).
const TEXT_KEYS = ['kicker', 'title', 'headline', 'subtitle', 'body', 'line', 'cta', 'label', 'caption_line', 'note'];
const LIST_KEYS = ['copy', 'lines', 'points', 'bullets'];
const AREA_ACTS = [['move', 'Move it'], ['bigger', 'Bigger'], ['smaller', 'Smaller'], ['crop', 'Crop to this'], ['remove', 'Remove'], ['replace', 'Replace picture'], ['fix', 'Fix this']];
const MOODS = ['Warmer', 'Cooler', 'Darker', 'Lighter', 'More contrast', 'Softer', 'Different accent'];
let ed = null;   // {ci, c, spec, specPath, i, slides: {n: {text: {}, areas: [], mood: Set, hex, pic}}, box}
function slideText(sl) {
  const out = [];
  for (const k of TEXT_KEYS) if (typeof sl[k] === 'string' && sl[k].trim()) out.push({ field: k, old: sl[k] });
  for (const k of LIST_KEYS) if (Array.isArray(sl[k])) sl[k].forEach((v, j) => { if (typeof v === 'string' && v.trim()) out.push({ field: `${k}[${j}]`, old: v }) });
  return out;
}
const edSlide = n => (ed.slides[n] = ed.slides[n] || { text: {}, areas: [], mood: new Set(), hex: '', pic: null, note: '' });
const edCount = () => Object.values(ed.slides).reduce((t, s) => t + Object.keys(s.text).length + s.areas.length + s.mood.size + (s.hex ? 1 : 0) + (s.pic ? 1 : 0) + (s.note ? 1 : 0), 0) + (ed.note ? 1 : 0);
async function openEditor(ci) {
  const c = cars[ci];
  ed = { ci, c, spec: null, specPath: '', i: 0, slides: {}, box: null, note: '' };
  $('edSheet').classList.remove('hide'); document.body.style.overflow = 'hidden';
  $('edTitle').textContent = c.title || c.slug; clearMsg('edMsg');
  for (const p of [`studio/carousels/${c.slug}/carousel.json`, `studio/posters/${c.slug}/poster.json`]) {
    const j = await jsonAt(p); if (j) { ed.spec = j; ed.specPath = p; break }
  }
  $('edCap').value = c.caption || (ed.spec && ed.spec.caption) || '';
  edDraw();
}
function closeEditor() { $('edSheet').classList.add('hide'); document.body.style.overflow = ''; ed = null }
function edDraw() {
  const c = ed.c, n = ed.i, s = edSlide(n), sl = (ed.spec && (ed.spec.slides || [ed.spec])[n]) || {};
  $('edStrip').innerHTML = c.slides.map((x, i) => `<button type="button" class="edth${i === n ? ' on' : ''}${ed.slides[i] && edCountOf(i) ? ' has' : ''}" data-edi="${i}" style="background-image:url(${carImgs[c.slug + '/' + i] || ''})">${i + 1}</button>`).join('');
  $('edCnt').textContent = `${n + 1} / ${c.slides.length}`; $('edPrev').disabled = n <= 0; $('edNext').disabled = n >= c.slides.length - 1; $('edNav').classList.toggle('hide', c.slides.length < 2);
  $('edImg').src = carImgs[c.slug + '/' + n] || '';
  if (!carImgs[c.slug + '/' + n]) { const x = c.slides[n]; rawFile(x.type === 'video' ? x.poster : x.src, 'image/jpeg').then(b => { carImgs[c.slug + '/' + n] = URL.createObjectURL(b); if (ed && ed.i === n) $('edImg').src = carImgs[c.slug + '/' + n] }).catch(() => {}) }
  edBoxes();
  const words = slideText(sl);
  $('edWords').innerHTML = words.map(w => `<label>${esc(w.field.replace(/\[(\d+)\]/, (_, k) => ' ' + (+k + 1)))}</label><textarea class="edw" data-field="${esc(w.field)}" rows="2">${esc(s.text[w.field] ? s.text[w.field].new : w.old)}</textarea>`).join('')
    || '<p class="hint" style="margin:0">This slide’s words are part of its picture — mark the text on the slide and choose “Fix this”, then say the new words below.</p>';
  $('edWords').querySelectorAll('.edw').forEach(t => t.oninput = () => {
    const w = words.find(x => x.field === t.dataset.field), v = t.value;
    if (v.trim() === w.old.trim()) delete s.text[w.field]; else s.text[w.field] = { field: w.field, old: w.old, new: v };
    edSummary();
  });
  $('edMoods').innerHTML = MOODS.map(m => `<button type="button" class="tag${s.mood.has(m) ? ' on' : ''}" data-mood="${esc(m)}">${esc(m)}</button>`).join('');
  $('edMoods').querySelectorAll('[data-mood]').forEach(b => b.onclick = () => { const m = b.dataset.mood; s.mood.has(m) ? s.mood.delete(m) : s.mood.add(m); edDraw() });
  $('edHexOn').checked = !!s.hex; $('edHex').value = s.hex || '#888888'; $('edHex').disabled = !s.hex;
  $('edSlideNote').value = s.note || '';
  $('edPicName').textContent = s.pic ? s.pic.file.name : '';
  edSummary();
}
const edCountOf = i => { const s = ed.slides[i]; return s ? Object.keys(s.text).length + s.areas.length + s.mood.size + (s.hex ? 1 : 0) + (s.pic ? 1 : 0) + (s.note ? 1 : 0) : 0 };
function edBoxes() {
  const s = edSlide(ed.i);
  $('edMarks').innerHTML = s.areas.map((a, k) => `<div class="edbox" style="left:${a.box[0] * 100}%;top:${a.box[1] * 100}%;width:${a.box[2] * 100}%;height:${a.box[3] * 100}%"><span>${k + 1}</span></div>`).join('')
    + (ed.box ? `<div class="edbox new" style="left:${ed.box[0] * 100}%;top:${ed.box[1] * 100}%;width:${ed.box[2] * 100}%;height:${ed.box[3] * 100}%"></div>` : '');
  $('edActs').classList.toggle('hide', !ed.box);
  $('edAreas').innerHTML = s.areas.map((a, k) => `<div class="edarea"><b>${k + 1}</b> ${esc(AREA_ACTS.find(x => x[0] === a.action)[1])}${a.note ? ' — ' + esc(a.note) : ''}<button type="button" data-adel="${k}">×</button></div>`).join('');
  $('edAreas').querySelectorAll('[data-adel]').forEach(b => b.onclick = () => { s.areas.splice(+b.dataset.adel, 1); edBoxes(); edSummary() });
}
function edSummary() {
  const n = edCount();
  $('edSend').disabled = !n; $('edSend').textContent = n ? `Send ${n} change${n > 1 ? 's' : ''} & rebuild` : 'Send changes & rebuild';
  document.querySelectorAll('#edStrip .edth').forEach(b => b.classList.toggle('has', !!edCountOf(+b.dataset.edi)));
}
// draw a box on the slide (touch or mouse)
(() => {
  const wrap = () => $('edStage');
  let start = null;
  const pt = e => { const r = wrap().getBoundingClientRect(), t = e.touches ? e.touches[0] : e; return [Math.min(1, Math.max(0, (t.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (t.clientY - r.top) / r.height))] };
  const down = e => { if (!ed) return; e.preventDefault(); start = pt(e); ed.box = [start[0], start[1], 0, 0]; edBoxes() };
  const move = e => { if (!start || !ed) return; e.preventDefault(); const p = pt(e); ed.box = [Math.min(start[0], p[0]), Math.min(start[1], p[1]), Math.abs(p[0] - start[0]), Math.abs(p[1] - start[1])]; edBoxes() };
  const up = () => { if (!start || !ed) return; start = null; if (ed.box && (ed.box[2] < .03 || ed.box[3] < .03)) { ed.box = [Math.max(0, ed.box[0] - .08), Math.max(0, ed.box[1] - .06), .16, .12] } edBoxes(); $('edActNote').focus() };
  document.addEventListener('DOMContentLoaded', () => {});
  const st = document.getElementById('edStage');
  st.addEventListener('touchstart', down, { passive: false }); st.addEventListener('touchmove', move, { passive: false }); st.addEventListener('touchend', up);
  st.addEventListener('mousedown', down); window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
})();
$('edActBtns').innerHTML = AREA_ACTS.map(([k, l]) => `<button type="button" class="tag" data-act="${k}">${l}</button>`).join('');
$('edActBtns').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b || !ed || !ed.box) return;
  const s = edSlide(ed.i);
  s.areas.push({ box: ed.box.map(v => +v.toFixed(3)), action: b.dataset.act, note: $('edActNote').value.trim() });
  if (b.dataset.act === 'replace') $('edPic').click();
  ed.box = null; $('edActNote').value = ''; edBoxes(); edSummary();
});
$('edStrip').addEventListener('click', e => { const b = e.target.closest('[data-edi]'); if (b && ed) { ed.i = +b.dataset.edi; ed.box = null; edDraw() } });
$('edHexOn').onchange = () => { const s = edSlide(ed.i); s.hex = $('edHexOn').checked ? $('edHex').value : ''; $('edHex').disabled = !s.hex; edSummary() };
$('edHex').oninput = () => { const s = edSlide(ed.i); if ($('edHexOn').checked) s.hex = $('edHex').value; edSummary() };
$('edSlideNote').oninput = () => { edSlide(ed.i).note = $('edSlideNote').value.trim(); edSummary() };
$('edNote').oninput = () => { ed.note = $('edNote').value.trim(); edSummary() };
$('edPicBtn').onclick = () => $('edPic').click();
$('edPic').onchange = () => { const f = $('edPic').files[0]; if (f && ed) { edSlide(ed.i).pic = { file: f }; $('edPicName').textContent = f.name; edSummary() } $('edPic').value = '' };
$('edClose').onclick = () => { if (ed && edCount() && !armTap($('edClose'), 'Discard?')) return; closeEditor() };
$('edCapSave').onclick = async () => {
  if (!ed) return;
  const cap = $('edCap').value, btn = $('edCapSave'), c = ed.c; btn.disabled = true;
  try {
    const { repo } = cfg();
    await commitFiles([], `rm-inbox: caption for ${c.slug}`, null, async head => {
      const out = [];
      const ix = JSON.parse(utf8b64((await api(`/repos/${repo}/contents/studio/previews/index.json?ref=${head}`)).content));
      (ix.carousels || []).forEach(x => { if (x.slug === c.slug) x.caption = cap });
      out.push({ path: 'studio/previews/index.json', b64: b64utf8(JSON.stringify(ix, null, 1) + '\n') });
      if (ed.specPath) {
        const sp = JSON.parse(utf8b64((await api(`/repos/${repo}/contents/${ed.specPath}?ref=${head}`)).content));
        sp.caption = cap; (sp.editorOverrides = sp.editorOverrides || {}).caption = 'edited by the editor in RM Inbox';
        out.push({ path: ed.specPath, b64: b64utf8(JSON.stringify(sp, null, 2) + '\n') });
      }
      return out;
    });
    c.caption = cap; msg('edMsg', 'ok', 'Caption saved.');
  } catch (e) { msg('edMsg', 'err', esc(e.message)) }
  btn.disabled = false;
};
// a copy of the slide with the marked boxes drawn on it, so the studio sees exactly what was pointed at
async function markedPng(n, areas) {
  const src = carImgs[ed.c.slug + '/' + n]; if (!src || !areas.length) return null;
  const img = new Image(); img.src = src; await img.decode();
  const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
  g.lineWidth = Math.max(4, cv.width / 160); g.font = `700 ${Math.round(cv.width / 18)}px sans-serif`;
  areas.forEach((a, k) => { const [x, y, w, h] = [a.box[0] * cv.width, a.box[1] * cv.height, a.box[2] * cv.width, a.box[3] * cv.height];
    g.strokeStyle = '#ff3b30'; g.strokeRect(x, y, w, h); g.fillStyle = '#ff3b30'; g.fillText(String(k + 1), x + 8, y + cv.width / 16) });
  return (await new Promise(r => cv.toBlob(r, 'image/png')));
}
$('edSend').onclick = async () => {
  if (!ed || !edCount()) return;
  const btn = $('edSend'), c = ed.c; btn.disabled = true; msg('edMsg', 'info', 'Sending…');
  try {
    const f = buildFile(c.slug, 'revise', ed.note || 'Edits from the RM Inbox edit sheet — see "edits".', { action: 'studio-edit' }), stem = f.path.replace(/\.json$/, '');
    const files = [], edits = { slides: [], note: ed.note };
    for (const [n, s] of Object.entries(ed.slides)) {
      if (!edCountOf(+n)) continue;
      const e = { slide: +n + 1, text: Object.values(s.text), areas: s.areas, colour: { moods: [...s.mood], hex: s.hex || null }, note: s.note };
      const png = await markedPng(+n, s.areas);
      if (png) { e.marked = `${stem}-slide${+n + 1}.png`; files.push({ path: e.marked, b64: await readB64(png) }) }
      if (s.pic) { const ext = (s.pic.file.name.split('.').pop() || 'jpg').toLowerCase(); e.picture = `${stem}-slide${+n + 1}-picture.${ext}`; files.push({ path: e.picture, b64: await readB64(s.pic.file) }) }
      edits.slides.push(e);
    }
    const req = JSON.parse(decodeURIComponent(escape(atob(f.b64)))); req.edits = edits;
    files.push({ path: f.path, b64: b64utf8(JSON.stringify(req, null, 2) + '\n') });
    await commitFiles(files, `rm-inbox: edit ${c.slug} (${edCount()} change${edCount() > 1 ? 's' : ''})`);
    closeEditor(); msg('carMsg' + cars.indexOf(c), 'ok', 'Sent — the studio makes these changes and re-renders (follow it in the bar at the top).'); pollLive(2500);
  } catch (e) { msg('edMsg', 'err', esc(e.message)); btn.disabled = false }
};

// ---------- Rulebook: two divisions, Carousels and Reels, each expands on tap; no search (editor 2026-11-27) · studio/WHITEPAPER.md (generated by Finance_Repo engine/whitepaper.py, hourly) — editor 2026-11-27 ----------
let rulesMd = '';
function mdInline(t) {
  return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|\W)_([^_]+)_(?=\W|$)/g, '$1<i>$2</i>');
}
function mdRender(md, q) {
  const lines = md.split('\n'), out = []; let i = 0, inList = false, openSec = false;
  const hl = h => q ? h.replace(new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>') : h;
  const close = () => { if (inList) { out.push('</ul>'); inList = false } };
  while (i < lines.length) {
    const l = lines[i];
    if (/^\|/.test(l)) {
      close(); const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) { rows.push(lines[i]); i++ }
      const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter((r, k) => k !== 1 || !/^\|[\s|:-]+\|$/.test(r));
      const keep = q ? body.filter((r, k) => k === 0 || r.toLowerCase().includes(q.toLowerCase())) : body;
      if (keep.length > 1) out.push('<div class="tw"><table>' + keep.map((r, k) => '<tr>' + cells(r).map(c => k ? `<td>${hl(mdInline(c))}</td>` : `<th>${mdInline(c)}</th>`).join('') + '</tr>').join('') + '</table></div>');
      continue;
    }
    if (/^# /.test(l)) { close(); out.push(`<h1>${mdInline(l.slice(2))}</h1>`) }
    else if (/^## /.test(l)) { close(); if (openSec) out.push('</details>'); out.push(`<details${q ? ' open' : ''}><summary>${mdInline(l.slice(3))}</summary>`); openSec = true }
    else if (/^#### /.test(l)) { close(); out.push(`<h4>${mdInline(l.slice(5))}</h4>`) }
    else if (/^### /.test(l)) { close(); out.push(`<h3>${mdInline(l.slice(4))}</h3>`) }
    else if (/^- /.test(l)) { if (!q || l.toLowerCase().includes(q.toLowerCase())) { if (!inList) { out.push('<ul>'); inList = true } out.push(`<li>${hl(mdInline(l.slice(2)))}</li>`) } }
    else if (l.trim()) { close(); if (!q) out.push(`<p>${mdInline(l)}</p>`) }
    i++;
  }
  close(); if (openSec) out.push('</details>');
  return out.join('');
}
async function loadRules(force) {
  if (rulesMd && !force) return drawRules();
  try { rulesMd = await fileText('studio/WHITEPAPER.md'); clearMsg('rulesMsg'); drawRules() }
  catch (e) { msg('rulesMsg', 'err', e.status === 404 ? 'The rulebook is generated on the next hourly run of the studio.' : esc(e.message)) }
}
function drawRules() {
  const m = rulesMd.match(/_Generated from the repo by engine\/whitepaper\.py · ([^·]+) ·/);
  $('rulesStamp').textContent = m ? `From the repo · ${m[1].trim()}` : 'From the repo';
  $('rulesBody').innerHTML = mdRender(rulesMd.replace(/^# .*\n|^_Generated.*_\n/gm, ''), '') || '<div class="empty">Nothing matches.</div>';
}

// ---------- Playbook (editor 2026-11-28: "Playbook can be more, make sure it comes in app for me to see") ----------
// studio/PLAYBOOK.md in full, read live from the repo; each `## ` section expands on tap (same renderer as the Rulebook).
let pbMd = '';
async function loadPlaybook(force) {
  if (pbMd && !force) return drawPlaybook();
  try { pbMd = await fileText('studio/PLAYBOOK.md'); clearMsg('pbMsg'); drawPlaybook() }
  catch (e) { msg('pbMsg', 'err', esc(e.message || 'Could not read the playbook.')) }
}
function drawPlaybook() {
  const n = (pbMd.match(/^- [A-Z]+\d+ /gm) || []).length;
  $('pbStamp').textContent = `${n} rules · ${pbMd.split('\n').length} lines · live from the repo`;
  $('pbBody').innerHTML = mdRender(pbMd.replace(/^# .*\n/m, ''), '') || '<div class="empty">The playbook is empty.</div>';
}
$('pbReload').onclick = () => loadPlaybook(true);

// ---------- Carousel strategy (editor 2026-11-29: "Implement the carousel strategy in the RM app as well. To have an easy look also") ----------
// Finance_Repo studio/shapes.json (the shapes, the always-on checks, names) + studio/ledger/shapes.json (which post used which shape,
// written by engine/carousel.py on a PASS render) → at a glance; studio/SHAPES.md in full below (same renderer as the Playbook).
let stData = null;
async function loadStrategy(force) {
  if (stData && !force) return drawStrategy();
  try {
    const [cfgJ, md] = await Promise.all([jsonAt('studio/shapes.json'), fileText('studio/SHAPES.md')]);
    if (!cfgJ) throw new Error('studio/shapes.json is missing.');
    const led = (await jsonAt('studio/ledger/shapes.json')) || {};
    stData = { cfg: cfgJ, led, md }; clearMsg('stMsg'); drawStrategy();
  } catch (e) { msg('stMsg', 'err', esc(e.message || 'Could not read the carousel strategy.')) }
}
function drawStrategy() {
  const { cfg: c, led, md } = stData, nm = k => (c.names || {})[k] || k;
  const posts = Object.entries(led).sort((a, b) => String(b[1].postDate).localeCompare(String(a[1].postDate)));
  const dd = posts.filter(([slug]) => /^(midday|evening)-/.test(slug)), rest = c.rest || 3;
  const resting = {}; dd.slice(0, rest).forEach(([slug, v]) => { if (!resting[v.shape]) resting[v.shape] = slug });
  $('stStamp').textContent = `${Object.keys(c.shapes).length} shapes · ${(c.alwaysOn || []).length} checks · live from the repo`;
  const shape = ([k, v]) => {
    const later = v.status === 'later', r = resting[k];
    const pill = later ? '<span class="pill later">Later · roundups</span>' : r ? `<span class="pill rest">Resting · ${esc(r)}</span>` : '<span class="pill ok">Ready</span>';
    return `<div class="st-shape"><h3><span>${esc(nm(k))}</span>${pill}</h3><p><b>Spine:</b> ${esc(v.spine)}</p>${v.bestFor ? `<p><b>Best for:</b> ${esc(v.bestFor)}</p>` : ''}</div>`;
  };
  const sh = Object.entries(c.shapes), deep = sh.filter(([, v]) => v.for === 'deep dive'), round = sh.filter(([, v]) => v.for !== 'deep dive');
  $('stGlance').innerHTML = `
    <div class="card"><h2>How a post is made</h2>
      <div class="st-flow"><span class="step">1 · The story</span><span class="arr">→</span><span class="step">2 · One shape</span><span class="arr">→</span><span class="step">3 · Slide kinds</span><span class="arr">→</span><span class="step">4 · The checks</span></div>
      <p class="hint" style="margin:6px 0 0">A shape rests ${rest} deep dives. Neighbouring slides are never the same kind (${esc((c.kinds || []).join(', '))}).${c.status && c.status.pilots ? ' ' + esc(c.status.pilots) + '.' : ''}</p></div>
    <div class="card"><h2>Deep-dive shapes</h2><div class="st-shapes">${deep.map(shape).join('')}</div></div>
    <div class="card"><h2>Every post must</h2><ul class="st-rules">${(c.alwaysOn || []).map(r => `<li><b>${esc(r.rule)}</b>${esc(r.what)}</li>`).join('')}</ul></div>
    <div class="card"><h2>Recent posts</h2><div class="st-posts">${posts.length ? posts.slice(0, 8).map(([slug, v]) =>
      `<div><b>${esc(v.title || slug)}</b><br><span class="k">${esc(String(v.postDate || ''))} · ${esc(nm(v.shape))} · ${esc((v.kinds || []).filter(Boolean).join(' → '))}</span></div>`).join('')
      : '<div class="hint">No post with a shape yet.</div>'}</div></div>
    <div class="card"><h2>Roundup shapes</h2><div class="st-shapes">${round.map(shape).join('')}</div></div>`;
  $('stBody').innerHTML = mdRender(md.replace(/^# .*\n/m, ''), '') || '<div class="empty">Nothing here yet.</div>';
}
$('stReload').onclick = () => loadStrategy(true);

// ---------- Market calendar (editor 2026-11-28: "add NSE calendar") ----------
// Today's four posts from recurring.json (the scheduler's truth) and NSE trading holidays from market-holidays.json
// (Finance_Repo studio/schedule: dates per year as lists, names in "names"); posts skip these days by themselves.
const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const CAL_RUNS = [['premarket', 'Pre-market'], ['flowviz', 'Flow chart'], ['midday-menu', 'Midday menu'], ['midday', 'Midday deep dive'], ['postmarket', 'Post-market'], ['evening-menu', 'Evening menu'], ['evening', 'Evening deep dive']];
let redrawSchedule;
async function loadCalendar(paths, rec) {
  const today = istDay(), wd = new Date(today + 'T12:00:00Z').getUTCDay(), weekend = wd === 0 || wd === 6;
  const hol = paths.includes('studio/schedule/market-holidays.json') ? await jsonAt('studio/schedule/market-holidays.json') : null;
  const names = (hol && hol.names) || {}, dates = hol ? Object.entries(hol).filter(([k, v]) => /^\d{4}$/.test(k) && Array.isArray(v)).flatMap(([, v]) => v) : [];
  const closed = weekend || dates.includes(today), hday = dates.includes(today);
  const runs = (rec && rec.runs) || [];
  const chart = runs.find(r => r.id === 'flowviz');
  if (chart && $('flowTime')) $('flowTime').textContent = chart.enabled === false ? 'Paused' : clock(chart.at) + ' IST';
  // a run skips today when today isn't one of its days, or it is a market-days run on an NSE holiday (Finance_Repo engine/schedule.py _due)
  const skips = r => !(r.days || 'mon,tue,wed,thu,fri').split(',').includes(WD[wd]) || (r.market_days && hday);
  const live = runs.filter(r => CAL_RUNS.some(([id]) => id === r.id) && r.enabled !== false && !skips(r));
  $('calHint').textContent = closed ? `${fmtDate(today)} · market closed${hday ? ' — ' + (names[today] || 'NSE holiday') : ' (weekend)'} · ${live.length ? `${live.length} scheduled` : 'no posts run'}` : `${fmtDate(today)} · Trading day · IST`;
  redrawSchedule = () => {
    if (today !== istDay()) return loadPlan();
    const nowIST = new Date(Date.now() + 330 * 60000).toISOString().slice(11, 16);
    const nextSlot = live.filter(r => r.at >= nowIST).sort((a,b) => a.at.localeCompare(b.at))[0];
    $('calToday').innerHTML = '<div class="cal">' + CAL_RUNS.map(([id, label]) => { const r = runs.find(x => x.id === id); if (!r) return '';
      return `<span class="t">${esc(r.at)}</span><span>${label}</span><span class="o${live.includes(r) ? ' scheduled' : ''}">${r.enabled === false ? 'off' : skips(r) ? 'Skipped' : r === nextSlot ? '<b>Next</b>' : '<span aria-label="Scheduled" title="Scheduled">●</span>'}</span>` }).join('') + '</div>';
  };
  redrawSchedule();
  const up = dates.filter(d => d >= today).sort().slice(0, 8);
  const yr = new Date().getFullYear(), next = String(yr + 1);
  const missing = !(hol && Array.isArray(hol[next])) ? `<p class="hint" style="margin:6px 0 0">NSE hasn't published its ${next} holidays in the studio yet (it usually does in mid-December); Claude adds them then.</p>` : '';
  $('calHol').innerHTML = '<h3 style="margin:4px 0">NSE holidays ahead</h3>' + (up.length ? '<div class="cal">' + up.map(d =>
    `<span class="t">${esc(fmtDate(d))}</span><span>${esc(names[d] || 'Trading holiday')}</span><span class="o">Closed</span>`).join('') + '</div>' : '<div class="empty">None left on the list.</div>') + missing;
}

// ---------- setup ----------
function boot() {
  const c = cfg();
  $('repo').value = c.repo; $('branch').value = c.branch;
  const on = !!c.tok;
  $('setup').classList.toggle('hide', on); $('app').classList.toggle('hide', !on);
  $('repoLbl').textContent = on ? `${c.repo} · ${c.branch} · app ${APP_VERSION}` : '';
  $('who').textContent = '';
  if (!on) {
    clearTimeout(liveTimer); clearTimeout(analyticsTimer); analyticsLoad++; analyticsRuns = [];
    liveJobs = {}; liveReq = {}; chatJobs = []; chatScan = 0;
    for (const id of ['bell','live','artPrompt']) $(id).classList.add('hide');
    $('liveList').replaceChildren();
  }
  if (on) { $('bell').classList.remove('hide'); pollLive(800); showTab(store.get(K.tab) || 'today'); api('/user').then(u => $('who').textContent = '@' + u.login).catch(() => {}) }
}
$('connect').onclick = async () => {
  const tok = $('tok').value.trim(), repo = $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''), branch = $('branch').value.trim() || 'main';
  if (!/^(github_pat_|ghp_)/.test(tok)) return msg('setupMsg', 'err', 'That doesn’t look like a GitHub token (it should start with <code>github_pat_</code>).');
  store.set(K.tok, tok); store.set(K.repo, repo); store.set(K.branch, branch);
  msg('setupMsg', 'info', 'Checking…');
  try {
    const r = await api(`/repos/${repo}`);
    if (!r.permissions || !r.permissions.push) throw new GhError(403);
    await api(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
    $('tok').value = ''; clearMsg('setupMsg'); boot(); applyShared();
  } catch (e) { store.del(K.tok); msg('setupMsg', 'err', esc(e.message)) }
};
$('forget').onclick = () => { if (armTap($('forget'), 'Tap again to forget')) { store.del(K.tok); boot() } };

// ---------- tabs ----------
// five tabs (editor 2026-11-26): Pre & Post · Newsroom · Saved Artwork · Studio · More (ids stay today/add/saved so saved tabs survive)
let statusTimer = null;
const TITLE = { today: 'Today', add: 'Newsroom', saved: 'Artwork', studio: 'Studio', learn: 'Learning center', more: 'More' };
const OLDTAB = { refs: 'learn', news: 'add', plan: 'today', library: 'more', status: 'more' };
const SUBS = { studio: ['posts', 'analytics'], add: ['news', 'schedule'], saved: ['bookmarks', 'pop', 'palettes', 'voice'], more: ['notes', 'library', 'mine', 'status', 'rules', 'playbook', 'strategy', 'checks'] };
const subOf = g => { const v = store.get('rm.sub.' + g); return SUBS[g].includes(v) ? v : SUBS[g][0] };
// ---------- Claude usage left (editor 2026-11-27: "I want to know usage left only … and when it refreshes back") ----------
// Finance_Repo's usage Action (every 3 h, after every build, and on Refresh) writes usage.json on the `usage` branch:
// per account the 5-hour window and the weekly limit as % left + reset time. Plans have no token count, only these.
const ist = iso => { const d = new Date(iso), t = d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
  const day = dmy(d), today = dmy(new Date());
  return day === today ? t : `${day}, ${t}` };
const inT = iso => { const m = Math.round((Date.parse(iso) - Date.now()) / 60000); return m <= 0 ? 'now' : m < 60 ? `in ${m} min` : m < 2880 ? `in ${Math.floor(m / 60)} h ${m % 60} min` : `in ${Math.round(m / 1440)} days` };
let usageAt = 0, lastUsage = null, lastCodexUsage = null, lastDeepSeekUsage = null, lastBytePlusUsage = null;
async function usageSnapshot(branch) {
  const repo = cfg().repo;
  const ref = await api(`/repos/${repo}/git/ref/heads/${branch}?t=${Date.now()}`);
  return JSON.parse(utf8b64((await api(`/repos/${repo}/contents/usage.json?ref=${ref.object.sha}`)).content));
}
function usageBar(name, window, value, note) {
  if (window?.left == null || !Number.isFinite(Number(window.left))) return '';
  const left = Math.max(0, Math.min(100, Number(window.left)));
  const color = left <= 15 ? 'low' : left <= 40 ? 'mid' : '';
  const reset = window.resets_at;
  const caption = reset && Number.isFinite(Date.parse(reset)) ? `refills ${inT(reset)} · ${ist(reset)}` : note;
  return `<div class="ub"><span>${esc(name)}</span><span class="bar"><i class="${color}" style="width:${left}%"></i></span><b>${esc(value ?? `${left}% left`)}</b>${caption ? `<span></span><span class="r">${esc(caption)}</span>` : ''}</div>`;
}
function codexUsageBar(name, window) {
  const reset = Date.parse(window.resets_at);
  if (Number.isFinite(reset) && reset > Date.now()) return usageBar(name, window);
  return usageBar(name, { ...window, resets_at: null }, undefined,
    Number.isFinite(reset) ? 'Reset time passed' : 'Reset time unavailable');
}
async function seedreamUsage() {
  const month = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
  const [ledger, trial] = await Promise.all([
    usageFile(`studio/model-usage/${month}.json`).catch(error => {
      if (error.status === 404) return {};
      throw error;
    }),
    jsonAt('studio/seedream-budget.json'),
  ]);
  const rows = Object.values(ledger.runs || {}).flatMap(run => run.measurements || [])
    .filter(row => row.model === 'seedream');
  return { month, rows, budget: { ...ledger.seedream_budget,
    usd: ledger.seedream_budget?.usd ?? (trial?.month === month ? trial.usd : null) } };
}
function seedreamCard(usage) {
  if (!usage) return '';
  const metric = analyticsMetric(usage.rows, 'seedream', usage.rows.length);
  const spend = metric.spend.get('USD') || 0;
  const tokenLimit = usage.budget.tokens;
  const usdLimit = usage.budget.usd;
  const month = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' })
    .format(new Date(usage.month + '-01T00:00:00Z'));
  const usdBar = Number.isFinite(usdLimit) && usdLimit > 0 ? usageBar('Monthly target',
    { left: 100 * (1 - spend / usdLimit) }, `${analyticsPercent(100 * spend / usdLimit)} used`,
    `${seedreamDollars(spend)} of ${seedreamDollars(usdLimit)} · estimated at list price`) : '';
  const tokenBar = Number.isFinite(tokenLimit) && tokenLimit > 0 && metric.tokens != null
    ? usageBar('Token target', { left: 100 * (1 - metric.tokens / tokenLimit) },
      `${analyticsPercent(100 * metric.tokens / tokenLimit)} used`, 'Studio target · output tokens') : '';
  const stats = metric.used ? seedreamBreakdown(metric, !usdBar) : 'No Studio artwork usage recorded yet';
  return `${usdBar}${tokenBar}<div class="hint">${esc(month)} · ${esc(stats)}</div>`;
}
// where to add credits / see the provider's own usage (editor 2026-12-13: "link of deepseek and seedream api credits inside the app")
const PROVIDER_LINKS = {
  DeepSeek: [['Top up', 'https://platform.deepseek.com/top_up'], ['Usage', 'https://platform.deepseek.com/usage']],
  BytePlus: [['Add credits', 'https://console.byteplus.com/finance/overview'], ['ModelArk', 'https://console.byteplus.com/ark/region:ap-southeast-1/overview']],
};
function providerLinks(provider) {
  return (PROVIDER_LINKS[provider] || []).map(([label, url]) =>
    `<a class="plink" href="${url}" target="_blank" rel="noopener">${label}</a>`).join('');
}
function walletView(usage) {
  if (usage?.reason === 'setup') return 'Setup needed';
  if (usage?.reason === 'access') return 'Access denied';
  const { currency, total } = usage?.balance || {};
  if (!/^[A-Z]{3}$/.test(currency) || !/^[+-]?\d+(?:\.\d+)?$/.test(String(total)) ||
      !Number.isFinite(Number(total))) return 'Unavailable';
  return new Intl.NumberFormat('en-US', {style:'currency', currency}).format(Number(total));
}
let externalSeq = 0;
async function loadExternalUsage() {
  const seq = ++externalSeq;
  const providers = [['usage-byteplus', 'BytePlus'], ['usage-deepseek', 'DeepSeek'], ['usage-codex', 'Codex'], [null, 'Seedream']];
  const readings = await Promise.allSettled(providers.map(([branch]) => branch ? usageSnapshot(branch) : seedreamUsage()));
  if (seq !== externalSeq) return;
  const wallets = [];
  $('externalUsage').innerHTML = readings.map((reading, index) => {
    const provider = providers[index][1];
    const usage = reading.status === 'fulfilled' ? reading.value : null;
    if (provider === 'DeepSeek') lastDeepSeekUsage = usage?.updated;
    if (provider === 'BytePlus') lastBytePlusUsage = usage?.updated;
    if (provider === 'Codex' && usage?.windows?.length) lastCodexUsage = usage.updated;
    const checked = usage?.updated && Number.isFinite(Date.parse(usage.updated)) ? `checked ${ist(usage.updated)} IST` : '';
    const stale = checked && Date.now() - Date.parse(usage.updated) > 4 * 3600000 ? ' · stale' : '';
    const unavailable = 'Usage unavailable';
    let bars = provider === 'Seedream' ? seedreamCard(usage) : '';
    if (provider === 'DeepSeek' || provider === 'BytePlus') {
      const value = esc(walletView(usage));
      const [label,url] = PROVIDER_LINKS[provider][0];
      wallets.push(`<div><span>${provider}</span><strong>${value}</strong><small>${checked ? esc(checked.slice(8)) + stale : 'No reading'}</small>
        <a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a></div>`);
      bars = `<b>${value}</b>` + (usage?.reason === 'setup' ? '<div class="hint">Connect a BytePlus billing key in GitHub Secrets.</div>' : '');
    }
    if (provider === 'Codex' && Array.isArray(usage?.windows)) {
      bars = usage.windows.map(window => {
        const minutes = Number(window.minutes);
        const name = minutes === 300 ? '5-hour' : minutes === 10080 ? 'Weekly' : minutes > 0 ? `${minutes}-min` : 'Plan';
        return codexUsageBar(name, window);
      }).join('');
    }
    // usage.json reason "login" = the stored Codex login is dead (Finance_Repo engine/provider_usage.py, 2026-12-18)
    if (provider === 'Codex' && usage?.reason === 'login') bars = '<div class="hint"><b>Codex login expired.</b> Run <code>codex login</code> on a computer and paste <code>~/.codex/auth.json</code> into the CODEX_AUTH_JSON secret of Finance_Repo. Sol builds wait until then.</div>';
    const reported = provider === 'Codex' && (stale || usage?.windows?.some(window => Date.parse(window.resets_at) <= Date.now()));
    const time = checked ? `<div class="hint">${reported ? checked.replace('checked', 'last reported') : checked + stale}</div>` : '';
    return `<div class="ua"><div class="h"><span>${provider}</span><span class="plinks">${providerLinks(provider)}</span></div>${bars || `<div class="hint">${unavailable}</div>`}${time}</div>`;
  }).join('');
  if ($('walletSummary')) $('walletSummary').innerHTML = wallets.join('');
}
async function loadUsage(force) {
  if (!cfg().tok || (!force && Date.now() - usageAt < 60000)) return; usageAt = Date.now();
  const external = loadExternalUsage();
  let u;
  try { u = await usageSnapshot('usage') }
  catch (e) { $('usageList').innerHTML = `<div class="empty">${e.status === 404 ? 'No reading yet — tap Refresh (takes about a minute).' : esc(e.message || 'Could not read usage.')}</div>`; return external }
  lastUsage = u.updated;
  $('usageHint').textContent = `checked ${ist(u.updated)} IST · ${dur(mins(u.updated))} ago`;
  $('usageList').innerHTML = (u.accounts || []).slice().sort((x, y) => ACCT_ORDER.indexOf(x.label) - ACCT_ORDER.indexOf(y.label)).map(a => `<div class="ua"><div class="h"><span>${esc(ACCT[a.label] || a.label)}</span>${a.ok ? '' : '<span style="color:var(--loss)">couldn\'t read</span>'}</div>${a.ok
    ? usageBar('5-hour', a.session) + usageBar('Weekly', a.weekly)
    : `<div class="ub"><span></span><span class="r" style="grid-column:1/4">${a.limited_until ? `At its limit — free again ${inT(a.limited_until)} · ${ist(a.limited_until)}` : 'Check the token in GitHub Secrets.'}</span></div>`}</div>`).join('') || '<div class="empty">No Claude token secrets found.</div>';
  usageAvg();
  return external;
}
// average session cost per kind of backend run, last 20 of each (studio/usage-runs.jsonl, one line per run — editor 2026-11-30)
const KINDNAME = { premarket: 'Pre-market', postmarket: 'Post-market', midday: 'Midday deep dive', evening: 'Evening deep dive', menu: 'Deep-dive menu', carousel: 'Carousel', poster: 'Poster', reel: 'Reel', revise: 'Fix', top5: 'Top 5', study: 'Study', continue: 'Continued chat run', resume: 'Resume', rate: 'Rate' };
async function usageAvg() {
  let el = $('usageAvg');
  if (!el) { $('usageList').insertAdjacentHTML('afterend', '<div id="usageAvg" class="hint" style="margin:10px 0 0"></div>'); el = $('usageAvg') }
  let rows = [];
  try { rows = (await fileText('studio/usage-runs.jsonl')).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(r => r && r.session_pct != null) }
  catch { el.innerHTML = ''; return }
  const by = {}; for (const r of rows) (by[r.kind] = by[r.kind] || []).push(r.session_pct);
  const out = Object.entries(by).map(([k, v]) => { v = v.slice(-20); return [k, v.reduce((a, b) => a + b, 0) / v.length, v.length] }).sort((a, b) => b[1] - a[1]);
  el.innerHTML = out.length ? `<b style="color:var(--ink)">Claude average per run</b> (% of a 5-hour session)<br>${out.map(([k, a, n]) => `${esc(KINDNAME[k] || k)} <b style="color:var(--ink)">${Math.round(a)}%</b> <span>(${n})</span>`).join(' · ')}` : '';
}
// ---------- Studio post analytics ----------
const ANALYTICS_MODELS = {
  opus: 'Opus', astra: 'Astra', sol: 'Sol', sonnet: 'Sonnet', deepseek: 'DeepSeek',
  seedream: 'Seedream', seedance: 'Seedance', haiku: 'Haiku', 'claude-other': 'Claude unallocated', 'codex-other': 'Codex unallocated',
  'codex-account': 'Codex 5-hour quota', 'codex-model-unknown': 'Codex tokens (model unknown)',
};
const PRIMARY_MODELS = ['codex-account', 'sol', 'opus', 'astra', 'sonnet', 'deepseek'];
const CODEX_TOKEN_MODELS = new Set(['sol', 'astra', 'codex-model-unknown']);
const ANALYTICS_PHASES = { 'first-build': 'First build', 'cover-selection': 'Cover selection',
  reply: 'Chat reply', escalation: 'Chat escalation', brief: 'Market brief', 'reference-study': 'Reference study',
  revision: 'Revision', continuation: 'Continuation', rating: 'Rating' };
const USAGE_ACTIONS = {
  'daily-news-build': 'Daily News → Send & build now', 'news-send-build': 'News → Send & build now',
  'studio-cover-pick': 'Studio → Choose cover', 'studio-edit': 'Studio → Edit', 'studio-fix': 'Studio → Fix',
  'studio-rate': 'Studio → Rate', 'retry-build': 'Retry build', 'answer-studio': 'Send studio answer',
  'build-now-premarket': 'Pre-market → Build now', 'build-now-postmarket': 'Post-market → Build now',
  'build-now-midday': 'Midday → Build now', 'build-now-evening': 'Evening → Build now',
  'deep-dive-build-this': 'Deep dive → Build this', 'suggest-subjects': 'Suggest subjects',
  'top-five-now': 'Top 5 now', 'top-five-to-carousel': 'Top 5 → Make carousel',
  'chat-send': 'Studio Chat → Send', 'retry-chat': 'Studio Chat → Retry', 'chat-queued-build': 'Build queued by Studio Chat',
  'reference-send-links': 'Learning → Send links', 'reference-upload': 'Learning → Upload',
  'reference-reroute': 'Learning → Change who learns', 'scheduler-reference-study': 'Scheduled reference study',
  'auto-pick-cover-selection': 'Automatic cover pick', 'scheduler-first-build': 'Scheduled build',
};
function analyticsAction(run) {
  const label = USAGE_ACTIONS[run.action] || (run.action ? run.action.replaceAll('-', ' ') : 'Historical usage');
  return run.reference_actions?.length ? run.reference_actions.map(action => USAGE_ACTIONS[action] || action).join(' + ') : label;
}
const QUOTA_READING = { pending: 'Awaiting final reading', unavailable: 'Quota unavailable',
  'window-reset': 'Quota window reset', 'quota-increased': 'Remaining quota increased' };
const metricNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const tokenNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const analyticsDay = 86400000, analyticsOffset = 330 * 60000; // IST has no daylight saving
let analyticsRuns = [], analyticsLoad = 0, analyticsTimer = 0;
function analyticsPeriod(offset, now = Date.now()) {
  const end = Math.floor((now + analyticsOffset) / analyticsDay) * analyticsDay - analyticsOffset + (1 - offset) * analyticsDay;
  return [end - 7 * analyticsDay, end];
}
// A receipt's slug drops its -v number, but one day's -v2 to -v7 are different stories (2026-12-26: five were added up under Baanganga Gold).
// The build id keeps the whole name. A name borrowed from a neighbour is dropped too: the preview list says whose it is.
function ownStory(run, titles) {
  const full = String(run.id || '').match(/^build-\d{8}-\d{6}-(.+):\d+$/)?.[1];
  const slug = full && (full === run.slug || full.startsWith(run.slug + '-v')) ? full : run.slug;
  const borrowed = [...titles].some(([other, title]) => other !== slug && title === run.title);
  return { ...run, slug, title: titles.get(slug) || (borrowed || run.title === run.slug ? slug : run.title), measurements: (run.measurements || []).map(m => ({ ...m, run: run.id })) };
}
function postAnalytics(runs, [from, to], format) {
  const posts = new Map();
  for (const run of runs) {
    const at = Date.parse(run.at);
    if (!(at >= from && at < to) || (format !== 'all' && run.kind !== format)) continue;
    if (!posts.has(run.slug)) posts.set(run.slug, { ...run, at, count: 0, measurements: [], attempts: [] });
    const post = posts.get(run.slug);
    if (at >= post.at) Object.assign(post, { at, title: run.title, status: run.status });
    post.count++;
    post.measurements.push(...run.measurements);
    post.attempts.push(run);
  }
  return [...posts.values()].sort((a, b) => b.at - a.at);
}
function analyticsMetric(rows, key, attempts) {
  const applicable = rows.filter(row => row.model === key);
  const values = applicable.map(row => row.session_pct).filter(Number.isFinite);
  const tokens = applicable.map(row => row.tokens).filter(Number.isFinite);
  const sum = list => list.reduce((a, b) => a + b, 0);
  const spend = new Map();
  for (const row of applicable) if (Number.isFinite(row.spend) && row.currency) {
    spend.set(row.currency, (spend.get(row.currency) || 0) + row.spend);
  }
  const read = applicable.filter(row => key === 'codex-account' ? row.reading === 'measured' : Number.isFinite(row.session_pct));
  const measured = new Set(read.map((row, i) => row.run || i)).size;       // attempts, not readings: one attempt can be read twice
  return { used: !!applicable.length, session: values.length ? sum(values) : null, tokens: tokens.length ? sum(tokens) : null,
    spend, images: sum(applicable.map(row => Number(row.images) || 0)),
    imageInputs: sum(applicable.map(row => Number(row.input_images) || 0)),
    partial: (['deepseek', 'seedream'].includes(key) ? applicable.filter(row => Number.isFinite(row.spend)).length : read.length) < applicable.length,
    allocated: applicable.some(row => row.allocated), tokensPartial: applicable.some(row => row.tokens_partial),
    measured, attempts, reading: applicable.length === 1 ? applicable[0].reading : null };
}
const analyticsPercent = n => `${n > 0 && n < .01 ? '<0.01' : metricNumber.format(n)}%`;
const seedreamDollars = amount => `$${amount > 0 && amount < 0.01 ? amount.toFixed(3) : amount.toFixed(2)}`;
function seedreamBreakdown(metric, showSpend = true) {
  const images = `${metric.images} artwork image${metric.images === 1 ? '' : 's'}`;
  const tokens = metric.tokens == null ? 'Output tokens unavailable'
    : `${metric.tokens.toLocaleString('en-IN')} output tokens${metric.tokensPartial ? ' (partial)' : ''}`;
  const cost = showSpend && metric.spend.has('USD') ? ` · est. ${seedreamDollars(metric.spend.get('USD'))}` : '';
  return images + ' · ' + tokens + cost;
}
function analyticsTile(key, metric, average, seedreamAverage = null) {
  const money = ([currency, amount]) => `${currency === 'USD' ? '$' : currency + ' '}${amount.toFixed(2)}`;
  const session = metric.session == null ? 'Unavailable' : (metric.allocated ? '≈' : '') + analyticsPercent(metric.session);
  let value = metric.used ? session : '—';
  const notes = [];
  if (CODEX_TOKEN_MODELS.has(key)) {
    value = metric.tokens == null ? '—' : tokenNumber.format(metric.tokens) + ' tokens';
    if (metric.tokensPartial) notes.push('Partial token capture');
    if (metric.session != null) notes.push(`Legacy model attribution ${session}`);
  } else if (key === 'codex-account') {
    value = metric.session == null ? (QUOTA_READING[metric.reading] || 'Unavailable') : session;
    notes.push(`${metric.measured}/${metric.attempts} attempts measured`);
    if (average != null) notes.push(`${analyticsPercent(average)} avg / fully measured post`);
  } else {
    if (average != null) notes.push(`${analyticsPercent(average)} avg / measured post`);
    if (['deepseek', 'seedream','seedance'].includes(key) && metric.used) value = metric.spend.size ? [...metric.spend].map(money).join(' + ') : 'Unavailable';
    if (key === 'seedream' && metric.used) {
      if (metric.spend.has('USD')) value = `Est. ${seedreamDollars(metric.spend.get('USD'))}`;
      notes.push(seedreamBreakdown(metric, false));
      if (metric.imageInputs) notes.push(`${metric.imageInputs} input images`);
      if (seedreamAverage != null) notes.push(`Est. ${seedreamDollars(seedreamAverage)} avg / post with artwork`);
    } else if (metric.tokens != null) notes.push(`${tokenNumber.format(metric.tokens)} tokens`);
    if (metric.allocated) notes.push('Estimated split');
    if (metric.partial && (metric.session != null || metric.spend.size)) notes.push('Partial reading');
  }
  return `<div class="analytics-metric"><dt>${ANALYTICS_MODELS[key]}</dt><dd>${esc(value)}</dd>${notes.length ? `<small>${esc(notes.join(' · '))}</small>` : ''}</div>`;
}
function analyticsKeys(rows) {
  return [...PRIMARY_MODELS, ...['seedream', 'seedance', 'haiku', 'claude-other', 'codex-other', 'codex-model-unknown']]
    .filter(key => rows.some(row => row.model === key));
}
function analyticsAttempts(post) {
  const items = post.attempts;
  if (!items.length) return '';
  return `<details class="analytics-help"><summary>Usage by build attempt</summary><ul>${items.map(attempt => {
    const quota = attempt.measurements.find(row => row.model === 'codex-account');
    const sol = analyticsMetric(attempt.measurements, 'sol', 1);
    const budget = quota?.reading === 'measured' ? `Codex quota ${analyticsPercent(quota.session_pct)}`
      : QUOTA_READING[quota?.reading] || 'Quota unavailable';
    const image = analyticsMetric(attempt.measurements, 'seedream', 1);
    const artwork = image.used ? ` · Seedream ${seedreamBreakdown(image)}` : '';
    const tokens = ' · '+tokenLabel(textUsage(attempt.measurements).total)+' text tokens' + (sol.tokens == null ? '' : ` · Sol ${tokenNumber.format(sol.tokens)} tokens${sol.tokensPartial ? ' (partial)' : ''}`);
    return `<li>${esc(ANALYTICS_PHASES[attempt.phase] || attempt.phase || 'Build')} · ${esc(budget + tokens + artwork)}</li>`;
  }).join('')}</ul></details>`;
}
function analyticsByAction(runs) {
  const groups = new Map();
  for (const run of runs) {
    const action = analyticsAction(run);
    const process = run.process || run.kind;
    const key = JSON.stringify([action, process]);
    if (!groups.has(key)) groups.set(key, { action, process, attempts: 0, measurements: [] });
    const group = groups.get(key);
    group.attempts++;
    group.measurements.push(...run.measurements);
  }
  if (!groups.size) return '';
  const wasOpen = $('analyticsActionGroups')?.open;
  return `<details id="analyticsActionGroups" class="analytics-help"${wasOpen ? ' open' : ''}><summary>Usage by action and process</summary>${[...groups.values()]
    .sort((a, b) => a.action.localeCompare(b.action)).map(group => `<h4>${esc(group.action)} · ${esc(group.process)}</h4>
      <dl class="analytics-metrics">${analyticsKeys(group.measurements)
        .filter(key => group.measurements.some(row => row.model === key))
        .map(key => analyticsTile(key, analyticsMetric(group.measurements, key, group.attempts))).join('')}</dl>`).join('')}</details>`;
}
// Request raw JSON so large usage files still load above the Contents API's 1 MB base64 cutoff.
async function usageFile(path) {
  const {repo,branch} = cfg();
  return api(`/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, {headers:{Accept:'application/vnd.github.raw+json'}});
}
async function monthlyAnalytics(start, end) {
  const cursor = new Date(start + analyticsOffset);
  cursor.setUTCDate(1);
  const months = [];
  while (cursor.getTime() < end + analyticsOffset) {
    months.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  const partitions = await Promise.all(months.map(month => usageFile(`studio/model-usage/${month}.json`)
    .catch(error => { if (error.status === 404) return {}; throw error; })));
  return Object.assign({}, ...partitions.map(partition => partition.runs || {}));
}
const shortTokens = new Intl.NumberFormat('en-US', {notation:'compact', maximumFractionDigits:2});
const tokenLabel = n => Number.isFinite(n) ? shortTokens.format(n) : '—';
function textUsage(rows) {
  const text = rows.filter(r => !['seedance','seedream','codex-account'].includes(r.model));
  const readings = text.filter(r => Number.isFinite(r.tokens));
  return { total: readings.length ? readings.reduce((sum,r) => sum+r.tokens,0) : null,
    partial: !readings.length || text.some(r => !Number.isFinite(r.tokens) || r.tokens_partial) };
}
function flashStats(rows) {
  const flash = rows.filter(r => r.model === 'deepseek');
  const stages = flash.flatMap(r => Array.isArray(r.per_stage) ? r.per_stage : []);
  const meters = flash.filter(r => Number.isFinite(r.detail?.cache_read) && r.tokens > 0);
  const total = meters.reduce((sum,r) => sum+r.tokens,0);
  return { stages, cached: total ? Math.round(1000*meters.reduce((sum,r) => sum+r.detail.cache_read,0)/total)/10 : null,
    blocked: stages.filter(s => s.blocked || s.status === 'failed').length,
    drafts: stages.filter(s => s.stage === 'copy-v2').length,
    cut: stages.reduce((sum,s) => sum+(Number(s.compacted_chars)||0),0) };
}
function usageOverview(posts, rows) {
  const measured = posts.map(p => textUsage(p.measurements).total).filter(Number.isFinite).sort((a,b) => a-b);
  const mid = Math.floor(measured.length/2);
  const median = measured.length % 2 ? measured[mid] : measured.length ? (measured[mid]+measured[mid-1])/2 : null;
  const usage = textUsage(rows), f = flashStats(rows);
  const values = [['Text tokens',tokenLabel(usage.total)],['Median / post',tokenLabel(median)],
    ['Flash cache', f.cached == null ? '—' : f.cached+'%']];
  const attempts = posts.reduce((sum,p) => sum+p.count,0);
  const extra = attempts-posts.length;
  const retries = posts.flatMap(p=>p.attempts).filter(a=>a.action==='retry-build').length;
  return `<div class="usageStrip">${values.map(([k,v])=>`<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>
    <p class="hint">${posts.length} ${posts.length===1?'post':'posts'} · ${attempts} ${attempts===1?'attempt':'attempts'} · ${extra} extra · ${retries} explicit retries</p>
    ${f.stages.length ? `<p class="hint">${f.drafts} V2 drafts · ${f.blocked} stopped stages${f.cut ? ' · '+tokenLabel(f.cut)+' characters trimmed' : ''}</p>` : ''}
    <p class="hint">${usage.partial?'Partial readings. ':''}Recorded text only. Media and account quotas are separate.</p>`;
}
function stageDetails(rows) {
  const {stages}=flashStats(rows);
  if (!stages.length) return '';
  return `<details class="analytics-help"><summary>Flash stages (${stages.length})</summary>${stages.map(s=>{
    const complete=[s.input,s.cache_read,s.output].every(Number.isFinite);
    const tokens=complete ? s.input+s.output+s.cache_read : null;
    const over=complete && s.token_limit>0 && tokens>=s.token_limit;
    const status=over?'Limit reached':s.blocked?'Blocked':s.status||'Unknown';
    return `<div class="stageLine"><div><b>${esc(s.stage||'Stage')}</b><small>${esc(status)} · ${esc(s.turns??'—')} calls</small></div>
      <div>${complete ? tokenLabel(tokens)+' tokens' : 'Partial reading'}<small>${s.token_limit>0 ? tokenLabel(s.token_limit)+' limit' : ''}</small></div></div>`;
  }).join('')}</details>`;
}
// Count retries even across the selected date boundary. Balance readings may arrive late.
function deepSeekAlerts(runs) {
  const totals = new Map();
  for (const run of runs) {
    if (!run.slug || run.kind === 'menu' || run.slug.startsWith('menu-')) continue;
    for (const m of run.measurements || []) {
      if (m.model !== 'deepseek') continue;
      const entry = totals.get(run.slug) || {micros: 0, partial: false};
      if (m.currency === 'USD' && Number.isFinite(m.spend) && m.spend >= 0) {
        entry.micros += Math.round(m.spend * 1e6);
      } else entry.partial = true;
      totals.set(run.slug, entry);
    }
  }
  return new Map([...totals].filter(([,t]) => t.micros > 200000));
}
function deepSeekBadge(total) {
  if (!total) return '';
  const usd = (total.micros / 1e6).toFixed(6).replace(/(\.\d{2}\d*?)0+$/, '$1');
  return `<small class="spendAlert">DeepSeek ${total.partial?'at least ':''}$${usd} · over $0.20</small>`;
}
// Three separate answers per post: how it ended, how its newest attempt went, and what it cost against the target (Archit 2026-12-26)
let analyticsBook = null, analyticsFailures = null;
const POST_RESULT = { publishable: 'Certified', 'needs-repair': 'Needs repair' };
function postStory(post) {
  const got = (analyticsBook?.posts || []).find(p => p.slug === post.slug), last = got?.attempts.at(-1);
  if (!last) return null;
  const why = (analyticsFailures?.builds || []).find(b => b.id === last.run.replace(/:\d+$/, ''))?.cause;
  return { result: POST_RESULT[got.outcome] || 'Not finished', ended: !!got.outcome, last, why: last.status === 'done' || !why ? '' : why.length > 160 ? why.slice(0, 157) + '…' : why, tokens: got.lifetime.tokens, usd: got.lifetime.usd, tries: got.lifetime.attempts, goal: analyticsBook.target };
}
function postStoryLines(story) {
  if (!story) return '';
  const line = (name, value, note) => `<div class="stageLine"><div>${esc(name)}${note ? `<small>${esc(note)}</small>` : ''}</div><div>${esc(value)}</div></div>`;
  const { last, goal } = story, fell = last.status !== 'done';
  return line('Result', story.result) + line('Latest attempt', fell ? `${last.status}${last.stopped ? ' at ' + last.stopped : ''}` : 'finished', story.why)
    + line('Tokens, all attempts', tokenLabel(story.tokens), `${story.tokens > goal.total ? 'over' : 'within'} the ${tokenLabel(goal.total)} target`)
    + line('Spend, all attempts', '$' + Number(story.usd).toFixed(2), `${story.usd > goal.usd ? 'over' : 'within'} the $${goal.usd.toFixed(2)} target`);
}
function renderAnalytics() {
  const range = $('analyticsPeriod').value;
  const period = analyticsPeriod(range === 'today' ? 0 : Number(range));
  if (range === 'today') period[0] = period[1] - analyticsDay;
  $('analyticsDates').textContent = `${dmy(period[0])} – ${dmy(period[1] - 1)} · IST`;
  const format = $('analyticsFormat').value;
  const posts = postAnalytics(analyticsRuns, period, format);
  const actionRuns = analyticsRuns.filter(run => {
    const at = Date.parse(run.at);
    return at >= period[0] && at < period[1] && (format === 'all' || run.kind === format);
  });
  const runs = posts.reduce((total, post) => total + post.count, 0);
  const rows = posts.flatMap(post => post.measurements);
  const expanded = new Set([...$('analyticsPosts').querySelectorAll('.analytics-post[open]')].map(e=>e.dataset.slug));
  const folded = new Set([...$('analyticsPosts').querySelectorAll('details.analytics-help[open]')].map(el=>JSON.stringify([el.closest('.analytics-post').dataset.slug, el.querySelector('summary').textContent.split(' (')[0]])));
  const alerts = deepSeekAlerts(analyticsRuns);
  const flagged = posts.filter(post => alerts.has(post.slug)).length;
  const summary = $('analyticsSummary');
  summary.innerHTML = posts.length ? `${usageOverview(posts,rows)}
    ${flagged ? `<p class="hint"><b>${flagged} over the $0.20 DeepSeek target.</b> Includes retries across loaded dates. Readings can lag. Production continues.</p>` : ''}
    <details class="analytics-help" id="providerTotals"${$('providerTotals')?.open?' open':''}><summary>Usage by provider</summary>
    <dl class="analytics-metrics">${analyticsKeys(rows).map(key => {
      const metric = analyticsMetric(rows, key, runs);
      let average = null;
      if (key === 'codex-account') {
        const complete = posts.map(post => analyticsMetric(post.measurements, key, post.count))
          .filter(post => post.measured === post.attempts);
        if (complete.length) average = complete.reduce((sum, post) => sum + post.session, 0) / complete.length;
      } else if (!CODEX_TOKEN_MODELS.has(key) && metric.session != null) {
        const measured = posts.filter(post => analyticsMetric(post.measurements, key, post.count).session != null).length;
        if (measured) average = metric.session / measured;
      }
      const imagePosts = key === 'seedream'
        ? posts.filter(post => post.measurements.some(row => row.model === 'seedream')).length : 0;
      const averageImageSpend = imagePosts && metric.spend.has('USD') ? metric.spend.get('USD') / imagePosts : null;
      return analyticsTile(key, metric, average, averageImageSpend);
    }).join('')}</dl></details>${analyticsByAction(actionRuns)}` : '<div class="empty">No tracked activity in this period.</div>';
  $('analyticsPosts').innerHTML = posts.length ? '<h3 class="usageHeading">Usage by post</h3>' + posts.map(post => {
    const usage = textUsage(post.measurements), story = postStory(post);
    const state = story?.ended ? story.result + (story.last.status === 'done' ? '' : ', latest attempt ' + story.last.status) : post.status && post.status !== 'done' ? post.status : '';
    return `<details class="card analytics-post" data-slug="${esc(post.slug)}"${expanded.has(post.slug)?' open':''}>
      <summary><span><b>${esc(post.title || post.slug)}</b>${deepSeekBadge(alerts.get(post.slug))}<small>${esc(dmy(post.at))} · ${post.count} ${post.count===1?'attempt':'attempts'}${state ? ' · '+esc(state) : ''}${post.title && post.title !== post.slug ? ' · '+esc(post.slug) : ''}</small></span>
      <strong>${tokenLabel(usage.total)}<small>${usage.partial?'partial':'tokens'}</small></strong></summary>
      ${postStoryLines(story)}${post.measurements.length ? `<dl class="analytics-metrics">${analyticsKeys(post.measurements).map(key => analyticsTile(key, analyticsMetric(post.measurements, key, post.count))).join('')}</dl>` : '<p class="hint">No readings.</p>'}
      ${stageDetails(post.measurements)}${analyticsAttempts(post)}</details>`;
  }).join('') : '';
  for (const el of $('analyticsPosts').querySelectorAll('details.analytics-help')) {
    el.open = folded.has(JSON.stringify([el.closest('.analytics-post').dataset.slug, el.querySelector('summary').textContent.split(' (')[0]]));
  }
}
// A build that is still running reports what it has used so far in live.json (the `live` branch, pushed every 40 s):
// shown as a running post, replaced by the ledger entry when the run finishes (editor 2026-12-04).
async function liveAnalyticsRuns() {
  try {
    const { repo } = cfg();
    const live = await api(`/repos/${repo}/contents/live.json?ref=live`).then(r => JSON.parse(utf8b64(r.content)));
    return (freshLive(live) ? live.runs || [] : []).filter(run => run.status === 'running' && Array.isArray(run.measurements) && run.measurements.length)
      .map(run => ({ at: run.started || live.updated, slug: run.slug, title: run.slug,
        kind: ['reel', 'poster', 'menu', 'study'].includes(run.kind) ? run.kind : 'carousel',
        id: `${run.id}:${run.attempt || 1}`, phase: run.phase, process: run.kind, action: run.action,
        reference_actions: run.reference_actions, status: 'running', measurements: run.measurements }));
  } catch { return [] }
}
// Model tokens per carousel, every attempt counted, against the plan's targets (Archit 2026-12-24). Finance_Repo's
// engine/token_ledger.py writes studio/post-tokens.json after every build; this page only shows it.
const KIND_TRY = { fresh: 'fresh start', rework: 'rework on saved work', continuation: 'same request went on' };   // token_ledger once_per_request (E-247)
function renderTokenGoal(book) {
  const box = $('tokenGoal');
  const posts = (book?.posts || []).filter(p => p.path === 'controller').slice(0, 8);
  box.classList.toggle('hide', !posts.length);
  if (!posts.length) return;
  const goal = book.target, open = new Set([...box.querySelectorAll('details[open]')].map(e => e.dataset.post));
  const ended = { publishable: 'finished', 'needs-repair': 'needs repair' };
  const line = (name, n, limit) => `<div class="stageLine"><div>${esc(name)}</div><div${limit && n > limit ? ' class="over"' : ''}>${tokenLabel(n)}${limit ? `<small>target ${tokenLabel(limit)}</small>` : ''}</div></div>`;
  box.innerHTML = `<h3>Tokens per finished post</h3>
    <p class="hint">Target ${tokenLabel(goal.total)}, failed attempts and repairs included. Finished in a row within it: <b>${book.streak} of 5</b>.</p>` + posts.map(p => {
    const all = p.lifetime, one = p.since_fresh;
    const models = ['deepseek', 'sol', 'opus', 'sonnet'].map(m => line({ deepseek: 'DeepSeek', sol: 'Sol', opus: 'Opus', sonnet: 'Sonnet' }[m], all.models[m]?.tokens || 0, goal[m])).join('');
    const stages = Object.entries(all.stages).map(([s, by]) => [s, Object.values(by).reduce((a, b) => a + b, 0)]).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tries = p.attempts.map((a, i) => `<div class="stageLine"><div>${i + 1}. ${esc(a.status || '')}${a.stopped ? ' at ' + esc(a.stopped) : ''}<small>${esc(ist(a.at))} · ${esc(KIND_TRY[a.kind] || a.start || '')}${a.waited ? ' · ended waiting for a limit or provider' : ''}${a.engine ? ' · engine ' + esc(a.engine) : ''}${a.counted_in ? ' · spend counted once on its request' : a.usd ? ' · $' + Number(a.usd).toFixed(3) : ''}</small></div><div>${tokenLabel(a.tokens || 0)}${a.unknown ? '<small>partly read</small>' : ''}</div></div>`).join('');
    const k = all.kinds, fp = all.first_pass;
    const split = k ? `<p class="hint">Builds: ${k.fresh} fresh · ${k.rework} rework · ${k.continuation} continuation${k.continuation === 1 ? '' : 's'} of the same request · ${k.wait} ended waiting.${fp && fp[1] ? ` First-pass acceptance <b>${fp[0]} of ${fp[1]}</b> steps (${Math.round(100 * fp[0] / fp[1])}%).` : ''}</p>` : '';
    return `<details data-post="${esc(p.slug)}"${open.has(p.slug) ? ' open' : ''}><summary><span><b>${esc(p.slug)}</b><small>${ended[p.outcome] || 'not finished'}${p.test ? ' · test' : ''} · ${all.attempts} ${all.attempts === 1 ? 'attempt' : 'attempts'}</small></span>
      <strong${all.tokens > goal.total ? ' class="over"' : ''}>${tokenLabel(all.tokens)}</strong></summary>${models}${split}
      ${one.attempts < all.attempts ? `<p class="hint">${tokenLabel(one.tokens)} since its last fresh start (${one.attempts} ${one.attempts === 1 ? 'attempt' : 'attempts'}).</p>` : ''}
      <p class="hint">Most used by: ${stages.map(([s, n]) => `${esc(s)} ${tokenLabel(n)}`).join(' · ')}. Whole reviews ${all.reviews[0]}, rechecks ${all.reviews[1]}. Model shell commands ${all.commands}${all.commands_unread ? '+' : ''}. Spend $${Number(all.usd).toFixed(2)}.</p>
      <details data-post="${esc(p.slug)}:tries"${open.has(p.slug + ':tries') ? ' open' : ''}><summary>Attempts</summary>${tries}</details></details>`;
  }).join('') + `<p class="hint">Measured from each build's receipts${book.at ? ', ' + esc(ist(book.at)) : ''}. Pictures and clips are in the dollars.</p>`;
}
// Every carousel build that failed, played again free on today's engine (Archit 2026-12-25). Finance_Repo's
// engine/replay_history.py writes studio/benchmarks/history.json; the two figures are never added together.
const REPLAY = { cleared: 'cleared', earlier: 'now stopped earlier, free', open: 'still open', other: 'stops on another finding', review: 'needs a paid review to know', outage: 'a provider was out that day', unsaved: 'the model\'s answer was not saved', untested: 'no fair replay' };
function renderFailureBook(book) {
  const box = $('failureBook');
  box.classList.toggle('hide', !book?.builds?.length);
  if (!book?.builds?.length) return;
  const open = new Set([...box.querySelectorAll('details[open]')].map(e => e.dataset.post));
  const o = book.original, posts = new Map();
  for (const b of book.builds) posts.set(b.slug, [...(posts.get(b.slug) || []), b]);
  const line = (name, n, small) => `<div class="stageLine"><div>${esc(name)}${small ? `<small>${esc(small)}</small>` : ''}</div><div>${n}</div></div>`;
  box.innerHTML = `<h3>Past failures on today's engine</h3>
    <p class="hint">Replayed free, with saved answers and stand-in pictures. Original stop cleared: <b>${o.cleared} of ${book.builds_failed}</b> builds. Whole post finished: <b>${book.completed_posts.length} of ${book.posts}</b> posts.</p>
    <details data-post="all"${open.has('all') ? ' open' : ''}><summary><span><b>${book.builds_failed} failed builds</b><small>by what happens to the original stop</small></span></summary>
    ${Object.entries(REPLAY).map(([k, name]) => line(name[0].toUpperCase() + name.slice(1), o[k] || 0)).join('')}
    ${book.worse?.length ? `<p class="hint over">Worse than the last run: ${book.worse.map(esc).join(', ')}</p>` : ''}</details>`
    + [...posts].reverse().map(([slug, rows]) => `<details data-post="${esc(slug)}"${open.has(slug) ? ' open' : ''}><summary><span><b>${esc(slug)}</b>
      <small>${rows.filter(r => r.original === 'cleared').length} of ${rows.length} cleared · ${book.completed_posts.includes(slug) ? 'finishes offline' : 'does not finish offline yet'}</small></span></summary>
      ${rows.map(r => line(`${r.stage || 'no stage'}: ${REPLAY[r.original] || r.original}`, r.completed ? 'finishes' : r.stopped_at ? 'at ' + esc(r.stopped_at) : '', ist(r.at) + ((r.lines || [])[0] ? ' · ' + r.lines[0].slice(0, 140) : ''))).join('')}</details>`).join('')
    + `<p class="hint">Engine ${esc(book.engine)}, ${esc(ist(book.at))}. It shows what code refuses, not how good real pictures or a real review would be.</p>`;
}
// Learning & Improvement (Archit 2026-12-25): sums only, no model. Builds: Finance_Repo studio/learning-board.json (engine/learning_board.py, one
// row per IST day, written after every build). Findings: learnings/index.json on the `learnings` branch, read here and never written; its texts
// come from the other account, so they are escaped, and a pull request is linked by its number only. A record that can't be read says so, never 0.
const learnData = { board: null, index: null, history: null, dev: null, milestone: null };
const indianDay = at => new Date(Number(at) + analyticsOffset).toISOString().slice(0, 10);
const SETTLED = new Set(['CLOSED', 'REJECTED', 'WITHDRAWN']);
const FIND_STATUS = { SUBMITTED: 'Submitted', REVIEWED: 'Reviewed', ACCEPTED: 'Accepted', ADAPTED: 'Adapted', DEFERRED: 'Deferred', REJECTED: 'Rejected',
  IMPLEMENTED: 'Implemented', VERIFIED: 'Verified', CLOSED: 'Closed', REOPENED: 'Reopened', WITHDRAWN: 'Withdrawn' };
const accountName = who => ({ 'account-1': 'Account 1', 'account-2': 'Account 2' })[who] || (who ? String(who) : '—');
const findingsOf = index => (Array.isArray(index?.findings) ? index.findings : []).filter(f => f && !String(f.area || '').startsWith('handoff-test'));
const criticalOf = list => list.filter(f => f.priority === 'P0' && !SETTLED.has(f.status));
function learnWindows(now = Date.now()) {              // [from, to) in ms, on Indian days
  const [week, end] = analyticsPeriod(0, now), day = analyticsDay;
  return { today: [end - day, end], yesterday: [end - 2 * day, end - day], week: [week, end], before: [week - 7 * day, week], life: [-Infinity, Infinity] };
}
function learnSum(board, [from, to]) {
  const out = {};
  for (const [d, row] of Object.entries(board?.days || {})) {
    const at = Date.parse(d + 'T00:00:00+05:30');
    if (at >= from && at < to) for (const [k, v] of Object.entries(row)) out[k] = (out[k] || 0) + v;
  }
  return out;
}
// how many findings reached this status in the window; one that reaches it twice in the window counts once
const reached = (list, status, [from, to]) => list.filter(f => (f.events || []).some(e => e.status === status && Date.parse(e.at) >= from && Date.parse(e.at) < to)).length;
// recovered builds are a level, not a sum: a window's figure is the level at its end less the level before it, and unknown without both
// `key`: cleared = the original stop is really passed (the only one called recovered, Archit 2026-12-25) · earlier = refused before reaching it · finished = whole posts
function recoveredIn(board, history, [from, to], key) {
  const level = o => o?.[key] || 0;
  const marks = Object.entries(board?.recovery || {}).map(([d, r]) => [d, level(r)]);
  if (history?.original && history.at) marks.push([indianDay(Date.parse(history.at)), level({ ...history.original, finished: history.completed_posts?.length })]);
  if (!marks.length) return null;
  const at = limit => marks.filter(([d]) => Date.parse(d + 'T00:00:00+05:30') < limit).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).at(-1)?.[1];
  if (from === -Infinity) return at(Infinity);
  const a = at(from), b = at(to);
  return a == null || b == null ? null : b - a;
}
const FROM_STEPS = Date.parse('2026-12-22T00:00:00+05:30');      // the build kept no step rows before: no "was 0" for weeks nobody recorded
const learnDollars = n => '$' + (n >= 100 ? Math.round(n) : n.toFixed(2));
const shortCount = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const count = key => ({ of: s => s[key] || 0, show: n => shortCount.format(n) });
const ratio = (top, under) => ({ of: s => s[under] ? (s[top] || 0) / s[under] : null, show: n => Math.round(100 * n) + '%', note: s => s[under] ? `${s[top] || 0} of ${s[under]}` : '' });
const LEARN_ROWS = [
  [['Carousels started', count('attempted')], ['Carousels completed', { ...count('completed'), under: s => s.needs_repair ? `${s.needs_repair} need repair` : '' }],
    ['Right first time', ratio('first_try', 'settled')], ['Reels started', count('reels_attempted')], ['Reels completed', count('reels_completed')]],
  [['Tokens per completed carousel', { of: s => s.completed ? (s.done_tokens || 0) / s.completed : null, show: n => shortCount.format(n) }],
    ['Spend per completed carousel', { of: s => s.completed ? (s.done_usd || 0) / s.completed : null, show: learnDollars }],
    ['All production tokens', count('tokens')], ['All production spend', { of: s => s.usd || 0, show: learnDollars }]],
  [['Full reviews', { ...count('reviews'), since: FROM_STEPS }], ['Targeted rechecks', { ...count('rechecks'), since: FROM_STEPS }], ['Same request paid twice', { ...count('paid_twice'), since: FROM_STEPS }],
    ['Picture or clip bought again', { ...count('rebought'), under: s => s.rebought_usd ? learnDollars(s.rebought_usd) : '' }], ['Asked again after our checks refused', { ...count('asked_again'), since: FROM_STEPS }]],
];
function learnDays(rule, end) {                         // the last seven days as small bars, today last
  const got = [...Array(7)].map((_, i) => rule.of(learnSum(learnData.board, [end - (7 - i) * analyticsDay, end - (6 - i) * analyticsDay])) || 0);
  const top = Math.max(...got);
  return top ? `<span class="days" role="img" aria-label="Last seven days: ${got.map(n => esc(rule.show(n))).join(', ')}" title="${got.map(n => esc(rule.show(n))).join(' · ')}">${got.map(n => `<i style="height:${Math.round(100 * n / top)}%"></i>`).join('')}</span>` : '';
}
function learnTable(win) {
  const cols = ['today', 'yesterday', 'week', 'life'];
  const cell = (n, show, more = '') => `<td>${n == null ? '—' : `<b>${esc(show(n))}</b>`}${more}</td>`;
  const small = t => t ? `<small>${esc(t)}</small>` : '';
  const sums = Object.fromEntries(Object.entries(win).map(([k, w]) => [k, learnSum(learnData.board, w)]));
  const groups = learnData.board ? LEARN_ROWS.map(rows => rows.map(([name, r]) => `<tr><th scope="row">${esc(name)}</th>${cols.map(k => {
    const n = r.of(sums[k]), was = r.of(sums.before);
    return cell(n, r.show, small(r.note?.(sums[k])) + small(r.under?.(sums[k])) + (k === 'week' ? small(was == null || win.before[0] < (r.since || 0) ? '' : 'was ' + r.show(was)) + learnDays(r, win.week[1]) : ''));
  }).join('')}</tr>`)) : [];
  const got = (name, of, since = 0, whole = '') => `<tr><th scope="row">${esc(name)}</th>${cols.map(k => cell(of(win[k]), n => String(n), k === 'week' && win.before[0] >= since && of(win.before) != null ? small('was ' + of(win.before)) : k === 'life' ? small(whole) : '')).join('')}</tr>`;
  const o = learnData.history?.original;
  if (o) groups.push([['Past failures recovered', 'cleared', `of ${learnData.history.builds_failed}`], ['Whole failed posts now finishing', 'finished', `of ${learnData.history.posts}`], ['Refused earlier, not recovered', 'earlier', `of ${learnData.history.builds_failed}`]]
    .map(([name, key, of]) => got(name, w => recoveredIn(learnData.board, learnData.history, w, key), 0, of)));
  if (learnData.index) {
    const list = findingsOf(learnData.index);
    const first = Math.min(...list.flatMap(f => (f.events || []).map(e => Date.parse(e.at))));
    groups.push([['Findings submitted', 'SUBMITTED'], ['Accepted', 'ACCEPTED'], ['Adapted', 'ADAPTED'], ['Rejected', 'REJECTED'], ['Fixes implemented', 'IMPLEMENTED'],
      ['Fixes verified by Account 2', 'VERIFIED']].map(([name, st]) => got(name, w => reached(list, st, w), first)));
  }
  return `<table class="learnTable"><thead><tr><td></td><th scope="col">Today</th><th scope="col">Yesterday</th><th scope="col">7 days</th><th scope="col">Lifetime</th></tr></thead>
    ${groups.map(rows => `<tbody class="grp">${rows.join('')}</tbody>`).join('')}</table>`;
}
function learnSummary(win) {                            // the day in one or two sentences, from the same sums
  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
  const say = (name, w) => {
    const s = learnSum(learnData.board, w), list = findingsOf(learnData.index);
    const parts = [`${many(s.completed || 0, 'carousel', 'carousels')} completed of ${s.attempted || 0} started`];
    if (s.reels_completed) parts.push(`${many(s.reels_completed, 'reel', 'reels')} completed`);
    parts.push(`${tokenLabel(s.tokens || 0)} tokens and ${learnDollars(s.usd || 0)} in ${many(s.builds || 0, 'build', 'builds')}`);
    if (learnData.index) parts.push(`${many(reached(list, 'SUBMITTED', w), 'finding', 'findings')} submitted`);
    return `<b>${name}:</b> ${esc(parts.join(', '))}.`;
  };
  return learnData.board ? `<p>${say('Today', win.today)}<br>${say('Yesterday', win.yesterday)}</p>` : '<p class="hint">The build figures appear after the next build.</p>';
}
function devLine(dev) {                                 // our own sessions: a running count, so a period has a figure only between two readings
  if (!dev?.total?.tokens) return '';
  const all = s => s.input + s.cache_write + s.cache_read + s.output, reads = dev.readings || [], seen = {};
  for (const r of reads.slice(0, -1)) Object.assign(seen, r.sessions);
  const before = Object.values(seen).reduce((n, s) => n + all(s), 0), prev = reads.at(-2)?.at;
  return `<h3>Building the studio</h3><p class="hint">Not part of any figure above: <b>${tokenLabel(dev.total.tokens)}</b> tokens in ${dev.total.sessions} project sessions up to ${esc(ist(dev.total.at))}.
    ${prev ? `<b>${tokenLabel(dev.total.tokens - before)}</b> of them since the reading before, ${esc(ist(prev))}.` : 'Only one reading so far, so no daily figure yet.'}</p>`;
}
function renderFindings() {
  const box = $('findList');
  if (!learnData.index) { box.innerHTML = '<p class="hint">The findings could not be read just now.</p>'; return }
  const list = findingsOf(learnData.index), show = $('findStatus').value, words = $('findQ').value.toLowerCase().split(/\s+/).filter(Boolean);
  const text = f => [f.id, f.title, f.area, f.priority, FIND_STATUS[f.status], accountName(f.owner), f.reason, ...(f.prs || []).map(n => '#' + n)].join(' ').toLowerCase();
  const rows = list.filter(f => show === 'all' || (show === 'critical' ? criticalOf([f]).length : SETTLED.has(f.status) === (show === 'closed')))
    .filter(f => { const t = text(f); return words.every(w => t.includes(w)) })
    .sort((a, b) => String(a.priority).localeCompare(String(b.priority)) || String(b.updated_at).localeCompare(String(a.updated_at)));
  const prs = f => (Array.isArray(f.prs) ? f.prs : []).filter(n => Number.isInteger(n) && n > 0).map(n => `<a href="https://github.com/${esc(cfg().repo)}/pull/${n}" target="_blank" rel="noopener">#${n}</a>`).join('') || '—';
  box.innerHTML = `<p class="hint">${rows.length} of ${list.length} shown</p>` + (rows.length ? `<table class="learnTable"><thead><tr><th scope="col">Priority</th><th scope="col">Finding</th><th scope="col">Status</th><th scope="col">PR</th></tr></thead><tbody>
    ${rows.map(f => `<tr><td${criticalOf([f]).length ? ' class="over"' : ''}><b>${esc(f.priority || '—')}</b></td><td class="what">${esc(f.title || f.id)}<small>${esc(f.area || '')}${f.reason ? ' · ' + esc(f.reason) : ''}</small></td>
      <td>${esc(FIND_STATUS[f.status] || f.status || '—')}<small>${SETTLED.has(f.status) || !f.owner ? '' : 'Next: ' + esc(accountName(f.owner)) + ' · '}${Number.isFinite(Date.parse(f.updated_at)) ? esc(dmy(f.updated_at)) : ''}</small></td><td>${prs(f)}</td></tr>`).join('')}</tbody></table>` : '')
    + ((learnData.index.assignments || []).some(a => ['ASSIGNED', 'DELIVERED'].includes(a.status) && !String(a.area || '').startsWith('handoff-test'))
      ? `<p class="hint">Given to Account 2: ${learnData.index.assignments.filter(a => ['ASSIGNED', 'DELIVERED'].includes(a.status) && !String(a.area || '').startsWith('handoff-test')).map(a => esc(`${a.title} (${a.status.toLowerCase()})`)).join(' · ')}</p>` : '');
}
// The five-post milestone (Archit 2026-12-26): studio/benchmarks/milestone.json is the scorecard's own verdict, printed as it stands and never counted again here
const STORY_STATE = { certified: 'Certified', 'needs-repair': 'Needs repair', failed: 'Failed', building: 'Building', queued: 'Queued' };
function milestoneBlock(m) {
  if (!m?.now || !m.targets) return '<h3>Five-post milestone</h3><p class="hint">No record yet. It appears after the scorecard\'s first count.</p>';
  const n = m.now, t = m.targets, started = (m.stories || []).filter(s => s.state !== 'queued');
  const all = m.all;
  const cell = (v, show, met) => `<td${v != null && !met(v) ? ' class="over"' : ''}><b>${v == null ? '—' : esc(show(v))}</b></td>`;
  const row = (name, key, show, limit, met) => `<tr><th scope="row">${esc(name)}<small>target ${esc(limit)}</small></th>${cell(n[key], show, met)}${all ? cell(all[key], show, met) : ''}</tr>`;
  const story = s => `<tr><th scope="row">${esc(s.title || s.slug)}<small>${esc(STORY_STATE[s.state] || s.state || '')}${s.why ? ' · ' + esc(s.why) : ''}</small></th><td>${esc(s.attempts ?? '—')}</td><td>${s.tokens == null ? '—' : tokenLabel(s.tokens)}</td><td>${s.usd == null ? '—' : learnDollars(s.usd)}</td><td>${esc(s.reader ?? '—')}</td></tr>`;
  return `<h3>Five-post milestone</h3><p><b>${esc(n.in_a_row ?? 0)} of ${esc(t.posts)}</b> certified in a row${n.passed ? '. Milestone reached.' : '.'}</p>
    <table class="learnTable" id="learnGoal"><thead><tr><td></td><th scope="col">This run</th>${all ? '<th scope="col">All since start</th>' : ''}</tr></thead><tbody>
    ${row('Tokens per certified post', 'tokens_per_post', tokenLabel, 'at most ' + tokenLabel(t.tokens), v => v <= t.tokens)}
    ${row('Attempts', 'attempts', String, `at most ${t.attempts} over ${t.posts} posts`, v => v <= t.attempts)}
    ${row('Spend per certified post', 'usd_per_post', learnDollars, 'at most ' + learnDollars(t.usd), v => v <= t.usd)}
    ${row('Lowest reader score', 'reader_lowest', String, `at least ${t.reader} of 5`, v => v >= t.reader)}
    ${row('Unnecessary repeat purchases', 'repeats', String, String(t.repeats), v => v <= t.repeats)}</tbody></table>
    ${started.length ? `<details class="analytics-help" id="learnStories"${$('learnStories')?.open ? ' open' : ''}><summary>Every story since the start (${started.length})</summary><table class="learnTable"><thead><tr><td></td><th scope="col">Tries</th><th scope="col">Tokens</th><th scope="col">Spend</th><th scope="col">Reader</th></tr></thead><tbody>${started.map(story).join('')}</tbody></table></details>` : ''}
    <p class="hint">${m.opening_story ? '' : 'The first story is not chosen yet. '}This run is the latest certified posts in a row, with their failed attempts.${m.opened ? ` Counting since ${esc(ist(m.opened))}.` : ''}${m.at ? ` Updated ${esc(ist(m.at))}.` : ''}</p>`;
}
// Before and after: the same day rows over three spans. The first is fixed, the week before code took over steering a build.
const AGENT_WEEK = ['2026-12-15', '2026-12-22'].map(d => Date.parse(d + 'T00:00:00+05:30'));
const per = (top, show) => ({ of: s => s.completed && s[top] != null ? s[top] / s.completed : null, show });
const CHANGE_ROWS = [
  ['Carousels completed', { of: s => s.completed || 0, show: String }, 'finished with every check passed'],
  ['Tokens per completed carousel', per('done_tokens', n => shortCount.format(n)), 'its own failed builds included'],
  ['All tokens per completed carousel', per('tokens', n => shortCount.format(n)), 'unfinished posts included'],
  ['All spend per completed carousel', per('usd', learnDollars), 'unfinished posts included'],
  ['Builds per completed carousel', per('done_builds', n => n.toFixed(1)), 'its own failed builds included'],
  ['Right first time', ratio('first_try', 'settled'), 'whole carousels'],
  ['Steps right on the first answer', ratio('steps_first', 'steps'), 'recorded since 22 December'],
];
function changeTable(now = Date.now()) {
  if (!learnData.board) return '';
  const end = analyticsPeriod(0, now)[1], day = analyticsDay, spans = [AGENT_WEEK, [Math.max(end - 6 * day, AGENT_WEEK[1]), end - 3 * day], [end - 3 * day, end]];
  const date = at => new Date(at + analyticsOffset).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), label = ([a, b]) => `${date(a)} to ${date(b - day)}`;
  const sums = spans.map(w => learnSum(learnData.board, w));
  const h = learnData.history, marks = Object.entries(learnData.board.recovery || {}).map(([d, r]) => [d, r]);
  if (h?.original && h.at) marks.push([indianDay(Date.parse(h.at)), { cleared: h.original.cleared || 0, failed: h.builds_failed }]);
  const level = ([, to]) => marks.filter(([d]) => Date.parse(d + 'T00:00:00+05:30') < to).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).at(-1)?.[1];
  const cell = (n, show, note) => `<td>${n == null ? '—' : `<b>${esc(show(n))}</b>`}${note ? `<small>${esc(note)}</small>` : ''}</td>`;
  return `<h3>Before and after</h3><table class="learnTable" id="learnChange"><thead><tr><td></td>${spans.map(w => `<th scope="col">${esc(label(w))}</th>`).join('')}</tr></thead><tbody>
    ${CHANGE_ROWS.map(([name, r, hint]) => `<tr><th scope="row"><span>${esc(name)}</span><small>${esc(hint)}</small></th>${sums.map(s => cell(r.of(s), r.show, r.note?.(s))).join('')}</tr>`).join('')}
    <tr><th scope="row"><span>Past failures recovered so far</span><small>in a free replay</small></th>${spans.map(level).map(r => cell(r?.cleared, String, r ? `of ${r.failed}` : '')).join('')}</tr></tbody></table>`;
}
function renderLearning() {
  $('learnCard').classList.toggle('hide', !learnData.board && !learnData.index);
  const win = learnWindows(), critical = criticalOf(findingsOf(learnData.index)), h = learnData.history, b = learnData.board;
  const open = $('learnHow')?.open;
  $('learnBoard').innerHTML = `${learnData.index ? `<p${critical.length ? ' class="over"' : ''}><b>${critical.length ? `${critical.length} critical ${critical.length === 1 ? 'issue' : 'issues'} open` : 'No critical issue open'}</b></p>` : ''}
    ${learnSummary(win)}${milestoneBlock(learnData.milestone)}${changeTable()}<h3>Day by day</h3>${learnTable(win)}${devLine(learnData.dev)}
    <details class="analytics-help" id="learnHow"${open ? ' open' : ''}><summary>How these are counted</summary><ul>
      <li>Days are Indian days. Lifetime starts ${b?.since ? esc(dmy(b.since + 'T12:00:00+05:30')) : 'with the first record'}, when usage was first recorded. Test posts are included. Under 7 days: the seven days before, and one bar per day.</li>
      <li>Before and after: until 21 December agents steered every build. From 22 December code did, so most of the drop in tokens after the first column comes from that change.</li>
      <li>Completed means finished with every check passed. A post that ended needing repair is not completed. Its tokens and spend include all its failed builds.</li>
      <li>Right first time: finished clean with no failed build before, out of the posts started in that period that have ended or failed once.</li>
      <li>Before 22 December an agent steered each build, which made token totals far larger, and reviews and refused answers were not recorded.${b ? ` ${learnSum(b, win.life).unread || 0} builds have a meter that nobody read, so their totals are a minimum.` : ''}</li>
      <li>Picture or clip bought again: for the same place in the post. Its brief may have changed, so not every one was a waste.</li>
      <li>Asked again: a second answer from the same stage in one build. A provider's own retries are not in it.</li>
      ${h?.original ? `<li>Past failures recovered: ${h.original.cleared} of ${h.builds_failed} failed builds truly get past the point where they first stopped, in a free replay. ${h.original.earlier} more are refused at an earlier step, so nobody knows yet whether the original problem is gone: they are not recovered. Whole posts finishing offline are a third figure. None of the three are added together. A dash means no replay reading before that period.</li>` : ''}
      <li>Findings count once per status in each period. Critical means priority P0 and not closed, rejected or withdrawn.</li></ul>
      <p class="hint">${b?.at ? `Last build in these figures: ${esc(ist(b.at))}. ` : ''}Counted by code from saved records.</p></details>`;
  renderFindings();
}
async function loadLearnings() {
  return api(`/repos/${cfg().repo}/contents/learnings/index.json?ref=learnings`, { headers: { Accept: 'application/vnd.github.raw+json' } });
}
$('findQ').oninput = renderFindings;
$('findStatus').onchange = renderFindings;
async function loadAnalytics(quiet) {
  const serial = ++analyticsLoad;
  const refresh = $('analyticsRefresh');
  clearTimeout(analyticsTimer);
  refresh.disabled = true;
  if (quiet !== true) $('analyticsSummary').innerHTML = '<div class="empty">Loading…</div>';
  try {
    const [from, to] = analyticsPeriod(0);
    const [ledger, monthly, running, goal, dev, failures, board, findings, milestone, previews] = await Promise.all([
      usageFile('studio/carousel-usage.json').catch(error => { if (error.status === 404) return {}; throw error; }),
      monthlyAnalytics(from - 7 * analyticsDay, to),
      liveAnalyticsRuns(),
      usageFile('studio/post-tokens.json').catch(() => null),
      usageFile('studio/dev-usage.json').catch(() => null),
      usageFile('studio/benchmarks/history.json').catch(() => null),
      usageFile('studio/learning-board.json').catch(() => null),
      loadLearnings().catch(() => null),
      usageFile('studio/benchmarks/milestone.json').catch(() => null),
      usageFile('studio/previews/index.json').catch(() => null)
    ]);
    if (serial !== analyticsLoad) return;
    const finished = { ...ledger.runs, ...monthly };
    const titles = new Map((previews?.carousels || []).filter(e => e.kind !== 'poster' && e.title).map(e => [e.slug, e.title]));
    analyticsRuns = [...Object.entries(finished).map(([id, run]) => ({ id, ...run })), ...running.filter(run => !Object.hasOwn(finished, run.id))].map(run => ownStory(run, titles));
    analyticsBook = goal; analyticsFailures = failures;
    renderAnalytics();
    Object.assign(learnData, { board, index: findings, history: failures, dev, milestone });
    try { renderLearning() } catch { $('learnCard').classList.add('hide') }
    try { renderTokenGoal(goal) } catch { $('tokenGoal').classList.add('hide') }
    try { renderFailureBook(failures) } catch { $('failureBook').classList.add('hide') }
    analyticsTimer = setTimeout(() => { if (store.get(K.tab)==='studio' && subOf('studio')==='analytics' && !document.hidden) loadAnalytics(true) }, running.length ? 40000 : 180000);
  } catch (error) {
    if (serial !== analyticsLoad) return;
    analyticsRuns = [];
    $('analyticsSummary').innerHTML = `<div class="empty">${error.status === 404 ? 'Usage tracking is waiting for its first build.' : esc(error.message || 'Could not read analytics.')}</div>`;
    $('analyticsPosts').innerHTML = '';
  } finally {
    if (serial === analyticsLoad) refresh.disabled = false;
  }
}
$('analyticsPeriod').onchange = renderAnalytics;
$('analyticsFormat').onchange = renderAnalytics;
$('analyticsRefresh').onclick = () => loadAnalytics();
$('openAnalytics').onclick = () => { store.set('rm.sub.studio', 'analytics'); showTab('studio'); window.scrollTo(0, 0) };

let usageBusy = false;
if ($('walletRefresh')) $('walletRefresh').onclick = () => $('usageGo').click();
$('usageGo').onclick = async () => {        // editor 2026-11-28: "refresh … doesn't take a response" — show every step, never sit silent
  if (usageBusy) return;
  const b = $('usageGo'), wallet = $('walletRefresh') || b; usageBusy = true; wallet.disabled = b.disabled = true; b.textContent = 'Checking…';
  const done = (kind, html) => { usageBusy = false; wallet.disabled = b.disabled = false; b.textContent = 'Refresh'; if (html) msg('usageMsg', kind, html); else clearMsg('usageMsg') };
  msg('usageMsg', 'info', 'Asking GitHub to refresh usage…');
  const t0 = Date.now();
  try {
    await api(`/repos/${cfg().repo}/dispatches`, { method: 'POST', body: JSON.stringify({ event_type: 'usage-refresh' }) });
  } catch (e) {
    return done('err', e.status === 403 || e.status === 404 ? 'Your GitHub token needs "Contents: Read and write" on Finance_Repo to refresh — it also updates by itself every 3 hours.' : esc(e.message || 'Could not start the check.'));
  }
  msg('usageMsg', 'info', 'Checking… 0s (usually 20–40s)');
  const tick = async () => {
    const secs = Math.round((Date.now() - t0) / 1000);
    msg('usageMsg', 'info', `Checking… ${secs}s (usually 20–40s)`);
    try { await loadUsage(true) } catch {}
    const refreshed = updated => updated && Date.parse(updated) >= Math.floor(t0 / 1000) * 1000;
    if ([lastDeepSeekUsage, lastBytePlusUsage].every(refreshed)) {
      const missing = Array.from(document.querySelectorAll('#walletSummary strong')).some(el => !/\d/.test(el.textContent));
      if (missing) return done('info', 'One or more balances unavailable.');
      done('ok', [lastUsage, lastCodexUsage].every(refreshed) ? 'Usage refreshed.' : 'Balances updated.');
      return setTimeout(() => clearMsg('usageMsg'), 4000);
    }
    if (Date.now() - t0 > 150000) {
      const waiting = [['Claude', lastUsage], ['Codex', lastCodexUsage], ['DeepSeek', lastDeepSeekUsage], ['BytePlus', lastBytePlusUsage]]
        .filter(([, updated]) => !refreshed(updated)).map(([name]) => name).join(', ');
      return done('info', `Still waiting for a new reading from ${waiting}.`);
    }
    setTimeout(tick, 8000);
  };
  setTimeout(tick, 12000);
  const sec = setInterval(() => { if (!usageBusy) return clearInterval(sec); const el = $('usageMsg'); if (/^Checking… \d+s/.test(el.textContent)) el.textContent = el.textContent.replace(/\d+s/, Math.round((Date.now() - t0) / 1000) + 's') }, 1000);
};
function refreshVisibleUsage() {
  if (!document.hidden && !usageBusy && store.get(K.tab) === 'today') { redrawSchedule?.(); loadUsage() }
}
document.addEventListener('visibilitychange', refreshVisibleUsage);
setInterval(refreshVisibleUsage, 60000);

function showTab(t) {
  t = OLDTAB[t] || t; if (!TITLE[t]) t = 'today';
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
  document.querySelectorAll('[data-pane]').forEach(p => p.classList.toggle('hide', p.dataset.pane !== t));
  store.set(K.tab, t);
  $('pageTitle').textContent = TITLE[t]; $('pageTitle').classList.remove('hide');
  clearInterval(statusTimer);
  if (t === 'today') { loadPlan(); loadUsage() }
  if (SUBS[t]) showSub(t, subOf(t));
}
// Notes: a plain textpad. Typing saves on this device at once; ~15 s after you stop (and when you leave the page) it syncs
// to Finance_Repo notes/notes.txt, so every device shows the same text (contract: studio/schedule/README.md § Notes).
const NOTES_PATH = 'notes/notes.txt';
let notesBusy = false, notesTimer = 0;
const notesStatus = t => { const el = $('notesSaved'); if (el) el.textContent = t };
async function notesRemote() {
  const { repo, branch } = cfg();
  try { return utf8b64((await api(`/repos/${repo}/contents/${NOTES_PATH}?ref=${encodeURIComponent(branch)}`)).content) }
  catch (e) { if (e.status === 404) return null; throw e }
}
async function syncNotes() {
  const el = $('notesPad'); if (!el || notesBusy || !cfg().tok) return;
  notesBusy = true; notesStatus('Syncing…');
  try {
    const local = el.value, base = store.get('rm.notes.base'), remote = await notesRemote();
    let out = local, push = false;
    if (remote === null) push = !!local.trim();
    else if (remote === local) out = local;
    else if (local === base) out = remote;                       // nothing new here: take the other device's text
    else if (remote === base) push = true;                       // only this device changed
    else { out = remote + '\n\n— from this device —\n' + local; push = true }   // both changed: keep everything
    if (push) await commitFiles([], 'rm-inbox: notes', null, async () => [{ path: NOTES_PATH, b64: b64utf8(out) }]);
    if (el.value !== local) { notesStatus('Saved'); notesBusy = false; return syncNotes() }   // typed meanwhile: go again
    if (out !== el.value) el.value = out;
    store.set('rm.notes', out); store.set('rm.notes.base', out); notesStatus('Synced');
  } catch (e) { notesStatus('Saved here · will sync later') }
  notesBusy = false;
}
function loadNotes() {
  const el = $('notesPad'); if (!el) return;
  if (!el.dataset.ready) {
    el.dataset.ready = '1'; el.value = store.get('rm.notes');
    el.addEventListener('input', () => {
      store.set('rm.notes', el.value); notesStatus('Saved here'); clearTimeout(notesTimer); notesTimer = setTimeout(syncNotes, 15000);
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (el.value !== store.get('rm.notes.base')) syncNotes() } else if (!el.closest('.hide')) syncNotes() });
  }
  syncNotes();
}
function showSub(g, s) {
  store.set('rm.sub.' + g, s);
  const pane = document.querySelector(`[data-pane="${g}"]`);
  pane.querySelectorAll('[data-sub]').forEach(d => d.classList.toggle('hide', d.dataset.sub !== s));
  pane.querySelectorAll(`[data-seg="${g}"] button`).forEach(b => {
    b.classList.toggle('on', b.dataset.s === s);
    if (b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', b.dataset.s === s);
  });
  clearInterval(statusTimer);
  if (['schedule', 'news'].includes(s)) loadPlan();
  if (s === 'bookmarks') loadBookmarks();
  if (s === 'pop') loadPop();
  if (s === 'palettes') loadPal();
  if (s === 'voice') loadVoice();
  if (s === 'posts') loadReels();
  if (s === 'trials') loadTrials();
  if (s === 'analytics') loadAnalytics();
  if (s === 'notes') loadNotes();
  if (s === 'library') loadLibrary();
  if (s === 'mine') loadMyRefs();
  if (s === 'rules') loadRules();
  if (s === 'checks') loadGates();
  if (s === 'playbook') loadPlaybook();
  if (s === 'strategy') loadStrategy();
  if (s === 'status') { loadStatus(); statusTimer = setInterval(loadStatus, 15000) }
}
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { showTab(b.dataset.tab); window.scrollTo({ top: 0 }) });
document.querySelectorAll('[data-seg] button').forEach(b => b.onclick = () => showSub(b.parentElement.dataset.seg, b.dataset.s));

// swipe left / right anywhere on a tab to move to the next / previous tab (phone). The page follows the finger once the
// drag is clearly sideways, so it's easy to start anywhere on the body — over cards, text fields (unless you're typing
// in one) and thumbnails. Ignored only inside the carousel strips (they scroll sideways), videos (scrubbing) and selects.
const TABS = [...document.querySelectorAll('.tabs button')].map(b => b.dataset.tab);
let sw = null;
// Typing stays put (editor 2026-11-28: "whenever I start writing the text for artwork it goes up or down or moves the view").
// While a text field has focus: no tab swipes, the fixed bottom bars step aside for the keyboard (body.typing), and any
// layout shift above the field (the live bar refreshing, the artwork prompt, a list redraw) is cancelled by scrolling back
// by the same amount, so the field never moves under your thumb. Your own scrolling is left alone.
const TYPEABLE = 'textarea,input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])';
const typingIn = () => { const a = document.activeElement; return a && a.matches && a.matches(TYPEABLE) ? a : null };
let tyEl = null, tyTop = 0, tyY = 0, tyRaf = 0;
function typingWatch() {
  const el = typingIn();
  if (!el || el !== tyEl || !el.isConnected) { tyEl = null; tyRaf = 0; return }
  const top = el.getBoundingClientRect().top, y = window.scrollY;
  if (y !== tyY) { tyY = y; tyTop = top }                              // you (or the keyboard) scrolled: new resting place
  else if (Math.abs(top - tyTop) > 1) { window.scrollBy(0, top - tyTop); tyY = window.scrollY; tyTop = el.getBoundingClientRect().top }   // the page shifted: undo it
  tyRaf = requestAnimationFrame(typingWatch);
}
document.addEventListener('focusin', e => {
  if (!e.target.matches || !e.target.matches(TYPEABLE)) return;
  document.body.classList.add('typing');
  tyEl = e.target; tyY = window.scrollY; tyTop = tyEl.getBoundingClientRect().top;
  if (!tyRaf) tyRaf = requestAnimationFrame(typingWatch);
});
document.addEventListener('focusout', () => setTimeout(() => { if (!typingIn()) { document.body.classList.remove('typing'); if (bmRedrawLater) { bmRedrawLater = false; drawBookmarks() } } }, 120));
const curPane = () => document.querySelector(`[data-pane="${store.get(K.tab) || 'today'}"]`);
document.addEventListener('touchstart', e => {
  const t = e.target;
  if (e.touches.length !== 1 || !cfg().tok || t.closest('select,video,.strip,.sheet,.lightbox,[data-noswipe]') || typingIn()) { sw = null; return }
  sw = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now(), axis: '', dx: 0, pane: curPane() };
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!sw) return;
  if (e.touches.length !== 1) { springBack(); sw = null; return }
  const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
  if (!sw.axis) {
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
    sw.axis = Math.abs(dx) > Math.abs(dy) * 1.1 ? 'x' : 'y';
    if (sw.axis === 'y') { sw = null; return }
  }
  if (e.cancelable) e.preventDefault();                       // sideways drag is ours: no page drift
  const i = TABS.indexOf(store.get(K.tab) || 'today'), edge = (dx > 0 && i === 0) || (dx < 0 && i === TABS.length - 1);
  sw.dx = dx;
  if (sw.pane) { sw.pane.style.transition = ''; sw.pane.style.transform = `translateX(${dx * (edge ? 0.15 : 0.45)}px)`; sw.pane.style.opacity = String(1 - Math.min(0.35, Math.abs(dx) / 900)) }
}, { passive: false });
function springBack() {
  const p = sw && sw.pane; if (!p) return;
  p.style.transition = 'transform .2s cubic-bezier(.2,.8,.2,1), opacity .2s'; p.style.transform = ''; p.style.opacity = '';
  setTimeout(() => p.style.transition = '', 220);
}
document.addEventListener('touchcancel', () => { springBack(); sw = null }, { passive: true });
document.addEventListener('touchend', e => {
  if (!sw) return;
  const s = sw; sw = null;
  if (s.axis !== 'x') return;
  const dx = e.changedTouches[0].clientX - s.x, dt = Math.max(1, Date.now() - s.at), fast = Math.abs(dx) / dt > 0.35;
  const i = TABS.indexOf(store.get(K.tab) || 'today'), j = i + (dx < 0 ? 1 : -1);
  if ((Math.abs(dx) < 45 && !(fast && Math.abs(dx) > 20)) || j < 0 || j >= TABS.length) { sw = s; springBack(); sw = null; return }
  if (s.pane) { s.pane.style.transform = ''; s.pane.style.opacity = '' }
  showTab(TABS[j]); window.scrollTo({ top: 0 });
  const pane = document.querySelector(`[data-pane="${TABS[j]}"]`);
  if (pane) { pane.style.transition = ''; pane.style.transform = `translateX(${dx < 0 ? 40 : -40}px)`; pane.style.opacity = '.5'; requestAnimationFrame(() => requestAnimationFrame(() => { pane.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1), opacity .22s'; pane.style.transform = ''; pane.style.opacity = ''; setTimeout(() => pane.style.transition = '', 260) })) }
}, { passive: true });
// feels like an app: no pinch zoom (iOS ignores user-scalable=no in Safari); double-tap zoom is off via touch-action in the CSS
['gesturestart', 'gesturechange'].forEach(ev => document.addEventListener(ev, e => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', e => { if (e.touches.length > 1 && e.cancelable) e.preventDefault() }, { passive: false });

// "Your references" on the References tab: everything you sent — waiting, downloaded, studied — newest first; tap = the post
const myRefAdded = {};
async function loadMyRefs() {
  const box = $('myRefs'); if (!box || !cfg().tok) return;
  try {
    const { repo, branch } = cfg();
    const [j, tree, audit] = await Promise.all([fileText('references/index.json').then(JSON.parse).catch(() => ({ cards: [] })),
      api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`), fileText('references/audit.txt').catch(() => '')]);
    // library health (engine/reference_audit.py): learned by its agents, or exactly what's missing
    const health = {}; audit.split('\n').forEach(l => { const m = l.match(/^([✓✗]) (\S+)\s+\S+\s+(.*)$/); if (m) health[m[2]] = [m[1] === '✓', m[3]] });
    const head = audit.split('\n')[0] || '';
    const paths = tree.tree.filter(t => t.type === 'blob').map(t => t.path);
    const queued = paths.filter(p => /^references\/queue\/[^/]+\.json$/.test(p));
    const qs = await Promise.all(queued.map(async p => { try { return { p, m: JSON.parse(await fileText(p)), err: paths.includes(p.replace(/\.json$/, '.error.txt')) } } catch { return null } }));
    const rows = [];
    for (const q of qs.filter(Boolean)) rows.push({ when: q.m.added || '', href: q.m.url || '', title: q.m.url || (q.m.names || [q.m.name])[0] || 'upload', state: q.err ? ['err', 'Failed — see Status'] : ['wait', 'Waiting for the download'], learn: q.m.learn_for });
    const cards = (j.cards || []).filter(c => c.id !== 'golden-reel-v3');
    const added = Object.fromEntries(await Promise.all(cards.map(async c => {          // the sent date lives in references/inbox/<id>.json
      if (c.added) return [c.id, c.added];
      if (!myRefAdded[c.id]) myRefAdded[c.id] = fileText(`references/inbox/${c.id}.json`).then(t => JSON.parse(t).added || '').catch(() => '');
      return [c.id, await myRefAdded[c.id]];
    })));
    for (const c of cards) { const h = health[c.id];
      rows.push({ when: added[c.id] || '', id: c.id, href: /^https?:/.test(c.src || '') ? c.src : '', title: c.note || c.id,
        state: h ? (h[0] ? ['ok', 'Learned · ' + h[1].replace(/^learned · /, '')] : ['wait', 'Not learned yet: ' + h[1] + ' (next /study fixes it)']) : (c.studied ? ['ok', 'Studied'] : ['wait', 'Downloaded · waiting for /study']),
        learn: c.learn_for, kind: c.kind }) }
    rows.sort((a, b) => (b.when || '').localeCompare(a.when || ''));
    $('myRefsCount').textContent = rows.length;
    if (head) msg('myRefsMsg', /^PASS/.test(head) ? 'ok' : 'err', /^PASS/.test(head) ? `Library: every reference learned (${esc(head.split('·')[2] || '').trim()})` : `Library: ${esc(head.replace(/^FAIL · reference audit · /, ''))} — run /study in Claude Code to finish learning them.`);
    box.innerHTML = rows.map(r => `<div class="item myref"${r.href ? ` data-href="${esc(r.href)}"` : ''}><span class="dot ${r.state[0]}"></span><div style="min-width:0;flex:1">
        <div class="t" style="font-size:14px">${esc(r.id || r.title)}${r.kind && r.kind !== 'reel' ? ` <span class="tag">${esc(r.kind)}</span>` : ''}${r.learn && r.learn !== 'auto' ? ` <span class="tag" style="background:var(--brand);color:#fff;box-shadow:none">${esc(LEARN_NAME[r.learn] || r.learn)}</span>` : ''}</div>
        <div class="s">${esc(r.state[1])}${r.id && r.title !== r.id ? ' · “' + esc(r.title.slice(0, 60)) + '”' : ''}</div>
        ${r.id ? `<div class="reroute" style="margin-top:6px"><span class="s">Who learns:</span> ${learnSelect(r.learn, `data-rid="${esc(r.id)}" style="width:auto;max-width:100%;padding:4px 8px;font-size:13px;margin-top:4px"`)}</div>` : ''}</div>${r.href ? '<span class="go2">Open ↗</span>' : ''}</div>`).join('') || '<div class="empty">Nothing sent yet.</div>';
    box.querySelectorAll('.myref[data-href]').forEach(el => el.onclick = e => { if (e.target.closest('.reroute')) return; window.open(el.dataset.href, '_blank', 'noopener') });
    box.querySelectorAll('select[data-rid]').forEach(sel => { sel.onclick = e => e.stopPropagation(); sel.onchange = () => reroute(sel.dataset.rid, sel.value, sel) });
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>` }
}

// change who learns from a reference already in the library → a route item in the queue; the inbox Action applies it
// and /study runs that agent's learn pass on it
async function reroute(id, learn, sel) {
  sel.disabled = true;
  try {
    const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
    await commitFiles([{ path: `references/queue/route-${ts}-${id}.json`, b64: b64utf8(JSON.stringify({ route: id, action: 'reference-reroute', learn_for: learn, added: new Date().toISOString() }, null, 2) + '\n') }],
      `rm-inbox: ${id} → learns: ${learn}`);
    msg('myRefsMsg', 'ok', `${esc(id)} → <b>${esc(LEARN_NAME[learn] || learn)}</b>. Saved; the studio picks it up at the next /study.`);
  } catch (e) { msg('myRefsMsg', 'err', 'Could not save: ' + esc(e.message)) } finally { sel.disabled = false }
}

// ---------- tab 1: references ----------
const SRC = [[/(^|\.)(x|twitter)\.com$/, 'x'], [/(^|\.)instagram\.com$/, 'ig'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'yt']];
const srcOf = u => { try { const h = new URL(u).hostname; return (SRC.find(([re]) => re.test(h)) || [0, 'web'])[1] } catch { return null } };
// Learning center (editor 2026-11-27): which agent learns from a link/screenshot — Finance_Repo .claude/commands/study.md
// routes on learn_for. First option = let the AI decide (the studier reads it and picks the agents it teaches best).
const LEARN = [['auto', 'Let the AI decide (picks the right agents)'],
  ['poster', 'Poster artist — covers, posters, illustration style'], ['carousel', 'Carousel builder — slide formats & layouts'],
  ['color', 'Colorist — palette, colour & grade'], ['script', 'Storyteller — script, hooks in words, story'],
  ['hook', 'Hook director — the visual hook, opening seconds'], ['second', 'Hook director — second frames after the hook'],
  ['explainer', 'Explainer director — charts & explainer scenes'], ['setpiece', 'Set-piece director — big bespoke animations'],
  ['motion', 'Motion design — kinetic type, 3D, effects'], ['broll', 'B-roll artist — cinematic B-roll & metaphors'],
  ['pacing', 'Pacer — rhythm & timing'], ['transitions', 'Transitioner — transitions & easing']];
const learnSelect = (val, attrs = '') => `<select class="learn" ${attrs}>${LEARN.map(([v, l]) => `<option value="${v}"${v === (val || 'auto') ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
const LEARN_NAME = Object.fromEntries(LEARN.map(([v, l]) => [v, v === 'auto' ? 'AI decides' : v === 'second' ? 'Hook director (second frames)' : l.split(' —')[0]]));
let links = []; // [{url, note, learn}]
function parseLinks() {
  const urls = [...new Set(($('links').value.match(/https?:\/\/[^\s<>"']+/g) || []).map(u => u.replace(/[),.]+$/, '')))];
  const old = Object.fromEntries(links.map(l => [l.url, l]));
  links = urls.filter(srcOf).map(url => ({ url, note: (old[url] || {}).note || '', learn: (old[url] || {}).learn || 'auto' }));
  $('linkCards').innerHTML = links.map((l, i) => `<div class="link"><div class="u"><span class="src">${srcOf(l.url)}</span>${esc(l.url)}</div>
    <input data-i="${i}" placeholder="what I like: …" value="${esc(l.note)}">
    <label style="margin:10px 0 4px">Which agent learns from this?</label>${learnSelect(l.learn, `data-li="${i}"`)}</div>`).join('');
  $('linkCards').querySelectorAll('input').forEach(inp => inp.oninput = () => links[inp.dataset.i].note = inp.value);
  $('linkCards').querySelectorAll('select[data-li]').forEach(sel => sel.onchange = () => links[sel.dataset.li].learn = sel.value);
  $('sendLinks').disabled = !links.length;
  $('sendLinks').textContent = links.length > 1 ? `Send ${links.length} links to learn` : 'Send to learn';
}
$('links').oninput = parseLinks;
$('sendLinks').onclick = async () => {
  const btn = $('sendLinks'); btn.disabled = true; clearMsg('linksMsg');
  const ts = stamp(), tags = tagList($('tags').value), added = new Date().toISOString();
  const files = links.map((l, i) => ({ path: `references/queue/${ts}${links.length > 1 ? '-' + (i + 1) : ''}.json`,
    b64: b64utf8(JSON.stringify({ url: l.url, action: 'reference-send-links', note: l.note.trim(), tags, learn_for: l.learn || 'auto', added }, null, 2) + '\n') }));
  try {
    await commitFiles(files, `inbox: ${files.length} reference link${files.length > 1 ? 's' : ''}`, p => bar('linksBar', p));
    clearMsg('shareMsg'); msg('linksMsg', 'ok', `Sent ${files.length} link${files.length > 1 ? 's' : ''}. The download usually takes 1–3 minutes — watch the Status tab.`);
    $('links').value = ''; $('tags').value = ''; parseLinks();
  } catch (e) { msg('linksMsg', 'err', esc(e.message)); btn.disabled = false }
  bar('linksBar', null);
};
// one upload card for a reel, an image or a carousel (pictures + videos in swipe order)
const MAX_FILES = 20, MAX_TOTAL = 150 * 1024 * 1024;
const readB64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => rej(new Error('Could not read the file on this device.')); r.readAsDataURL(f) });
let ups = []; // [{kind:'image'|'video', blob, name, url, ext}]
const upKind = () => !ups.length ? '' : ups.length === 1 ? (ups[0].kind === 'video' ? 'reel' : 'image') : 'carousel';
const isVideo = f => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name || '');
const isImage = f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.name || '');
async function addUploads(list) {
  clearMsg('vidMsg');
  for (const f of [...list]) {
    if (ups.length >= MAX_FILES) { msg('vidMsg', 'err', `The limit is ${MAX_FILES} files per reference.`); break }
    if (isVideo(f) || f.type === 'image/gif') {
      if (f.size > MAX_VIDEO) { msg('vidMsg', 'err', `${esc(f.name)} is ${(f.size / 1048576).toFixed(0)} MB. The limit is 90 MB per video — trim it or export at 1080p.`); continue }
      const ext = f.type === 'image/gif' ? 'gif' : ((f.name || '').match(/\.(mp4|mov|m4v|webm)$/i) || [, 'mp4'])[1].toLowerCase();
      ups.push({ kind: 'video', blob: f, name: f.name || `video.${ext}`, url: URL.createObjectURL(f), ext });
    } else if (isImage(f)) {
      try { const blob = await compress(f); ups.push({ kind: 'image', blob, name: f.name || 'image.jpg', url: URL.createObjectURL(blob), ext: 'jpg' }) }
      catch { msg('vidMsg', 'err', `Couldn’t read ${esc(f.name || 'an image')} — try a PNG or JPEG.`) }
    } else msg('vidMsg', 'err', `${esc(f.name || 'That file')} isn’t a video or picture.`);
  }
  drawUploads();
}
function drawUploads() {
  const total = ups.reduce((n, u) => n + u.blob.size, 0), k = upKind();
  const nv = ups.filter(u => u.kind === 'video').length, ni = ups.length - nv;
  $('upKind').innerHTML = k ? `Studio reads this as <b>${k}</b>${k === 'carousel' ? ` · ${ni} picture${ni === 1 ? '' : 's'}, ${nv} video${nv === 1 ? '' : 's'}` : ''} · ${(total / 1048576).toFixed(1)} MB` : '';
  $('upThumbs').innerHTML = ups.map((u, i) => `<div class="th">${u.kind === 'video' ? `<video src="${u.url}#t=0.1" muted playsinline preload="metadata"></video><span class="ty">VIDEO</span>` : `<img src="${u.url}" alt="">`}<span class="n">${String(i + 1).padStart(2, '0')}</span>
    <div class="ctl"><button data-a="up" data-i="${i}" aria-label="Move earlier">‹</button><button class="x" data-a="x" data-i="${i}" aria-label="Remove">×</button><button data-a="dn" data-i="${i}" aria-label="Move later">›</button></div></div>`).join('');
  $('upThumbs').querySelectorAll('button').forEach(b => b.onclick = () => {
    const i = +b.dataset.i, a = b.dataset.a;
    if (a === 'x') { URL.revokeObjectURL(ups[i].url); ups.splice(i, 1) }
    else { const j = a === 'up' ? i - 1 : i + 1; if (j >= 0 && j < ups.length) [ups[i], ups[j]] = [ups[j], ups[i]] }
    drawUploads();
  });
  const tooBig = total > MAX_TOTAL;
  if (tooBig) msg('vidMsg', 'err', `${(total / 1048576).toFixed(0)} MB in total. The limit is 150 MB per upload — remove or trim a video.`);
  $('sendVid').disabled = !ups.length || tooBig;
  $('sendVid').textContent = !ups.length ? 'Upload' : k === 'carousel' ? `Upload carousel (${ups.length})` : k === 'reel' ? 'Upload reel' : 'Upload image';
}
$('upDrop').onclick = e => { if (e.target.tagName !== 'INPUT') $('vid').click() };
$('vid').onchange = () => { addUploads($('vid').files); $('vid').value = '' };
['dragenter', 'dragover'].forEach(ev => $('upDrop').addEventListener(ev, e => { e.preventDefault(); $('upDrop').classList.add('over') }));
['dragleave', 'drop'].forEach(ev => $('upDrop').addEventListener(ev, e => { e.preventDefault(); $('upDrop').classList.remove('over') }));
$('upDrop').addEventListener('drop', e => addUploads(e.dataTransfer.files));
$('sendVid').onclick = async () => {
  if (!ups.length) return;
  const btn = $('sendVid'); btn.disabled = true; msg('vidMsg', 'info', 'Reading the files…');
  try {
    const ts = stamp(), k = upKind(), files = [];
    const names = ups.map((u, i) => `${ts}-${String(i + 1).padStart(2, '0')}.${u.ext}`);
    for (let i = 0; i < ups.length; i++) files.push({ path: `references/queue/${names[i]}`, b64: await readB64(ups[i].blob) });
    files.push({ path: `references/queue/${ts}.json`, b64: b64utf8(JSON.stringify({ kind: k, action: 'reference-upload', files: names, names: ups.map(u => u.name), note: $('vidNote').value.trim(), tags: tagList($('vidTags').value), learn_for: $('upLearn').value || 'auto', added: new Date().toISOString() }, null, 2) + '\n') });
    const mb = (ups.reduce((n, u) => n + u.blob.size, 0) / 1048576).toFixed(1);
    msg('vidMsg', 'info', `Uploading ${mb} MB…`);
    await commitFiles(files, `inbox: reference ${k} upload (${ups.length} file${ups.length > 1 ? 's' : ''})`, p => bar('vidBar', p));
    msg('vidMsg', 'ok', `Uploaded the ${k}. The studio moves it into references/inbox within a couple of minutes — watch the Status tab.`);
    ups.forEach(u => URL.revokeObjectURL(u.url)); ups = []; drawUploads();
    $('vidNote').value = ''; $('vidTags').value = ''; $('upLearn').value = 'auto';
  } catch (e) { msg('vidMsg', 'err', esc(e.message)); btn.disabled = false }
  bar('vidBar', null);
};

// ---------- tab 2: news ----------
let shots = []; // [{blob, url}]
// the folder name comes from the article link (its last meaningful path part), else the date and time
function newsSlug() {
  let base = '';
  try {
    const u = new URL($('aurl').value.trim());
    const parts = u.pathname.split('/').map(p => { try { return decodeURIComponent(p) } catch { return p } }).map(p => p.replace(/\.(s?html?|php|aspx?|cms)$/i, ''))
      .filter(p => /[a-z]{3,}/i.test(p) && !/^(amp|news|article|articles|articleshow|story|stories|index)$/i.test(p));
    const best = (parts.sort((x, y) => y.split(/[-_]/).length - x.split(/[-_]/).length)[0] || '').replace(/[-_]?\d{5,}[-_\w]*$/, '').replace(/[-_]\d+$/, '');
    const words = slugify(best.replace(/_/g, '-').slice(0, 200)).split('-').filter(Boolean);
    while (words.length > 1 && words.join('-').length > 48) words.pop();        // whole words only
    base = words.join('-').slice(0, 48);
    if (!base) base = slugify(u.hostname.replace(/^www\./, '').split('.')[0]);
  } catch {}
  if (base) return base;
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  return `news-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
}
const newsTitle = slug => /^news-\d/.test(slug) ? '' : slug.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());
$('aurl').oninput = validateNews;
const newsUrlOk = () => /^https?:\/\/\S+\.\S+/.test($('aurl').value.trim());
const isDailyNews = () => $('nkind').value === 'daily-news';
function dailyNewsSlides() {
  return Array.from($('newsSlideItems').children, row => Object.fromEntries(
    Array.from(row.querySelectorAll('[data-news-field]'), field => [field.dataset.newsField, field.value.trim()])
  ));
}
function refreshNewsSlides() {
  const rows = Array.from($('newsSlideItems').children);
  rows.forEach((row, i) => {
    row.querySelector('legend').textContent = `Slide ${i + 2}`;
    const remove = row.querySelector('[data-remove-slide]');
    remove.disabled = rows.length === 1;
    remove.setAttribute('aria-label', `Remove slide ${i + 2}`);
  });
  $('addNewsSlide').disabled = rows.length >= 7;
  validateNews();
}
function addNewsSlide() {
  const list = $('newsSlideItems');
  if (list.children.length >= 7) return;
  const row = $('newsSlideTemplate').content.firstElementChild.cloneNode(true);
  row.querySelector('[data-remove-slide]').onclick = () => { row.remove(); refreshNewsSlides() };
  list.append(row);
  refreshNewsSlides();
}
function validateNews() {
  const entries = dailyNewsSlides();
  const off = isDailyNews()
    ? !entries.length || entries.some(item => !item.headline || !item.content)
    : !shots.length && !newsUrlOk();
  $('sendNews').disabled = $('sendBuild').disabled = off;
}
$('newsSlideItems').addEventListener('input', validateNews);
$('addNewsSlide').onclick = () => {
  addNewsSlide();
  $('newsSlideItems').lastElementChild.querySelector('input').focus();
};
$('nkind').onchange = () => {
  $('newsSlides').classList.toggle('hide', !isDailyNews());
  if (isDailyNews() && !$('newsSlideItems').children.length) addNewsSlide();
  validateNews();
};

async function compress(file) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  return new Promise(res => c.toBlob(res, 'image/jpeg', JPEG_Q));
}
async function addImages(list) {
  const imgs = [...list].filter(f => f.type.startsWith('image/'));
  if (!imgs.length) return;
  for (const f of imgs) {
    try { const blob = await compress(f); shots.push({ blob, url: URL.createObjectURL(blob) }) }
    catch { msg('newsMsg', 'err', `Couldn’t read ${esc(f.name || 'an image')} — try a PNG or JPEG.`) }
  }
  drawThumbs();
}
function drawThumbs() {
  $('thumbs').innerHTML = shots.map((s, i) => `<div class="th"><img src="${s.url}" alt=""><span class="n">${String(i + 1).padStart(2, '0')}</span>
    <div class="ctl"><button data-a="up" data-i="${i}" aria-label="Move earlier">‹</button><button class="x" data-a="x" data-i="${i}" aria-label="Remove">×</button><button data-a="dn" data-i="${i}" aria-label="Move later">›</button></div></div>`).join('');
  $('thumbs').querySelectorAll('button').forEach(b => b.onclick = () => {
    const i = +b.dataset.i, a = b.dataset.a;
    if (a === 'x') { URL.revokeObjectURL(shots[i].url); shots.splice(i, 1) }
    else { const j = a === 'up' ? i - 1 : i + 1; if (j >= 0 && j < shots.length) [shots[i], shots[j]] = [shots[j], shots[i]] }
    drawThumbs();
  });
  validateNews();
}
$('drop').onclick = e => { if (e.target.tagName !== 'INPUT') $('imgs').click() };
$('imgs').onchange = () => { addImages($('imgs').files); $('imgs').value = '' };
['dragenter', 'dragover'].forEach(ev => $('drop').addEventListener(ev, e => { e.preventDefault(); $('drop').classList.add('over') }));
['dragleave', 'drop'].forEach(ev => $('drop').addEventListener(ev, e => { e.preventDefault(); $('drop').classList.remove('over') }));
$('drop').addEventListener('drop', e => addImages(e.dataTransfer.files));
document.addEventListener('paste', e => {
  const tab = store.get(K.tab), sub = subOf('add');
  const files = [...(e.clipboardData || {}).items || []].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  if (tab === 'saved') { e.preventDefault(); const ss = subOf('saved'); return ss === 'pop' ? addPop(files) : ss === 'palettes' ? addPalShot(files) : ss === 'voice' ? addVoice(files) : addBm(files) }
  if (tab === 'learn') { e.preventDefault(); return addUploads(files) }
  if (tab !== 'add' || sub !== 'news') return;
  e.preventDefault(); addImages(files)
});
const blobB64 = b => readB64(b);
// optional cover-art reference for this story → Finance_Repo studio/editor-assets/<slug>/cover-inspiration.<ext>
let nArt = null, nArtId = '';                          // cover art reference: an upload, or a Saved Artwork id
function setNArt(f) {
  if (!f || !f.type.startsWith('image/')) return;
  if (nArt) URL.revokeObjectURL(nArt.url);
  nArt = { file: f, url: URL.createObjectURL(f) }; nArtId = ''; drawPicks();
  $('nArtPrev').classList.remove('hide');
  $('nArtPrev').innerHTML = `<img src="${nArt.url}" alt=""><button class="btn ghost small danger" id="nArtX" style="width:100%;border-radius:0">Remove</button>`;
  $('nArtX').onclick = () => { URL.revokeObjectURL(nArt.url); nArt = null; $('nArtPrev').classList.add('hide'); $('nArtPrev').innerHTML = '' };
}
$('nArtDrop').onclick = e => { if (e.target.tagName !== 'INPUT') $('nArt').click() };
$('nArt').onchange = () => { setNArt($('nArt').files[0]); $('nArt').value = '' };
['dragenter', 'dragover'].forEach(ev => $('nArtDrop').addEventListener(ev, e => { e.preventDefault(); $('nArtDrop').classList.add('over') }));
['dragleave', 'drop'].forEach(ev => $('nArtDrop').addEventListener(ev, e => { e.preventDefault(); $('nArtDrop').classList.remove('over') }));
$('nArtDrop').addEventListener('drop', e => setNArt(e.dataTransfer.files[0]));
async function sendStory(build) {
  const btn = build ? $('sendBuild') : $('sendNews');
  if (btn.disabled) return;
  const newsSlides = isDailyNews() ? dailyNewsSlides() : null;
  $('sendNews').disabled = $('sendBuild').disabled = true; clearMsg('newsMsg');
  try {
    const { repo, branch } = cfg(), base = newsSlug();
    let slug = base;                                    // never overwrite an earlier story: base, base-2, base-3, …
    for (let n = 2; n < 50; n++) {
      const existing = await api(`/repos/${repo}/contents/news/inbox/${slug}?ref=${encodeURIComponent(branch)}`).catch(e => { if (e.status === 404) return null; throw e });
      if (!existing) break; slug = `${base}-${n}`;
    }
    const kind = newsSlides ? 'carousel' : $('nkind').value || (build ? 'carousel' : ''), note = $('nNote').value.trim();
    const names = shots.map((_, i) => String(i + 1).padStart(2, '0') + '.jpg');
    const files = [];
    for (let i = 0; i < shots.length; i++) files.push({ path: `news/inbox/${slug}/${names[i]}`, b64: await blobB64(shots[i].blob) });
    const meta = { story: newsTitle(slug), url: $('aurl').value.trim(), ...(kind ? { kind } : {}), notes: note, images: names, added: new Date().toISOString() };
    if (newsSlides) meta.newsSlides = newsSlides;
    if (nArt) {
      const ext = ((nArt.file.name || '').match(/\.(png|jpe?g|webp|gif|avif|heic)$/i) || [, 'png'])[1].toLowerCase().replace('jpeg', 'jpg');
      meta.cover_ref = `studio/editor-assets/${slug}/cover-inspiration.${ext}`;
      files.push({ path: meta.cover_ref, b64: await readB64(nArt.file) });
      files.push({ path: `studio/editor-assets/${slug}/note.md`, b64: b64utf8(`# Editor art for ${slug}\n\n- \`cover-inspiration.${ext}\` — sent from RM Inbox with the story: the cover's visual language (inspiration for the treatment, never the subject — COVER-PLAYBOOK §8).${note ? ` Editor's note: ${note}` : ''}\n`) });
    }
    const sb = !nArt && nArtId && bmArt.find(b => b.id === nArtId);
    if (sb && planSha[bmImg(sb)]) {                    // same contract as an upload; the bookmark picture's blob is reused, not re-uploaded
      const ext = (sb.images[0].split('.').pop() || 'jpg').toLowerCase();
      meta.cover_ref = `studio/editor-assets/${slug}/cover-inspiration.${ext}`; meta.cover_bookmark = sb.id;
      files.push({ path: meta.cover_ref, sha: planSha[bmImg(sb)] });
      files.push({ path: `studio/editor-assets/${slug}/note.md`, b64: b64utf8(`# Editor art for ${slug}\n\n- \`cover-inspiration.${ext}\` — bookmark ${sb.id}, picked in RM Inbox with the story: the cover's visual language (inspiration for the treatment, never the subject — COVER-PLAYBOOK §8).${sb.note ? ` Bookmark note: ${sb.note}` : ''}${note ? ` Editor's note: ${note}` : ''}\n`) });
    }
    files.push({ path: `news/inbox/${slug}/meta.json`, b64: b64utf8(JSON.stringify(meta, null, 2) + '\n') });
    if (build) {
      files.push(buildFile(slug, kind, note, { action: isDailyNews() ? 'daily-news-build' : 'news-send-build' }));
    }
    const what = newsSlides ? 'daily news' : shots.length ? `${shots.length} screenshot${shots.length > 1 ? 's' : ''}` : 'link';
    await commitFiles(files, `inbox: news ${slug} (${what}${meta.url && shots.length ? ' + link' : ''}${meta.cover_ref ? ' + cover art' : ''})${build ? ' · build now' : ''}`, p => bar('newsBar', p));
    msg('newsMsg', 'ok', build
      ? `Sent, and the ${esc(kind)} is building on GitHub now (about 30–60 minutes). Follow it in the bar at the top; it lands in <b>Studio</b>.`
      : `Saved to <code>news/inbox/${esc(slug)}/</code>.${meta.url ? ' The studio reads the article from the link within a minute.' : ''} Run <code>/${esc(kind || 'carousel')} ${esc(slug)}</code> in Claude, or tap Send &amp; build now next time.`);
    shots.forEach(s => URL.revokeObjectURL(s.url)); shots = []; drawThumbs();
    $('aurl').value = ''; $('nkind').value = ''; $('nNote').value = '';
    $('newsSlideItems').replaceChildren(); $('nkind').onchange();
    if (nArt) { URL.revokeObjectURL(nArt.url); nArt = null; $('nArtPrev').classList.add('hide'); $('nArtPrev').innerHTML = '' }
    nArtId = ''; drawPicks(); validateNews(); if (build) pollLive(2500);
  } catch (e) { msg('newsMsg', 'err', esc(e.message)); validateNews() }
  bar('newsBar', null);
}
$('sendNews').onclick = () => sendStory(false);
$('sendBuild').onclick = () => sendStory(true);

// ---------- tab 3: status ----------
const ago = iso => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago' };
const tsFromStem = stem => { const m = stem.match(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)/); return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}Z` : null };
function item(dot, title, sub, extra = '') { return `<div class="item"><span class="dot ${dot}"></span><div style="min-width:0;flex:1"><div class="t">${title}</div><div class="s">${sub}</div>${extra}</div></div>` }
function section(title, items, emptyText) { return `<div class="card sec"><h3><span>${title}</span><span>${items.length || ''}</span></h3>${items.join('') || `<div class="empty">${emptyText}</div>`}</div>` }
async function fileText(path) { const { repo, branch } = cfg(); const r = await api(`/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`); return utf8b64(r.content) }
let loading = false, holdStatus = 0;
const qNote = {};                                       // stem → [kind, html]: a result shown under its own item
async function loadStatus(force) {
  if (loading || (!force && Date.now() < holdStatus)) return; loading = true;
  const { repo, branch } = cfg();
  try {
    const [tree, runs] = await Promise.all([
      api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`),
      api(`/repos/${repo}/actions/workflows/inbox.yml/runs?branch=${encodeURIComponent(branch)}&per_page=1`).catch(e => ({ error: e })),
    ]);
    const paths = tree.tree.filter(t => t.type === 'blob').map(t => t.path);
    const under = p => paths.filter(x => x.startsWith(p)).map(x => x.slice(p.length));
    const run = runs.error ? null : runs.workflow_runs[0];
    const running = run && run.status !== 'completed';

    // queue
    const q = under('references/queue/').filter(x => !x.includes('/'));
    const stems = [...new Set(q.filter(x => x.endsWith('.json')).map(x => x.slice(0, -5)))].sort().reverse();
    const errs = Object.fromEntries(await Promise.all(stems.filter(s => q.includes(s + '.error.txt')).map(async s => [s, await fileText(`references/queue/${s}.error.txt`).catch(() => 'Failed (details unavailable).')])));
    const qMeta = {};
    const qItems = await Promise.all(stems.map(async s => {
      let meta = {}; try { meta = JSON.parse(await fileText(`references/queue/${s}.json`)) } catch {}
      qMeta[s] = meta;
      const n = (meta.files || []).length;
      const title = esc(meta.url || (n > 1 ? `${meta.kind || 'carousel'} · ${n} files` : (meta.names || [])[0] || meta.name || s)), when = tsFromStem(s) ? ago(tsFromStem(s)) : '';
      const note = meta.note ? ' · “' + esc(meta.note) + '”' : '';
      const qn = qNote[s] ? `<div class="msg on ${qNote[s][0]}" style="margin-top:8px">${qNote[s][1]}</div>` : '';
      if (errs[s]) return item('err', title, `Failed · ${when}${note}`, `<div class="e">${esc(errs[s].trim())}</div><div class="acts"><button class="btn ghost small" data-retry="${esc(s)}">Retry</button><button class="btn ghost small danger" data-dismiss="${esc(s)}">Remove</button></div>${qn}`);
      return item(running ? 'run' : 'wait', title, `${running ? 'Downloading now' : 'Waiting for the Action'} · ${when}${note}`, qn);
    }));

    // inbox + cards
    const inboxAll = under('references/inbox/');
    const folders = {};
    inboxAll.filter(x => x.includes('/')).forEach(x => { const [id, f] = x.split('/'); (folders[id] = folders[id] || []).push(f) });
    const kindLbl = id => folders[id] ? (folders[id].length > 1 ? `carousel · ${folders[id].length} slides` : 'image') : 'reel';
    const inbox = [...inboxAll.filter(x => !x.includes('/') && /\.(mp4|mov|webm)$/.test(x)).map(x => x.replace(/\.\w+$/, '')), ...Object.keys(folders)];
    const cards = new Set(under('references/cards/').filter(x => x.includes('/')).map(x => x.split('/')[0]));
    const cardMd = new Set(under('references/cards/').filter(x => x.endsWith('/card.md')).map(x => x.split('/')[0]));
    let index = [];
    if (paths.includes('references/index.json')) { try { const j = JSON.parse(await fileText('references/index.json')); index = (Array.isArray(j) ? j : j.cards || []).filter(e => e.studied).map(e => e.id) } catch {} }
    const studied = new Set(index);
    const iItems = inbox.sort().reverse().map(id => studied.has(id) ? item('ok', esc(id), `${kindLbl(id)} · Studied — card in references/cards`)
      : cards.has(id) ? item('wait', esc(id), `${kindLbl(id)} · Measured · waiting for /study`)
      : item('wait', esc(id), `${kindLbl(id)} · Downloaded · waiting for /study`));
    const cItems = [...cards].sort().map(id => item(studied.has(id) ? 'ok' : 'wait', esc(id), studied.has(id) ? 'Studied' : cardMd.has(id) ? 'Measured · techniques wait for /study' : 'Measuring…'));

    // news + reels
    const reels = new Set(under('studio/reels/').filter(x => x.includes('/')).map(x => x.split('/')[0]));
    const news = [...new Set(under('news/inbox/').filter(x => x.includes('/')).map(x => x.split('/')[0]))].sort();
    const nItems = news.map(s => { const n = under(`news/inbox/${s}/`).filter(x => /\.(jpe?g|png|webp)$/i.test(x)).length;
      const read = under(`news/inbox/${s}/`).some(x => /^article(-link)?\.md$/.test(x));
      return item(reels.has(s) ? 'ok' : 'wait', esc(s), `${n ? `${n} screenshot${n === 1 ? '' : 's'}` : 'link'}${read ? ' · article read' : ''} · ${reels.has(s) ? 'in production' : 'waiting for /reel'}`) });
    const rItems = [...reels].sort().map(s => { const f = under(`studio/reels/${s}/`);
      const st = f.some(x => x.startsWith('audit/')) ? ['ok', 'Preview rendered and audited'] : f.some(x => /^renders\/.*\.mp4$/.test(x)) ? ['ok', 'Preview rendered']
        : f.includes('shotlist.json') ? ['run', 'Shot list written'] : f.includes('script.md') ? ['wait', 'Script drafted'] : ['wait', 'Started'];
      return item(st[0], esc(s), st[1]) });

    // action
    let aHtml;
    if (runs.error) aHtml = runs.error.status === 403
      ? item('wait', 'Inbox Action', 'Downloads still work, but this token can’t see Action runs. To show them: GitHub → Settings → Developer settings → Fine-grained tokens → rm-inbox → Edit → Repository permissions → Actions: Read-only → Update. The token text stays the same.')
      : item('err', 'Inbox Action', runs.error.status === 404 ? 'The inbox workflow isn’t on this branch yet.' : esc(runs.error.message));
    else if (!run) aHtml = item('wait', 'Inbox Action', 'No runs yet on this branch.');
    else {
      const word = run.status !== 'completed' ? ['run', run.status === 'queued' ? 'Queued' : 'Running'] : run.conclusion === 'success' ? ['ok', 'Succeeded'] : run.conclusion === 'cancelled' ? ['wait', 'Cancelled'] : ['err', 'Failed — open the run for details'];
      aHtml = item(word[0], 'Inbox Action', `${word[1]} · ${ago(run.updated_at || run.created_at)} · <a href="${esc(run.html_url)}" target="_blank" rel="noopener">open run</a>`);
    }

    $('statusBody').innerHTML = `<div class="card sec"><h3><span>Latest run</span></h3>${aHtml}</div>`
      + section('Queue · references/queue', qItems, 'Nothing waiting.')
      + section('Downloaded · references/inbox', iItems, 'No references yet.')
      + section('Cards · references/cards', cItems, 'No cards yet.')
      + section('News · news/inbox', nItems, 'No stories yet.')
      + section('Reels · studio/reels', rItems, 'No reels yet.');
    $('statusBody').querySelectorAll('[data-retry]').forEach(b => b.onclick = () => queueAct(b, 'retry', b.dataset.retry, q, qMeta));
    $('statusBody').querySelectorAll('[data-dismiss]').forEach(b => b.onclick = () => queueAct(b, 'dismiss', b.dataset.dismiss, q, qMeta));
    $('stamp').textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' · refreshes every 15 s';
    clearMsg('statusMsg');
  } catch (e) { msg('statusMsg', 'err', esc(e.message)) }
  loading = false;
}
async function queueAct(btn, kind, stem, q, qMeta = {}) {
  holdStatus = Date.now() + 5000;
  if (kind === 'dismiss' && !armTap(btn, 'Tap again to remove')) return;
  holdStatus = Date.now() + 60000;                       // no refresh while GitHub works
  btn.disabled = true; btn.textContent = kind === 'retry' ? 'Retrying…' : 'Removing…';
  const own = new Set([...((qMeta[stem] || {}).files || []), (qMeta[stem] || {}).file].filter(Boolean));   // carousel uploads: <stem>-01.jpg …
  const files = kind === 'retry' ? [{ path: `references/queue/${stem}.error.txt`, del: true }]
    : q.filter(x => x.startsWith(stem + '.') || own.has(x)).map(x => ({ path: `references/queue/${x}`, del: true }));
  let top;
  try {
    await commitFiles(files, `inbox: ${kind} ${stem}`);
    qNote[stem] = ['ok', kind === 'retry' ? 'Retrying — the Action starts in a few seconds.' : 'Removed.'];
    top = ['ok', kind === 'retry' ? 'Retrying — the Action starts in a few seconds.' : 'Removed from the queue.'];
  } catch (e) {
    qNote[stem] = ['err', esc(e.message)];
    top = ['err', esc(e.message)];
  }
  holdStatus = 0; await loadStatus(true);               // a refresh clears the top message, so set it after
  msg('statusMsg', ...top); show('statusMsg');
}

// ---------- tab 4: studio reels (studio/previews/index.json, written by engine/preview.py after every render) ----------
let reels = [], posters = {}, noPoster = {}, playing = {}, loadingReel = {};
const THEME = { launch: 'blue', ember: 'ember', noir: 'noir', paper: 'paper', flowviz: 'flow chart' };
const picOf = slug => document.querySelector(`[data-reel="${CSS.escape(slug)}"]`);
async function loadReels() {
  $('reelCount').textContent = 'Loading…';
  try {
    const pj = JSON.parse(await fileText('studio/previews/index.json'));
    reels = pj.reels || []; cars = pj.carousels || [];
    drawCarousels();
    drawReels();
    for (const r of reels) if (!posters[r.slug] && !noPoster[r.slug]) (r.poster ? rawBlobUrl(r.poster, 'image/jpeg') : Promise.resolve(null)).then(u => {
      const el = picOf(r.slug);
      if (u) posters[r.slug] = u; else noPoster[r.slug] = true;
      if (!el || el.querySelector('video')) return;            // update in place: a tap may already be loading this card
      if (u) { el.classList.add('has-poster'); el.style.backgroundImage = `url(${u})` }
      else if (!el.querySelector('.nopic')) el.insertAdjacentHTML('beforeend', '<span class="nopic">NO POSTER</span>');
    });
  } catch (e) { $('reelCount').textContent = ''; msg('reelMsg', 'err', e.status === 404 ? 'No reels rendered yet.' : esc(e.message)) }
}
// the 9:16 poster: ▶ always on top (with or without a poster image), a tap anywhere on it plays
function picHtml(r) {
  const p = posters[r.slug];
  return `<div class="pic${p ? ' has-poster' : ''}" data-reel="${esc(r.slug)}" style="${p ? `background-image:url(${p})` : ''}">
        ${r.timing === 'estimate' ? '<span class="stamp">PREVIEW</span>' : ''}<button class="play" type="button" aria-label="Play ${esc(r.slug)}">▶</button>
        ${noPoster[r.slug] ? '<span class="nopic">NO POSTER</span>' : ''}</div>`;
}
function wirePic(r) { const el = picOf(r.slug); if (el) el.onclick = () => playReel(el, r) }
function drawReels() {
  $('reelCount').textContent = `${reels.length} reel${reels.length === 1 ? '' : 's'}`;
  const ago = iso => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago` };
  const st = (v, slug) => v === 'PASS' ? `<b class="ok">PASS</b>` : v === '—' ? '—' : slug ? auditBtn(v, 'reel', slug) : `<b class="bad">${esc(v)}</b>`;
  const card = r => `<div class="ref reel">
      ${picHtml(r)}
      <div class="body"><div class="note" style="font-size:14px">${esc(r.slug)}</div>
        <div class="tagrow" style="margin-top:2px"><span class="tag">${esc(THEME[r.theme] || r.theme)}</span><span class="tag">${r.captions === 'play' ? 'subtitle play' : r.captions === 'none' ? (r.timing === 'loop' ? 'loop' : 'no captions') : 'captions'}</span>${r.section ? `<span class="tag" style="background:var(--brand);color:#fff;box-shadow:none">${esc(r.section)}</span>` : ''}${r.moves ? `<span class="tag">${r.moves} camera</span>` : ''}</div>
        ${r.angle ? `<div class="id" style="margin-top:8px;word-break:normal">${esc(r.angle)}</div>` : ''}
        <div class="meta"><span>${r.duration}s · audit ${st(r.audit, r.slug)} · critic ${st(r.critic)}</span></div>${auditBox('reel', r.slug)}
        <div class="meta" style="margin-top:4px"><span>${ago(r.rendered)} · ${r.mb} MB</span><a href="#" data-dl="${esc(r.slug)}">Save ↓</a></div><div class="meta" style="margin-top:4px">${costTag(r) || '<span class="cost">Claude use: not recorded</span>'}</div>
        <div class="acts" style="display:flex;margin-top:8px"><button class="btn ghost small danger" data-pdel="${esc(r.slug)}" style="flex:1">Delete</button></div></div></div>`;
  // the 11:00 daily flow chart reels (Finance_Repo engine/FLOWVIZ.md) sit on top; every other reel stays under Carousels
  const flow = reels.filter(r => r.theme === 'flowviz'), rest = reels.filter(r => r.theme !== 'flowviz');
  $('flowWrap').classList.toggle('hide', !flow.length);
  $('flowCount').textContent = flow.length ? String(flow.length) : '';
  $('flowGrid').innerHTML = flow.map(card).join('');
  $('reelGrid').innerHTML = rest.map(card).join('') || '<div class="card empty">Nothing rendered yet.</div>';
  reels.forEach(wirePic);
  document.querySelectorAll('#reelGrid [data-dl], #flowGrid [data-dl]').forEach(a => a.onclick = async ev => {
    ev.preventDefault(); const r = reels.find(x => x.slug === a.dataset.dl); a.textContent = '…';
    const u = await videoUrl(r).catch(() => null); if (!u) { a.textContent = 'failed'; return }
    const l = document.createElement('a'); l.href = u; l.download = r.slug + '.mp4'; l.click(); a.textContent = 'Save ↓';
  });
}
// mp4 as a blob typed video/mp4 (the raw API answers application/octet-stream, which iOS Safari refuses to play), with progress
async function videoUrl(r, onProgress) {
  if (playing[r.slug]) return playing[r.slug];
  const { tok, repo, branch } = cfg();
  let res;
  try { res = await fetch(`${API}/repos/${repo}/contents/${r.mp4}?ref=${encodeURIComponent(branch)}`, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github.raw' } }) }
  catch { throw new GhError(0) }
  if (!res.ok) { let m = ''; try { m = JSON.parse(await res.text()).message } catch {} throw new GhError(res.status, m) }
  const total = +res.headers.get('content-length') || (r.mb ? r.mb * 1048576 : 0);
  let buf;
  if (res.body && res.body.getReader) {
    const rd = res.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (onProgress) onProgress(got, Math.max(total, got)) }
    buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length }
  } else buf = new Uint8Array(await res.arrayBuffer());
  if (!buf.length) throw new Error('GitHub sent an empty file.');
  return (playing[r.slug] = URL.createObjectURL(new Blob([buf], { type: 'video/mp4' })));
}
function reelState(el, html, kind) {
  let s = el.querySelector('.state');
  if (!s) { s = document.createElement('div'); el.appendChild(s) }
  s.className = 'state' + (kind ? ' ' + kind : ''); s.innerHTML = html; return s;
}
function reelFail(el, r, text) {
  if (el.querySelector('video')) { el.outerHTML = picHtml(r); wirePic(r); el = picOf(r.slug) }
  el.classList.add('failed');
  const s = reelState(el, `Couldn’t play ${esc(r.slug)}. ${esc(text)}<button class="retry" type="button">Retry</button>`, 'err');
  s.querySelector('.retry').onclick = ev => { ev.stopPropagation(); playReel(el, r) };
}
// runs from the tap itself, so the play() below still counts as a user gesture where the browser allows it
async function playReel(el, r) {
  if (!r || el.querySelector('video') || loadingReel[r.slug]) return;
  loadingReel[r.slug] = true;
  el.classList.remove('failed');
  const btn = el.querySelector('.play'); btn.disabled = true; btn.textContent = '…';
  const mb = n => (n / 1048576).toFixed(1);
  reelState(el, `Loading${r.mb ? ' ' + esc(r.mb) + ' MB' : ''}…`);
  let u;
  try { u = await videoUrl(r, (got, total) => reelState(el, `Loading ${mb(got)} of ${mb(total)} MB…`)) }
  catch (e) { btn.disabled = false; btn.textContent = '▶'; reelFail(el, r, e.message); return }
  finally { loadingReel[r.slug] = false }
  const v = document.createElement('video');
  v.controls = true; v.loop = true; v.playsInline = true; v.preload = 'metadata';
  v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.setAttribute('preload', 'metadata');
  if (posters[r.slug]) v.poster = posters[r.slug];
  v.onerror = () => { URL.revokeObjectURL(u); delete playing[r.slug]; reelFail(el, r, 'This browser couldn’t decode the video.') };
  v.src = u;
  el.innerHTML = ''; el.classList.add('on'); el.appendChild(v);
  const p = v.play();
  if (p && p.catch) p.catch(err => {           // the gesture expired while the file downloaded (iOS): one more tap starts it
    if (!err || err.name !== 'NotAllowedError' || el.querySelector('.play')) return;
    const b = document.createElement('button'); b.className = 'play'; b.type = 'button'; b.textContent = '▶'; b.setAttribute('aria-label', 'Play');
    b.onclick = ev => { ev.stopPropagation(); b.remove(); v.play().catch(() => {}) };
    el.appendChild(b);
  });
}
// One-tap rating (editor 2026-12-01: "create easy ui for me to rate things"): Loved · Fine · Wrong + an optional why → a build-now
// request of kind rate (note "loved — why"); the studio's /rate turns loved into studio/LOVED.md, wrong into evidence. Remembered per post.
const RATE = [['loved', '♥', 'Loved'], ['fine', '✓', 'Fine'], ['wrong', '✕', 'Wrong']];
const rated = slug => store.get('rm.rated.' + slug);
const rateHtml = (slug, ci) => `<div class="rate" role="group" aria-label="Rate this post">${RATE.map(([v, ic, w]) =>
  `<button type="button" class="${rated(slug) === v ? 'on' : ''}" data-rv="${v}" data-rci="${ci}"><span class="ic" aria-hidden="true">${ic}</span>${w}</button>`).join('')}</div>
  <div class="rwhy hide" id="rwhy${ci}"><textarea id="rwhyT${ci}" placeholder="Why? (optional) — what worked, or what didn't"></textarea>
  <div class="acts"><button class="btn primary small" type="button" data-rsend="${ci}" style="flex:1">Send</button><button class="btn ghost small" type="button" data-rcancel="${ci}">Cancel</button></div></div>`;
// Cover options (editor 2026-12-01: "easy ui for me to chose one of the options of cover art"): the poster-artist's 3 options
// (same art · new palette · wild — COVER-PLAYBOOK §11 in Finance_Repo; older posts faithful · push · wild, studio/posters/<cover>/concepts)
// under the post; tap one, then "Use this cover" → build-now revise "Cover option <id>"
const KIND_LABEL = { 'same-art': 'Same art', 'new-palette': 'New palette', wild: 'Wild', faithful: 'Faithful', push: 'Push' };
// the pick this phone sent (editor 2026-12-01: "Once I have picked let there be a tick option so that I know it has recorded my
// response") — kept until the studio writes it back as coverOptions.editor_pick
const myPick = slug => { try { return JSON.parse(store.get('rm.copick.' + slug) || 'null') } catch { return null } };
const pickedLine = (o, slug) => { const m = myPick(slug), id = o.editor_pick || (m && m.id); if (!id) return '';
  const x = o.options.find(y => y.id === id) || {};
  return `<div class="picked" id="coPicked">✓ Your pick is recorded: <b>${esc(id.toUpperCase())} · ${esc(KIND_LABEL[x.kind] || x.kind || id)}</b>${m && m.id === id ? ` — sent ${esc(whenIST(m.at))}` : ''}${o.editor_pick ? '' : ' · the studio is building it (see the bar at the top)'}</div>` };
const coverOptsHtml = (c, ci) => { const o = c.coverOptions; if (!o || !o.options || o.options.length < 2) return '';
  const mp = myPick(c.slug), picked = o.editor_pick || (mp && mp.id);
  const cur = picked || o.chosen;
  const tick = x => x.id === picked ? ' <span class="tick">✓ Your pick</span>' : '';
  // 3 options × the first 3 slides as stills (editor 2026-12-01: "3 options with 3 slides … the options are only images and then
  // once I choose the cover gets into videos"): one row per option — cover · slide 2 · slide 3
  const strips = o.options.some(x => (x.slides || []).length);
  if (strips) return `<div class="copts"><h4>Cover options · first 3 slides</h4><div class="row strips">${o.options.map(x => `<button type="button" class="copt${x.id === cur ? ' sel' : ''}" data-copt="${ci}:${esc(x.id)}">
    <span class="k">${esc(x.id.toUpperCase())} · ${esc(KIND_LABEL[x.kind] || x.kind || x.id)}${x.id === o.chosen ? ` <span class="pk">Studio's pick</span>` : ''}${tick(x)}</span>
    <div class="strip">${[x.src, ...(x.slides || [])].map(s => `<div class="im" data-cimg="${esc(s)}"></div>`).join('')}</div></button>`).join('')}</div>
    <div class="idea" id="coIdea${ci}">${esc((o.options.find(x => x.id === cur) || {}).title || '')}${o.why && cur === o.chosen ? ' — ' + esc(o.why) : ''}</div>
    <div class="acts${picked ? ' hide' : ''}" id="coUse${ci}"><button class="btn primary small" type="button" data-cuse="${ci}" style="flex:1">Use this option</button></div>
    <div id="coPick${ci}">${pickedLine(o, c.slug)}</div></div>`;
  return `<div class="copts"><h4>Cover options</h4><div class="row">${o.options.map(x => `<button type="button" class="copt${x.id === cur ? ' sel' : ''}" data-copt="${ci}:${esc(x.id)}">
    <div class="im" data-cimg="${esc(x.src)}"></div><span class="k">${esc(KIND_LABEL[x.kind] || x.kind || x.id)}${tick(x)}</span><span class="pk">${x.id === o.chosen ? "Studio's pick" : '&nbsp;'}</span></button>`).join('')}</div>
    <div class="idea" id="coIdea${ci}">${esc((o.options.find(x => x.id === cur) || {}).title || '')}${o.why && cur === o.chosen ? ' — ' + esc(o.why) : ''}</div>
    <div class="acts${picked ? ' hide' : ''}" id="coUse${ci}"><button class="btn primary small" type="button" data-cuse="${ci}" style="flex:1">Use this cover</button></div>
    <div id="coPick${ci}">${pickedLine(o, c.slug)}</div></div>` };
let coSel = {};
document.addEventListener('click', async e => {
  const rv = e.target.closest('[data-rv]'), rs = e.target.closest('[data-rsend]'), rc = e.target.closest('[data-rcancel]');
  const co = e.target.closest('[data-copt]'), cu = e.target.closest('[data-cuse]');
  if (rv) { const ci = rv.dataset.rci; coSel['r' + ci] = rv.dataset.rv;
    document.querySelectorAll(`[data-rci="${ci}"]`).forEach(b => b.classList.toggle('on', b === rv));
    $('rwhy' + ci).classList.remove('hide'); const sb = document.querySelector(`[data-rsend="${ci}"]`); if (sb) sb.textContent = 'Send “' + (RATE.find(r => r[0] === rv.dataset.rv) || [])[2] + '”';
    return }
  if (rc) { const ci = rc.dataset.rcancel; $('rwhy' + ci).classList.add('hide'); document.querySelectorAll(`[data-rci="${ci}"]`).forEach(b => b.classList.toggle('on', rated(cars[ci].slug) === b.dataset.rv)); return }
  if (rs) { const ci = +rs.dataset.rsend, c = cars[ci], v = coSel['r' + ci]; if (!v) return; const why = $('rwhyT' + ci).value.trim();
    rs.disabled = true;
    try { await commitFiles([buildFile(c.slug, 'rate', v + (why ? ' — ' + why : ''), { action: 'studio-rate' })], `rm-inbox: rate ${c.slug} ${v}`);
      store.set('rm.rated.' + c.slug, v); $('rwhy' + ci).classList.add('hide'); $('rwhyT' + ci).value = '';
      msg('carMsg' + ci, 'ok', `Rated ${v} — the studio learns from it.`); pollLive(2500);
    } catch (err) { msg('carMsg' + ci, 'err', esc(err.message)) }
    rs.disabled = false; return }
  if (co) { const [ci, id] = co.dataset.copt.split(':'), o = cars[ci].coverOptions, x = o.options.find(y => y.id === id);
    coSel['c' + ci] = id; document.querySelectorAll(`[data-copt^="${ci}:"]`).forEach(b => b.classList.toggle('sel', b === co));
    $('coIdea' + ci).textContent = [x.title, x.idea, x.beats ? 'Beyond the reference: ' + x.beats : ''].filter(Boolean).join(' — ');
    const pk = o.editor_pick || (myPick(cars[ci].slug) || {}).id;
    $('coUse' + ci).classList.toggle('hide', id === pk); return }   // covers-only options (2026-12-04): the studio's pick needs its button too
  if (cu) { const ci = +cu.dataset.cuse, c = cars[ci], id = coSel['c' + ci] || (c.coverOptions || {}).chosen; if (!id) return;
    cu.disabled = true;
    try { await commitFiles([buildFile(c.slug, 'revise', `Cover option ${id}`, { action: 'studio-cover-pick' })], `rm-inbox: cover option ${id} for ${c.slug}`);
      store.set('rm.copick.' + c.slug, JSON.stringify({ id, at: new Date().toISOString() }));
      $('coUse' + ci).classList.add('hide');
      document.querySelectorAll(`[data-copt^="${ci}:"] .tick`).forEach(e => e.remove());
      const kEl = document.querySelector(`[data-copt="${ci}:${id}"] .k`); if (kEl) kEl.insertAdjacentHTML('beforeend', ' <span class="tick">✓ Your pick</span>');
      $('coPick' + ci).innerHTML = pickedLine(c.coverOptions, c.slug);
      msg('carMsg' + ci, 'ok', '✓ Recorded — the studio finishes that option (the cover becomes its video) and builds the rest of the post (follow it in the bar at the top).'); pollLive(2500);
    } catch (err) { msg('carMsg' + ci, 'err', esc(err.message)) }
    cu.disabled = false }
});
// Fix / rate a carousel or poster from Studio (editor 2026-11-26): a build-now request of kind revise | rate
document.addEventListener('click', async e => {
  const f = e.target.closest('[data-fix]'), fs = e.target.closest('[data-fixsend]'), rt = e.target.closest('[data-rate]');
  const ed0 = e.target.closest('[data-edit]'); if (ed0) return openEditor(+ed0.dataset.edit);
  if (f) { $('fixP' + f.dataset.fix).classList.toggle('hide'); $('fixT' + f.dataset.fix).focus(); return }
  if (!fs && !rt) return;
  const ci = +(fs ? fs.dataset.fixsend : rt.dataset.ci), c = cars[ci], ta = $('fixT' + ci), note = ta ? ta.value.trim() : '', btn = fs || rt;
  if (fs && !note) return msg('carMsg' + ci, 'err', 'Write what to change first.');
  btn.disabled = true;
  try {
    const kind = fs ? 'revise' : 'rate', n = fs ? note : `${rt.dataset.rate}${note ? ' — ' + note : ''}`;
    await commitFiles([buildFile(c.slug, kind, n, { action: fs ? 'studio-fix' : 'studio-rate' })], `rm-inbox: ${kind} ${c.slug}`);
    msg('carMsg' + ci, 'ok', fs ? 'Sent — the studio applies the fix and re-renders it (follow it in the bar at the top).' : `Marked ${esc(rt.dataset.rate.replace('-', ' '))} — the studio learns from it.`);
    if (fs) { ta.value = ''; $('fixP' + ci).classList.add('hide') }
    pollLive(2500);
  } catch (err) { msg('carMsg' + ci, 'err', esc(err.message)) }
  btn.disabled = false;
});
// Delete a post from Studio (editor 2026-11-26): its studio/previews/index.json entry + its preview files, in one commit.
// The source reel / carousel / poster folder stays (re-running its preview brings it back). Older versions of a post are
// pruned by the studio itself (engine/previews.py) after every render.
document.addEventListener('click', async e => {
  const btn = e.target.closest('[data-pdel]'); if (!btn) return;
  if (!armTap(btn, 'Tap again to delete')) return;
  const slug = btn.dataset.pdel; btn.disabled = true;
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const mine = p => p === `studio/previews/${slug}.mp4` || p === `studio/previews/${slug}.jpg` || p === `studio/previews/posters/${slug}.jpg` || p.startsWith(`studio/previews/carousels/${slug}/`);
    const files = tree.tree.filter(t => t.type === 'blob' && mine(t.path)).map(t => ({ path: t.path, del: true }));
    await commitFiles(files, `rm-inbox: delete ${slug} from Studio`, null, async head => {
      const r = await api(`/repos/${repo}/contents/studio/previews/index.json?ref=${head}`), j = JSON.parse(utf8b64(r.content));
      j.reels = (j.reels || []).filter(x => x.slug !== slug); j.carousels = (j.carousels || []).filter(x => x.slug !== slug);
      return [{ path: 'studio/previews/index.json', b64: b64utf8(JSON.stringify(j, null, 1) + '\n') }];
    });
    reels = reels.filter(x => x.slug !== slug); cars = cars.filter(x => x.slug !== slug);
    drawCarousels(); drawReels(); msg('reelMsg', 'ok', `Deleted ${esc(slug)}.`);
  } catch (err) { msg('reelMsg', 'err', esc(err.message)); btn.disabled = false }
});

// ---------- carousels (studio/previews/index.json → carousels, written by engine/carousel.py) ----------
let cars = [], carImgs = {};
async function rawFile(path, type) {               // a repo file as a typed Blob (private repo → token)
  const { tok, repo, branch } = cfg();
  let r;
  try { r = await fetch(`${API}/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github.raw' } }) }
  catch { throw new GhError(0) }
  if (!r.ok) { let m = ''; try { m = JSON.parse(await r.text()).message } catch {} throw new GhError(r.status, m) }
  return new Blob([await r.arrayBuffer()], { type });
}
// creation time on every post (editor 2026-11-28: "put a creation time against a post in studio") — IST, e.g. "27 Nov, 7:36 pm"
const whenIST = iso => { try { const d = new Date(iso); return `${dmy(d)}, ${d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}` } catch { return iso } };
// session cost of a backend run (editor 2026-11-30: "54% of Claude session was consumed to do this") — build_now.py stores it as
// entry.cost {session_pct, account, accounts, total_pct?, runs?, tokens?, minutes?}; Finance_Repo studio/schedule/README.md § Session cost
const acctShort = l => (ACCT[l] || 'account ' + l).replace(/^Account /, '');
const costTag = x => { const c = x && x.cost; if (!c || c.session_pct == null) return '';
  const who = (c.accounts && c.accounts.length ? c.accounts : [c.account]).filter(Boolean).map(acctShort).join(' + ');
  const tip = [c.tokens && c.tokens.total ? `${Math.round(c.tokens.total / 1000)}k tokens` : '', c.minutes ? `${Math.round(c.minutes)} min` : '', c.window_reset ? 'window reset mid-run (upper bound)' : ''].filter(Boolean).join(' · ');
  const tk = c.tokens && (c.tokens.total || c.tokens) ? ` · ${((c.tokens.total || c.tokens) / 1e6).toFixed(1)}M tokens` : '';   // visible on a phone, not only a tooltip (editor 2026-12-01)
  return `<span class="cost"${tip ? ` title="${esc(tip)}"` : ''}>Claude: ${Math.round(c.session_pct)}% of a session${tk}${who ? ' · ' + esc(who) : ''}${c.runs > 1 && c.total_pct > c.session_pct ? ` (${Math.round(c.total_pct)}% over ${c.runs} runs)` : ''}</span>` };
// slide navigation (editor 2026-11-30): arrows, "3 / 8", tappable dots and ←/→ on every multi-slide viewer; swipe still works
const stripAt = sp => Math.max(0, Math.min(sp.children.length - 1, Math.round(sp.scrollLeft / (sp.clientWidth || 1))));
function stripSync(sp) {
  const ci = sp.dataset.car, i = stripAt(sp), n = sp.children.length;
  document.querySelectorAll(`[data-dots="${ci}"] button`).forEach((d, k) => d.classList.toggle('on', k === i));
  const cnt = document.querySelector(`[data-cnt="${ci}"]`); if (cnt) cnt.textContent = `${i + 1} / ${n}`;
  const pv = document.querySelector(`[data-snav="${ci}:-1"]`), nx = document.querySelector(`[data-snav="${ci}:1"]`);
  if (pv) pv.disabled = i <= 0; if (nx) nx.disabled = i >= n - 1;
}
function stripGo(sp, i) { i = Math.max(0, Math.min(sp.children.length - 1, i)); sp.scrollTo({ left: i * sp.clientWidth, behavior: 'smooth' }) }
document.addEventListener('click', e => {
  const a = e.target.closest('[data-snav]'), d = e.target.closest('[data-sgo]'); if (!a && !d) return;
  const [ci, to] = (a ? a.dataset.snav : d.dataset.sgo).split(':'), k = +to, sp = document.querySelector(`.car .strip[data-car="${ci}"]`); if (!sp) return;
  stripGo(sp, a ? stripAt(sp) + k : k);
});
function lbAt() { const s = $('lbStrip'); return Math.max(0, Math.min(s.children.length - 1, Math.round(s.scrollLeft / (s.clientWidth || 1)))) }
function lbSync() {
  const s = $('lbStrip'), n = s.children.length, i = lbAt(), multi = n > 1;
  ['lbPrev', 'lbNext', 'lbCnt'].forEach(id => $(id).classList.toggle('hide', !multi));
  $('lbCnt').textContent = `${i + 1} / ${n}`; $('lbPrev').disabled = i <= 0; $('lbNext').disabled = i >= n - 1;
}
function lbGo(d) { const s = $('lbStrip'); s.scrollTo({ left: Math.max(0, Math.min(s.children.length - 1, lbAt() + d)) * s.clientWidth, behavior: 'smooth' }) }
$('lbStrip').addEventListener('scroll', lbSync);
$('lbPrev').onclick = () => lbGo(-1); $('lbNext').onclick = () => lbGo(1);
new MutationObserver(() => { if (!$('lightbox').classList.contains('hide')) { $('lbStrip').scrollLeft = 0; lbSync() } }).observe($('lightbox'), { attributes: true, attributeFilter: ['class'] });
function edGo(d) { if (!ed) return; const n = Math.max(0, Math.min(ed.c.slides.length - 1, ed.i + d)); if (n !== ed.i) { ed.i = n; ed.box = null; edDraw() } }
$('edPrev').onclick = () => edGo(-1); $('edNext').onclick = () => edGo(1);
document.addEventListener('keydown', e => {
  if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.ctrlKey || e.metaKey || typingIn()) return;
  const d = e.key === 'ArrowLeft' ? -1 : 1;
  if (!$('lightbox').classList.contains('hide')) { e.preventDefault(); return lbGo(d) }
  if (!$('edSheet').classList.contains('hide')) { e.preventDefault(); return edGo(d) }
  if (!$('artSheet').classList.contains('hide')) return;
  const strips = [...document.querySelectorAll('.car .strip')].filter(sp => sp.children.length > 1 && sp.offsetParent);
  const focus = strips.find(sp => sp === document.activeElement || sp.contains(document.activeElement));
  const mid = innerHeight / 2, near = focus || strips.find(sp => { const r = sp.getBoundingClientRect(); return r.top < mid && r.bottom > mid }) || strips.find(sp => { const r = sp.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight });
  if (near) { e.preventDefault(); stripGo(near, stripAt(near) + d) }
});
// a failed audit is a link (editor 2026-12-08: "when Audit is failed, it should be clickable text so that I can find out why it
// got failed"): tap → the audit file is read from Finance_Repo and its failed gates are listed, each with what the gate wants.
const AUDIT_PATH = { carousel: s => `studio/carousels/${s}/audit.txt`, poster: s => `studio/posters/${s}/audit.txt`, reel: s => `studio/reels/${s}/audit/style.txt` };
const auditKey = (kind, slug) => `${kind}:${slug}`;
const auditBtn = (v, kind, slug) => `<button type="button" class="auditlink bad" data-audit="${esc(auditKey(kind, slug))}" aria-expanded="false">${esc(v || 'FAIL')} · why? ▾</button>`;
const auditBox = (kind, slug) => `<div class="auditwhy hide" data-auditbox="${esc(auditKey(kind, slug))}"></div>`;
function auditFailures(txt) {
  const lines = txt.split('\n'), head = (lines[0] || '').trim(), bad = [], warn = [];
  for (const l of lines) {
    const m = l.match(/^\s*([✗⚠])\s+(.+)$/); if (!m) continue;
    // carousel "Name · got · want …" · poster "Name: got" · reel "Name: got  (target …)"
    const t = m[2], cut = t.indexOf(' · ') > -1 && (t.indexOf(': ') < 0 || t.indexOf(' · ') < t.indexOf(': ')) ? [t.indexOf(' · '), 3] : t.indexOf(': ') > -1 ? [t.indexOf(': '), 2] : [t.length, 0];
    const name = t.slice(0, cut[0]), body = t.slice(cut[0] + cut[1]);
    const w = body.match(/^(.*?) · want (.*)$/s) || body.match(/^(.*?)\s+\(target (.*)\)$/s);
    (m[1] === '✗' ? bad : warn).push({ name: name.trim(), got: (w ? w[1] : body).trim(), want: (w ? w[2] : '').trim() });
  }
  return { head, bad, warn };
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-audit]'); if (!b) return;
  e.preventDefault();
  const key = b.dataset.audit, box = document.querySelector(`[data-auditbox="${CSS.escape(key)}"]`); if (!box) return;
  const open = box.classList.toggle('hide') === false; b.setAttribute('aria-expanded', String(open)); b.textContent = b.textContent.replace(/[▾▴]$/, open ? '▴' : '▾');
  if (!open || box.dataset.loaded) return;
  const [kind, ...rest] = key.split(':'), slug = rest.join(':');
  box.innerHTML = '<div class="hint">Reading the audit…</div>';
  try {
    const [f, lessons] = await Promise.all([fileText(AUDIT_PATH[kind](slug)).then(auditFailures), fileText('studio/LESSONS.md').catch(() => '')]);
    const seen = {}; lessons.split('\n').forEach(l => { const m = l.match(/^## (.+?) — failed in (\d+) of the last (\d+) posts/); if (m) seen[m[1]] = `${m[2]} of the last ${m[3]} posts` });
    const row = (x, cls) => `<li class="${cls}"><b>${esc(x.name)}</b>${x.got ? `<span class="got">${esc(x.got)}</span>` : ''}${x.want ? `<span class="want">Needs: ${esc(x.want)}</span>` : ''}${seen[x.name] ? `<span class="seen">Seen in ${esc(seen[x.name])} · the builders now get a lesson for it</span>` : ''}</li>`;
    box.innerHTML = (f.bad.length ? `<div class="ah">${esc(f.head)} — what failed:</div><ul>${f.bad.map(x => row(x, 'f')).join('')}</ul>` : `<div class="ah">${esc(f.head || 'No audit result')} — no failed gate listed in the audit file.</div>`)
      + (f.warn.length ? `<details><summary>${f.warn.length} warning${f.warn.length > 1 ? 's' : ''}</summary><ul>${f.warn.map(x => row(x, 'w')).join('')}</ul></details>` : '');
    box.dataset.loaded = '1';
  } catch (err) { box.innerHTML = `<div class="hint bad">${err.status === 404 ? 'No audit file for this post yet.' : esc(err.message || 'Could not read the audit.')}</div>` }
});
function drawCarousels() {
  $('carWrap').classList.toggle('hide', !cars.length);
  $('carCount').textContent = cars.length || '';
  // publication state (Phase 7 P1, 2026-12-19): built → needs repair | ready to publish → published (engine/jobs.py done/published).
  // A post closed with failing checks never reads as finished: it says Needs repair and lists what is left.
  const pubState = c => c.state === 'needs-repair' ? `<span class="tag" title="${esc((c.issues || []).join('\n'))}"><b class="bad">Needs repair${(c.issues || []).length ? ' · ' + c.issues.length : ''}</b></span>`
    : c.state === 'ready' ? '<span class="tag"><b class="ok">Ready to publish</b></span>' : c.state === 'published' ? '<span class="tag">Published</span>' : '';
  const st = (v, c) => v === 'PASS' ? '<b class="ok">PASS</b>' : v === 'CHOOSE' ? '<b>choose a cover option below</b>' : auditBtn(v, c.kind === 'poster' ? 'poster' : 'carousel', c.slug);
  $('carGrid').innerHTML = cars.map((c, ci) => `<div class="ref car">
      <div class="cw"><div class="strip" data-car="${ci}" tabindex="0" aria-label="Slides of ${esc(c.title || c.slug)}">${c.slides.map((s, i) => `<div class="sl" data-ci="${ci}" data-si="${i}">${s.type === 'video' ? '<span class="vtag">VIDEO</span><button class="play" type="button" aria-label="Play">▶</button>' : ''}</div>`).join('')}</div>
        ${c.slides.length > 1 ? `<span class="scnt" data-cnt="${ci}">1 / ${c.slides.length}</span><button class="snav prev" type="button" data-snav="${ci}:-1" aria-label="Previous slide" disabled>‹</button><button class="snav next" type="button" data-snav="${ci}:1" aria-label="Next slide">›</button>` : ''}</div>
      <div class="dots" data-dots="${ci}">${c.slides.map((_, i) => `<button type="button" class="${i ? '' : 'on'}" data-sgo="${ci}:${i}" aria-label="Slide ${i + 1}"></button>`).join('')}</div>
      <div class="body"><div class="note" style="font-size:15px">${esc(c.title || c.slug)}</div>
        <div class="tagrow" style="margin-top:2px"><span class="tag">${c.slides.length} slides</span>${pubState(c)}</div>
        <div class="meta"><span>${esc(c.slug)} · audit ${st(c.audit, c)}</span></div>${auditBox(c.kind === 'poster' ? 'poster' : 'carousel', c.slug)}
        <div class="meta"><span>${c.created ? `Created ${esc(whenIST(c.created))}` : ''}${c.rendered && c.rendered !== c.created ? `${c.created ? ' · ' : ''}updated ${esc(whenIST(c.rendered))}` : ''}${c.postDate ? ` · posts ${esc(fmtDate(c.postDate))}` : ''}</span></div><div class="meta" style="margin-top:4px">${costTag(c) || '<span class="cost">Claude use: not recorded</span>'}</div>
        <div class="acts"><button class="btn ghost small danger" data-pdel="${esc(c.slug)}" style="flex:none">Delete</button><button class="btn primary small" data-share="${ci}">${c.slides.length > 3 ? 'Save for Instagram' : ready[cars[ci].slug + cars[ci].rendered] ? `Open share sheet · ${cars[ci].slides.length} ready` : 'Post to Instagram'}</button>${c.caption ? `<button class="btn ghost small" data-cap="${ci}">Copy caption</button>` : ''}</div>
        <div class="acts${c.slides.length > 3 ? ' hide' : ''}"><button class="btn ghost small" data-save="${ci}" style="flex:1">Save to phone (1080×1350)</button></div>
        ${coverOptsHtml(c, ci)}
        ${rateHtml(c.slug, ci)}
        <div class="msg" id="carMsg${ci}"></div></div></div>`).join('');
  document.querySelectorAll('[data-cimg]').forEach(el => { const u = el.dataset.cimg; if (!u) return;
    if (carImgs[u]) el.style.backgroundImage = `url(${carImgs[u]})`;
    else rawFile(u, 'image/jpeg').then(b => { el.style.backgroundImage = `url(${carImgs[u] = URL.createObjectURL(b)})` }).catch(() => {}) });
  cars.forEach((c, ci) => c.slides.forEach((s, i) => {
    const key = c.slug + '/' + i, el = document.querySelector(`.sl[data-ci="${ci}"][data-si="${i}"]`);
    const show = u => { if (el) el.style.backgroundImage = `url(${u})` };
    if (carImgs[key]) show(carImgs[key]);
    else rawFile(s.type === 'video' ? s.poster : s.src, 'image/jpeg').then(b => show(carImgs[key] = URL.createObjectURL(b))).catch(() => {});
    if (s.type === 'video' && el) el.querySelector('.play').onclick = async ev => {
      ev.stopPropagation(); const btn = ev.currentTarget; btn.textContent = '…'; btn.disabled = true;
      try {
        const u = URL.createObjectURL(await rawFile(s.src, 'video/mp4'));
        const v = document.createElement('video'); v.src = u; v.controls = true; v.loop = true; v.playsInline = true; v.setAttribute('playsinline', '');
        btn.remove(); el.appendChild(v); v.play().catch(() => {});
      } catch (e) { btn.textContent = '▶'; btn.disabled = false; msg('carMsg' + ci, 'err', esc(e.message)) }
    };
  }));
  document.querySelectorAll('.car .strip').forEach(sp => sp.onscroll = () => stripSync(sp));
  document.querySelectorAll('[data-cap]').forEach(b => b.onclick = async () => {
    const c = cars[+b.dataset.cap];
    try { await navigator.clipboard.writeText(c.caption); msg('carMsg' + b.dataset.cap, 'ok', 'Caption copied.') }
    catch { msg('carMsg' + b.dataset.cap, 'err', 'This browser blocked the clipboard — long-press to copy:<br>' + esc(c.caption).replace(/\n/g, '<br>')) }
  });
  document.querySelectorAll('[data-share]').forEach(b => b.onclick = () => shareCarousel(+b.dataset.share, b));
}
// ---------- Creative trials (Archit 2026-12-30) ----------
// Finished experiments, kept apart from the feed: studio/creative-trials/index.json + assets, written by engine/creative_trials.py in
// Finance_Repo (contract: studio/schedule/README.md § Creative trials). No publish, share, schedule, fix or delete control here, nothing in Analytics,
// and a rating is one small file of its own (studio/creative-trials/ratings/<slug>.json): never a build request, never the studio's /rate.
let trials = [], trialPics = {}, trialPick = {};
const TRIALS = 'studio/creative-trials/';
const trialAt = p => p.startsWith('bookmarks/') ? p : TRIALS + p;      // a saved artwork is shown from the shelf, never copied
const timg = (p, alt, cls = '') => p ? `<img data-tsrc="${esc(p)}" alt="${esc(alt)}" loading="lazy"${cls ? ` class="${cls}"` : ''}>` : '';
async function loadTrials() {
  $('trialCount').textContent = '';
  try { trials = JSON.parse(await fileText(TRIALS + 'index.json')).trials || [] }
  catch (e) { trials = []; $('trialGrid').innerHTML = ''; return msg('trialMsg', e.status === 404 ? 'info' : 'err', e.status === 404 ? 'No creative trials yet.' : esc(e.message)) }
  $('trialMsg').className = 'msg';
  const got = await Promise.all(trials.map(t => fileText(`${TRIALS}ratings/${t.slug}.json`).then(JSON.parse).catch(() => null)));
  trials.forEach((t, i) => t.rating = got[i]);
  drawTrials();
}
const trialRate = (t, i) => `<div class="rate" role="group" aria-label="Rate this trial">${RATE.map(([v, ic, w]) =>
  `<button type="button" class="${(t.rating || {}).verdict === v ? 'on' : ''}" aria-pressed="${(t.rating || {}).verdict === v}" data-trv="${v}" data-tri="${i}"><span class="ic" aria-hidden="true">${ic}</span>${w}</button>`).join('')}</div>
  <div class="rwhy hide" id="trWhy${i}"><textarea id="trText${i}" placeholder="Why? (optional)">${esc((t.rating || {}).why || '')}</textarea>
  <div class="acts"><button class="btn primary small" type="button" data-trsend="${i}" style="flex:1">Save</button><button class="btn ghost small" type="button" data-trcancel="${i}">Cancel</button></div></div>
  <div class="hint" id="trSaid${i}">${t.rating ? `You rated it ${esc((RATE.find(r => r[0] === t.rating.verdict) || [])[2] || '')}${t.rating.why ? `: ${esc(t.rating.why)}` : ''}` : ''}</div>`;
const trialCost = c => { const over = (v, cap) => cap && v > cap ? ` (target ${typeof cap === 'number' && cap < 10 ? '$' + cap.toFixed(2) : cap.toLocaleString('en-IN')})` : '';
  return `<dl class="facts"><dt>Tokens</dt><dd>${c.tokens.toLocaleString('en-IN')}${over(c.tokens, c.target_tokens)}</dd><dt>Bought</dt><dd>$${c.usd.toFixed(3)}${over(c.usd, c.target_usd)}</dd><dt>Starts</dt><dd>${c.runs}</dd></dl>
    ${(c.attempts || []).length ? `<ul>${c.attempts.map(a => `<li>${esc(a.at)}: ${esc(a.ended)} · ${a.tokens.toLocaleString('en-IN')} tokens · $${a.usd.toFixed(3)}</li>`).join('')}</ul>` : ''}` };
// Two scorecards, words and pictures apart (Archit 2027-01-01): never one number; each mark names the slides it was read from, "unknown" is said as such
const MARK = { good: 'Good', partial: 'Partly', weak: 'Weak', hold: 'Hold', unknown: 'Not known' };
const trialCard = (name, c) => {                     // one broken card says so and takes nothing else with it
  const rows = (c && Array.isArray(c.rows) ? c.rows : []).filter(r => r && typeof r === 'object' && r.what), n = k => rows.filter(r => r.mark === k).length;
  if (!rows.length) return `<div class="reader" data-tscore="${name}"><b>${name}:</b> no whole scorecard.</div>`;
  const on = r => Array.isArray(r.slides) ? r.slides.filter(Number.isInteger) : [];
  return `<details data-tscore="${name}"><summary>${name} <span class="tally">${['good', 'partial', 'weak', 'hold', 'unknown'].filter(n).map(k => `<i class="mk ${k}">${n(k)} ${MARK[k].toLowerCase()}</i>`).join('')}</span></summary>
    <p class="hint">${esc([c.about, c.by].filter(x => typeof x === 'string' && x).join('. '))}</p><ul class="marks">${rows.map(r => `<li><i class="mk ${MARK[r.mark] ? esc(r.mark) : 'unknown'}">${MARK[r.mark] || 'Not known'}</i><div><b>${esc(String(r.what))}</b>${on(r).length ? ` <span class="sub">slide${on(r).length > 1 ? 's' : ''} ${on(r).join(', ')}</span>` : ''}<br>${esc(typeof r.why === 'string' ? r.why : 'No reason given.')}</div></li>`).join('')}</ul></details>` };
const trialReader = r => {                            // a score counts for these slides only when Finance_Repo proved it: version "this" and current true, the two together
  if (!r || typeof r !== 'object') return '<div class="reader"><b>Fresh reader:</b> nothing recorded.</div>';
  const ok = typeof r.score === 'number' && typeof r.of === 'number' && r.score >= 0 && r.score <= r.of, now = r.current === true && r.version === 'this';
  return `<div class="reader"><b>Fresh reader:</b> ${ok ? `${r.score} of ${r.of}${now ? '' : r.version === 'earlier' ? ', for an earlier version' : ', version not proven'}. ` : ''}${esc(typeof r.note === 'string' ? r.note : '')}</div>` };
const trialScores = s => s && typeof s === 'object' ? trialCard('Words', s.copy) + trialCard('Pictures', s.visual) + trialReader(s.reader)
  : '<div class="reader"><b>Scorecards:</b> not made yet.</div>';
function drawTrials() {
  $('trialCount').textContent = trials.length || '';
  $('trialGrid').innerHTML = trials.map((t, i) => { const id = 't' + i, n = t.slides.length;
    return `<div class="ref car trial" data-trial="${esc(t.slug)}">
      <div class="cw"><div class="strip" data-car="${id}" tabindex="0" aria-label="Slides of ${esc(t.title)}">${t.slides.map((s, k) => `<div class="sl" data-tbg="${esc(s.type === 'video' ? s.poster : s.src)}">${s.type === 'video' ? `<span class="vtag">VIDEO</span><button class="play" type="button" data-tplay="${esc(s.src)}" aria-label="Play the moving cover">▶</button>` : ''}</div>`).join('')}</div>
        <span class="scnt" data-cnt="${id}">1 / ${n}</span><button class="snav prev" type="button" data-snav="${id}:-1" aria-label="Previous slide" disabled>‹</button><button class="snav next" type="button" data-snav="${id}:1" aria-label="Next slide">›</button></div>
      <div class="dots" data-dots="${id}">${t.slides.map((_, k) => `<button type="button" class="${k ? '' : 'on'}" data-sgo="${id}:${k}" aria-label="Slide ${k + 1}"></button>`).join('')}</div>
      <div class="body"><div class="note" style="font-size:15px">${esc(t.title)}</div>
        <div class="tagrow" style="margin-top:2px"><span class="tag">${esc(t.kind || 'Experiment')}</span><span class="tag"><b class="${t.certified ? 'ok' : 'bad'}">${t.certified ? 'Certified by the engine' : 'Not certified'}</b></span></div>
        <div class="meta"><span>${esc(t.when)} · ${esc(t.subject)}</span></div>
        <div class="id" style="margin-top:8px;word-break:normal">${esc(t.certification)}</div>
        <div class="id" style="margin-top:6px;word-break:normal"><b>Editorial view:</b> ${esc(t.editorial)}</div>
        ${trialScores(t.scores)}
        ${trialRate(t, i)}<div class="msg" id="trMsg${i}"></div>
        <details data-tmore><summary>Instagram grid size</summary>${timg(t.grid, 'The slides at the size of an Instagram grid', 'gridpic')}</details>
        <details data-tmore><summary>${t.covers.length ? 'Both covers' : 'Covers'}</summary>${t.covers.length ? '' : '<div class="hint">No cover was made for this one.</div>'}<div class="two">${t.covers.map(c => `<figure>${timg(c.src, c.idea)}<figcaption><b>${c.chosen ? 'Used' : 'Not used'}</b> · ${esc(c.idea)}</figcaption></figure>`).join('')}</div>
          ${t.film ? `<h4>${t.film.used ? 'Moving cover' : 'Clip that was refused'}</h4><div class="film" data-film="${esc(t.film.src)}"><button class="btn ghost small" type="button" data-tfilm>▶ Play</button></div><figcaption class="hint">${esc(t.film.note)}</figcaption>` : ''}</details>
        <details data-tmore><summary>Corrected pictures${t.corrections.length ? ` (${t.corrections.length})` : ''}</summary>${t.corrections.map(c => `<figure>${timg(c.src, `Slide ${c.slide}, first and corrected`, 'wide')}<figcaption><b>Slide ${c.slide}, first and corrected.</b> ${esc(c.why)}</figcaption></figure>`).join('') || '<div class="hint">No picture was corrected.</div>'}</details>
        <details data-tmore><summary>Saved artwork offered, and what it did</summary><p class="hint">${esc(t.influence)}</p><div class="refs">${t.references.map(r => `<figure>${timg(r.src, 'Saved artwork')}<figcaption><b>${esc(r.verdict)}</b>${r.what ? ` · ${esc(r.what)}` : ''}</figcaption></figure>`).join('')}</div></details>
        <details data-tmore><summary>Cost, tokens and attempts</summary>${trialCost(t.cost)}</details>
      </div></div>` }).join('');
  const pic = (p, type = 'image/jpeg') => trialPics[p] = trialPics[p] || rawFile(trialAt(p), p.endsWith('.png') ? 'image/png' : type).then(b => URL.createObjectURL(b)).catch(e => { delete trialPics[p]; throw e });
  document.querySelectorAll('[data-tbg]').forEach(el => pic(el.dataset.tbg).then(u => el.style.backgroundImage = `url(${u})`).catch(() => {}));
  document.querySelectorAll('#trialGrid details').forEach(d => d.ontoggle = () => d.open && d.querySelectorAll('img[data-tsrc]:not([src])').forEach(im =>
    pic(im.dataset.tsrc).then(u => im.src = u).catch(() => im.insertAdjacentHTML('afterend', '<span class="hint">Picture not found.</span>'))));
  const film = async (btn, path, put) => { const was = btn.textContent; btn.textContent = '…'; btn.disabled = true;
    try { const v = document.createElement('video'); v.src = await pic(path, 'video/mp4'); v.controls = v.loop = v.muted = v.playsInline = true; v.setAttribute('playsinline', ''); put(v); btn.remove(); v.play().catch(() => {}) }
    catch (e) { btn.textContent = was; btn.disabled = false; msg('trialMsg', 'err', esc(e.message)) } };
  document.querySelectorAll('[data-tplay]').forEach(b => b.onclick = ev => { ev.stopPropagation(); film(b, b.dataset.tplay, v => b.parentElement.appendChild(v)) });
  document.querySelectorAll('[data-tfilm]').forEach(b => b.onclick = () => film(b, b.parentElement.dataset.film, v => b.parentElement.appendChild(v)));
  document.querySelectorAll('#trialGrid .strip').forEach(sp => sp.onscroll = () => stripSync(sp));
}
document.addEventListener('click', async e => {
  const rv = e.target.closest('[data-trv]'), rs = e.target.closest('[data-trsend]'), rc = e.target.closest('[data-trcancel]'); if (!rv && !rs && !rc) return;
  const i = +(rv ? rv.dataset.tri : rs ? rs.dataset.trsend : rc.dataset.trcancel), t = trials[i];
  const mark = v => document.querySelectorAll(`[data-tri="${i}"]`).forEach(b => { b.classList.toggle('on', b.dataset.trv === v); b.setAttribute('aria-pressed', String(b.dataset.trv === v)) });
  if (rv) { trialPick[i] = rv.dataset.trv; mark(trialPick[i]); $('trWhy' + i).classList.remove('hide'); return }
  if (rc) { mark((t.rating || {}).verdict); $('trWhy' + i).classList.add('hide'); return }
  rs.disabled = true;
  const said = { slug: t.slug, verdict: trialPick[i], why: $('trText' + i).value.trim(), at: new Date().toISOString() };
  try {
    await commitFiles([{ path: `${TRIALS}ratings/${t.slug}.json`, b64: b64utf8(JSON.stringify(said, null, 2) + '\n') }], `rm-inbox: creative trial ${t.slug} rated ${said.verdict}`);
    t.rating = said; $('trWhy' + i).classList.add('hide');
    $('trSaid' + i).textContent = `You rated it ${(RATE.find(r => r[0] === said.verdict) || [])[2]}${said.why ? `: ${said.why}` : ''}`; msg('trMsg' + i, 'ok', 'Saved with the trial.');
  } catch (err) { msg('trMsg' + i, 'err', esc(err.message)) }
  rs.disabled = false;
});
// full-size slides → the phone's share sheet (Instagram → Feed, or Save to Photos/Files); downloads where sharing files isn't supported.
// Two taps, by design: Chrome only allows navigator.share() inside the tap that asked for it, and fetching 6 slides from GitHub
// takes longer than that window ("Must be handling a user gesture"). Tap 1 fetches the slides; tap 2 opens the sheet instantly
// and copies the caption at the same moment, so in Instagram you only paste it.
const ready = {};                                   // slug + rendered → [File, …] (full-size slides, in order)
async function prepareCarousel(c, id) {
  const files = [];
  for (let i = 0; i < c.slides.length; i++) {
    const s = c.slides[i], path = s.full || s.src, ext = path.split('.').pop(), type = ext === 'mp4' ? 'video/mp4' : ext === 'png' ? 'image/png' : 'image/jpeg';
    msg(id, 'info', `Getting slide ${i + 1} of ${c.slides.length}…`);
    const blob = await rawFile(path, type), name = `${c.slug}-${String(i + 1).padStart(2, '0')}`;
    if (type === 'video/mp4') { files.push(new File([blob], name + '.mp4', { type })); continue }
    files.push(new File([await to45jpeg(blob)], name + '.jpg', { type: 'image/jpeg' }));
  }
  return files;
}
// Instagram's share flow can square-crop the later images of a carousel even with portrait chosen (editor 2026-11-27: "Instagram
// is cutting the last slides to square"). Every still goes out identical: exactly 1080×1350 (4:5), a flat sRGB JPEG, ~0.3–0.5 MB.
async function to45jpeg(blob) {
  const bmp = await createImageBitmap(blob), W = 1080, H = 1350;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const k = Math.max(W / bmp.width, H / bmp.height), w = bmp.width * k, h = bmp.height * k;   // cover: a 4:5 slide maps 1:1
  g.drawImage(bmp, (W - w) / 2, (H - h) / 2, w, h);
  return await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.92));
}
// Gallery order (editor 2026-11-27: "When it gets downloaded the sequence gets all messed up"). Android's gallery and Instagram's
// picker sort newest first, by "date taken" (EXIF) or by when the file arrived — to the second. So every slide carries an EXIF
// capture time one second apart with 01 the NEWEST, and the files download last-to-first (09 … 01) 1.2 s apart: the picker then
// shows 01, 02, 03 … from the top-left, the order you tap them in.
function withExifTime(buf, date) {                  // buf: ArrayBuffer of a JPEG → Uint8Array with an Exif APP1 (DateTime, DateTimeOriginal, DateTimeDigitized)
  const p2 = n => String(n).padStart(2, '0');
  const ts = `${date.getFullYear()}:${p2(date.getMonth() + 1)}:${p2(date.getDate())} ${p2(date.getHours())}:${p2(date.getMinutes())}:${p2(date.getSeconds())}\0`;
  const t = new Uint8Array(128), v = new DataView(t.buffer), str = (o, x) => { for (let i = 0; i < x.length; i++) t[o + i] = x.charCodeAt(i) };
  str(0, 'MM'); v.setUint16(2, 42); v.setUint32(4, 8);                       // big-endian TIFF, IFD0 at 8
  const ent = (o, tag, type, count, val) => { v.setUint16(o, tag); v.setUint16(o + 2, type); v.setUint32(o + 4, count); v.setUint32(o + 8, val) };
  v.setUint16(8, 2); ent(10, 0x0132, 2, 20, 38); ent(22, 0x8769, 4, 1, 58); v.setUint32(34, 0); str(38, ts);
  v.setUint16(58, 2); ent(60, 0x9003, 2, 20, 88); ent(72, 0x9004, 2, 20, 108); v.setUint32(84, 0); str(88, ts); str(108, ts);
  const app1 = new Uint8Array(4 + 6 + t.length); app1.set([0xFF, 0xE1, (app1.length - 2) >> 8, (app1.length - 2) & 255]);
  app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4); app1.set(t, 10);
  const j = new Uint8Array(buf); let at = 2;                                  // after SOI, and after a JFIF APP0 if there is one
  if (j[2] === 0xFF && j[3] === 0xE0) at = 4 + ((j[4] << 8) | j[5]);
  const out = new Uint8Array(j.length + app1.length); out.set(j.subarray(0, at)); out.set(app1, at); out.set(j.subarray(at), at + app1.length);
  return out;
}
async function saveInOrder(files) {                 // 09 … 01, 1.2 s apart, each JPEG stamped (01 newest) — see withExifTime
  const now = Date.now(), n = files.length;
  for (let i = n - 1; i >= 0; i--) {
    let f = files[i];
    if (f.type === 'image/jpeg') f = new File([withExifTime(await f.arrayBuffer(), new Date(now - i * 1000))], f.name, { type: 'image/jpeg' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    if (i) await new Promise(r => setTimeout(r, 1200));
  }
}
// Instagram's Android share import square-crops slides after the first few, whatever ratio is picked later (editor 2026-11-27,
// screenshot: slide 3 portrait, slide 4 boxed). Reliable route: save the slides to the phone and post from Instagram's own gallery.
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-save]'); if (!b) return;
  const ci = +b.dataset.save, c = cars[ci], id = 'carMsg' + ci, key = c.slug + c.rendered;
  b.disabled = true;
  try {
    const files = ready[key] || (ready[key] = await prepareCarousel(c, id));
    msg(id, 'info', `Saving ${files.length} slides in order… keep this page open (about ${Math.ceil(files.length * 1.2)} s).`);
    await saveInOrder(files);
    msg(id, 'ok', `Saved ${files.length} slides to your phone (${esc(c.slug)}-01 … -${String(files.length).padStart(2, '0')}, each 1080×1350). In your gallery they sit in order: <b>01 first (top-left), then 02, 03 …</b><br>In Instagram: <b>+ → Post</b> → tap <b>Select multiple</b> → tap the <b>⤢ crop icon</b> on the first photo so it shows portrait → tap the first ${files.length} photos left to right → Next.${c.caption ? ' The caption is copied — paste it.' : ''}`);
    if (c.caption && navigator.clipboard) navigator.clipboard.writeText(c.caption).catch(() => {});
  } catch (err) { msg(id, 'err', esc(err.message || String(err))) }
  b.disabled = false;
});
function shareCarousel(ci, btn) {
  const c = cars[ci], id = 'carMsg' + ci, key = c.slug + c.rendered, files = ready[key];
  if (c.slides.length > 3) {                          // Instagram's share import squares slides 4+ (editor 2026-11-27): save, then post from the gallery
    const sv = document.querySelector(`[data-save="${ci}"]`); if (sv) sv.click(); return;
  }
  if (files) {                                      // tap 2 — no await before share(): we're still inside the tap
    if (navigator.canShare && navigator.canShare({ files })) {
      const p = navigator.share({ files, title: c.title || c.slug });
      if (c.caption && navigator.clipboard) navigator.clipboard.writeText(c.caption).catch(() => {});
      msg(id, 'info', (c.caption ? 'Caption copied. Pick Instagram → Feed; the slides arrive in order (01 first). Paste the caption.' : 'Pick Instagram → Feed; the slides arrive in order (01 first).') + ' If Instagram boxes the later slides into squares, cancel and use “Save to phone” below instead — posting from Instagram’s gallery keeps every slide portrait.');
      p.then(() => msg(id, 'ok', 'Shared. In Instagram: Next → paste the caption → Share.')).catch(e => { if (e && e.name === 'AbortError') clearMsg(id); else msg(id, 'err', esc(e.message || String(e))) });
    } else {
      (async () => { await saveInOrder(files); msg(id, 'ok', `Downloaded ${files.length} files: 01 first (top-left) in your gallery.`) })();
    }
    return;
  }
  btn.disabled = true;                              // tap 1 — fetch the slides, then ask for the second tap
  prepareCarousel(c, id).then(f => {
    ready[key] = f; btn.disabled = false; btn.textContent = `Open share sheet · ${f.length} ready`;
    msg(id, 'ok', `${f.length} slides ready. Tap “Open share sheet”.`);
  }).catch(e => { btn.disabled = false; msg(id, 'err', esc(e.message || String(e))) });
}

// ---------- tab 3: library ----------
let lib = [], libSel = new Set(), libKind = '', libSort = 'new', libUnstudied = false, libTagsOpen = false, thumbs = {};   // library filters (editor 2026-11-18: newest first, filter by tag)
const SRCNAME = { x: 'X', ig: 'IG', yt: 'YT', upload: 'FILE' };
async function rawBlobUrl(path, type) {         // private repo: fetch the image with the token, show it as a blob URL
  const { tok, repo, branch } = cfg();
  try {
    const r = await fetch(`${API}/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github.raw' } });
    if (!r.ok) return null;
    return URL.createObjectURL(type ? new Blob([await r.arrayBuffer()], { type }) : await r.blob());
  } catch { return null }
}
const indexText = cards => '{"version":1,\n"cards":[\n' + cards.map(c => '  ' + JSON.stringify(c)).join(',\n') + '\n]}\n';
async function loadLibrary() {
  const { repo, branch } = cfg();
  $('libCount').textContent = 'Loading…';
  try {
    const j = JSON.parse(await fileText('references/index.json'));
    lib = (Array.isArray(j) ? j : j.cards || []).slice();
    drawLibrary();
    for (const c of lib) if (!thumbs[c.id]) rawBlobUrl(`references/cards/${c.id}/thumb.jpg`).then(u => { if (u) { thumbs[c.id] = u; const el = document.querySelector(`[data-pic="${CSS.escape(c.id)}"]`); if (el) el.style.backgroundImage = `url(${u})` } });
  } catch (e) { $('libCount').textContent = ''; msg('libMsg', 'err', e.status === 404 ? 'No library yet — add a reference first.' : esc(e.message)) }
}
const addedAt = c => Date.parse(c.added || c.downloaded || '') || 0;
const fmtDay = c => { const t = addedAt(c); return t ? dmy(t) : '' };
function drawLibrary() {
  const q = $('libQ').value.trim().toLowerCase();
  const tagsOf = c => [...new Set([...(c.tags || []), ...(c.tags_studier || [])])];
  const kindOf = c => c.kind || 'reel';
  // filter row: type · not studied · newest/oldest
  const kinds = [['', 'All'], ['reel', 'Reels'], ['carousel', 'Carousels'], ['image', 'Images']].filter(([k]) => !k || lib.some(c => kindOf(c) === k));
  $('libFilters').innerHTML = kinds.map(([k, n]) => `<button class="tag${libKind === k ? ' on' : ''}" data-k="${k}">${n}</button>`).join('') +
    `<button class="tag${libUnstudied ? ' on' : ''}" data-u="1">Not studied</button><button class="tag" data-s="1">${libSort === 'new' ? 'Newest first ↓' : 'Oldest first ↑'}</button>`;
  $('libFilters').querySelectorAll('[data-k]').forEach(b => b.onclick = () => { libKind = b.dataset.k; drawLibrary() });
  $('libFilters').querySelector('[data-u]').onclick = () => { libUnstudied = !libUnstudied; drawLibrary() };
  $('libFilters').querySelector('[data-s]').onclick = () => { libSort = libSort === 'new' ? 'old' : 'new'; drawLibrary() };
  // tag chips: every tag with its count, most used first; tap several to narrow (a reference must carry all of them)
  // hidden until "Tags" is tapped (editor 2026-11-25: too many chips on open); chosen tags always stay visible
  const count = {}; lib.forEach(c => tagsOf(c).forEach(t => count[t] = (count[t] || 0) + 1));
  const all = Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b)).filter(t => libTagsOpen || libSel.has(t));
  if (Object.keys(count).length) {
    $('libFilters').insertAdjacentHTML('beforeend', `<button class="tag tagbtn${libTagsOpen ? ' on' : ''}" data-tt="1">Tags${libSel.size ? ' · ' + libSel.size : ''} ${libTagsOpen ? '▴' : '▾'}</button>`);
    $('libFilters').querySelector('[data-tt]').onclick = () => { libTagsOpen = !libTagsOpen; drawLibrary() };
  }
  $('libTags').classList.toggle('hide', !all.length && !libSel.size);
  $('libTags').innerHTML = (libSel.size ? '<button class="tag" data-clear="1">✕ Clear tags</button>' : '') +
    all.map(t => `<button class="tag${libSel.has(t) ? ' on' : ''}" data-t="${esc(t)}">${esc(t)} <span style="opacity:.6">${count[t]}</span></button>`).join('');
  $('libTags').querySelectorAll('[data-t]').forEach(b => b.onclick = () => { libSel.has(b.dataset.t) ? libSel.delete(b.dataset.t) : libSel.add(b.dataset.t); drawLibrary() });
  const clr = $('libTags').querySelector('[data-clear]'); if (clr) clr.onclick = () => { libSel.clear(); drawLibrary() };
  const shown = lib.filter(c => [...libSel].every(t => tagsOf(c).includes(t)) && (!libKind || kindOf(c) === libKind) && (!libUnstudied || !c.studied) &&
    (!q || [c.id, c.note, ...(c.tags || []), ...(c.tags_studier || []), ...(c.techniques || [])].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => (libSort === 'new' ? 1 : -1) * (addedAt(b) - addedAt(a)) || b.id.localeCompare(a.id));   // newest first (by the date it was added)
  $('libCount').textContent = `${lib.length} reference${lib.length === 1 ? '' : 's'}${shown.length !== lib.length ? ` · ${shown.length} shown` : ''}`;
  $('libGrid').innerHTML = shown.map(c => {
    const gold = c.id === 'golden-reel-v3', src = gold ? 'gold' : (c.id.split('-')[0] || 'web');
    const link = c.src && /^https?:/.test(c.src) ? `<a href="${esc(c.src)}" target="_blank" rel="noopener">Open original ↗</a>` : '<span>uploaded file</span>';
    const kind = c.kind || 'reel', post = kind !== 'reel';
    const kindTag = kind === 'carousel' ? `<span class="src" style="left:auto;right:58px;background:var(--brand)">CAROUSEL · ${c.slides}</span>` : kind === 'image' ? '<span class="src" style="left:auto;right:58px;background:var(--brand)">IMAGE</span>' : '';
    const stats = post && c.motion == null ? `${c.slides} slide${c.slides === 1 ? '' : 's'} · ${c.images || 0} img · ${c.videos || 0} vid`
      : `${post ? `${c.slides} slides · ` : ''}pan ${c.pan ?? '–'}% · motion ${c.motion ?? '–'} · cuts ${c.cuts ?? '–'}`;
    const href = c.src && /^https?:/.test(c.src) ? c.src : '';
    return `<div class="ref"><div class="pic${href ? ' open' : ''}" data-pic="${esc(c.id)}" ${href ? `data-href="${esc(href)}"` : ''} style="${thumbs[c.id] ? `background-image:url(${thumbs[c.id]})` : ''}">${href ? '<span class="go">Open ↗</span>' : ''}
        ${gold ? '<span class="gold">HOUSE REFERENCE</span>' : `<span class="src">${esc(SRCNAME[src] || src.toUpperCase())}</span>${kindTag}<button class="del" data-del="${esc(c.id)}" aria-label="Delete">🗑</button>`}</div>
      <div class="body"><div class="id">${fmtDay(c) ? `<b>${fmtDay(c)}</b> · ` : ''}${esc(c.id)} · ${post ? kind + ' · ' : ''}${c.dur ? c.dur + 's' : ''} ${esc(c.aspect || '')}</div>
        <div class="note">${esc(c.note || (gold ? 'The golden reel' : 'No note'))}</div>
        <div class="tagrow" style="margin-top:4px">${c.learn_for && c.learn_for !== 'auto' ? `<span class="tag" style="background:var(--brand);color:#fff;box-shadow:none">learns: ${esc(LEARN_NAME[c.learn_for] || c.learn_for)}</span>` : ''}${tagsOf(c).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        ${(c.techniques || []).length ? `<ul class="tech">${c.techniques.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : `<div class="id" style="margin-top:6px">${c.studied ? '' : 'Techniques pending — run /study'}</div>`}
        <div class="meta"><span>${stats}</span>${link}</div></div></div>`;
  }).join('') || '<div class="card empty">Nothing matches.</div>';
  $('libGrid').querySelectorAll('[data-del]').forEach(b => b.onclick = ev => { ev.stopPropagation(); deleteRef(b, b.dataset.del) });
  $('libGrid').querySelectorAll('.pic[data-href]').forEach(p => p.onclick = () => window.open(p.dataset.href, '_blank', 'noopener'));
}
async function deleteRef(btn, id) {
  if (!armTap(btn, 'Delete?')) { msg('libMsg', 'info', `Tap <b>Delete?</b> again to delete ${esc(id)} (its video or slides, card and index entry).`); return }
  btn.disabled = true; msg('libMsg', 'info', `Deleting ${esc(id)}…`); show('libMsg');
  const { repo, branch } = cfg();
  try {
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const paths = tree.tree.filter(t => t.type === 'blob' && (t.path.startsWith(`references/cards/${id}/`) || t.path.startsWith(`references/inbox/${id}/`) || t.path === `references/inbox/${id}.mp4` || t.path === `references/inbox/${id}.json`)).map(t => ({ path: t.path, del: true }));
    await commitFiles(paths, `inbox: delete reference ${id}`, null, async head => {
      const r = await api(`/repos/${repo}/contents/references/index.json?ref=${head}`);   // fresh index on every attempt (the Action may have added one)
      const j = JSON.parse(utf8b64(r.content)), cards = (Array.isArray(j) ? j : j.cards || []).filter(c => c.id !== id);
      return [{ path: 'references/index.json', b64: b64utf8(indexText(cards)) }];
    });
    lib = lib.filter(c => c.id !== id); drawLibrary();
    msg('libMsg', 'ok', `Deleted ${esc(id)}.`); show('libMsg');
  } catch (e) { msg('libMsg', 'err', esc(e.message)); btn.disabled = false; show('libMsg') }
}
$('libQ').oninput = drawLibrary;
$('libAdd').onclick = () => showTab('learn');

$('upLearnWrap').innerHTML = learnSelect('auto', 'id="upLearn"');

// ---------- tab: plan — artwork for later posts, scheduled posts, the pre-market post ----------
// Writes queue files that Finance_Repo's news Action turns into studio/artwork/<id>/ and studio/schedule/items/<id>.json
// (engine/schedule.py ingest); the RM scheduler task runs them. Contract: Finance_Repo studio/schedule/README.md.
const istDay = (plus = 0) => new Date(Date.now() + 5.5 * 3600e3 + plus * 864e5).toISOString().slice(0, 10);
const jsonAt = p => fileText(p).then(JSON.parse).catch(() => null);
const fmtDate = d => dmy(String(d || '').length > 10 ? d : String(d || '').slice(0, 10));
const USE_AS = { cover: 'cover', wild: 'WILD slide', slide: 'a slide', any: 'Claude decides' };
const KIND_NAME = { carousel: 'Carousel', poster: 'Poster', reel: 'Reel', premarket: 'Pre-market post', postmarket: 'Post-market post', custom: 'Custom', continue: 'Chat run, continued' };
const SLOT_NAME = { premarket: 'pre-market post', postmarket: 'post-market post', any: 'any post' };
const useLine = a => (a.use_on === 'next' ? `next ${SLOT_NAME[a.slot] || 'post'}` : a.use_on ? `${fmtDate(a.use_on)} · ${SLOT_NAME[a.slot] || 'any post'}` : 'on the shelf') + ` · ${USE_AS[a.for] || a.for || ''}`;
let shelf = [], bmArt = [], artPick = new Set(), planPaths = [], planSha = {}, planLoading = false, planAgain = false, runBusy = {}, pickBusy = false;   // pickers list bookmarks with pictures (editor 2026-11-26)
const ART_RUNS = () => ({ ...RUNS, midday: { msg: 'ddMidMsg', art: 'ddMidArt', name: 'Midday deep-dive' }, evening: { msg: 'ddEveMsg', art: 'ddEveArt', name: 'Evening deep-dive' } });
const RUNS = { premarket: { hint: 'pmHint', btn: 'pmToggle', msg: 'pmMsg', art: 'pmArt', go: 'pmBuild', name: 'Pre-market' }, postmarket: { hint: 'poHint', btn: 'poToggle', msg: 'poMsg', art: 'poArt', go: 'poBuild', name: 'Post-market' } };

const topicDir = 'studio/schedule/flow-topics/';
let topicItems = [], topicVersion = 0;
function renderTopics() {
  const pending = topicItems.filter(t => t.status === 'queued');
  const last = topicItems.filter(t => t.status === 'assigned').at(-1);
  const row = (label,t) => `<div class="queueRow"><small>${esc(label)}</small><span>${esc(t.topic)}</span></div>`;
  $('topicList').innerHTML = (pending.length ? row('Up next',pending[0]) : '') +
    (pending.length > 1 ? `<details><summary>${pending.length - 1} more queued</summary>${pending.slice(1).map((t,i) => row('#'+(i+2),t)).join('')}</details>` : '') +
    (last ? row('Assigned · '+fmtDate(last.slug.slice(5)),last) : '');
}
async function loadTopics(paths) {
  const version = ++topicVersion;
  const queue = paths.filter(p => p.startsWith(topicDir) && p.endsWith('.json')).sort();
  const items = await Promise.all(queue.map(jsonAt));
  if (version !== topicVersion) return;
  topicItems = items.filter(t => t?.topic && (t.status === 'queued' || (t.status === 'assigned' && t.slug)));
  renderTopics();
}
if ($('topicForm')) $('topicForm').onsubmit = async e => {
  e.preventDefault();
  const field = $('flowTopic'), button = $('topicAdd');
  const topic = field.value.trim().replace(/\s+/g,' ');
  if (button.disabled || !topic) return;
  if (topicItems.some(t => t.status === 'queued' && t.topic.toLowerCase() === topic.toLowerCase()))
    return msg('topicMsg','info','Already queued.');
  button.disabled = field.disabled = true;
  const item = {topic, status:'queued', added:new Date().toISOString()};
  try {
    const path = topicDir + stamp() + '-' + crypto.randomUUID() + '.json';
    await commitFiles([{path, b64:b64utf8(JSON.stringify(item,null,2)+'\n')}], 'rm-inbox: queue a Sankey topic');
    topicVersion++;
    topicItems.push(item);
    field.value = '';
    renderTopics();
    msg('topicMsg','ok','Queued for a daily chart.');
  } catch (err) { msg('topicMsg','err',esc(err.message || 'Could not queue topic.')) }
  finally { button.disabled = field.disabled = false }
};

async function loadPlan() {
  if (!cfg().tok) return;
  if (planLoading) { planAgain = true; return }
  planLoading = true; const t0 = Date.now();                 // a read that began before a tap never overwrites it
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const blobs = tree.tree.filter(t => t.type === 'blob'), paths = planPaths = blobs.map(t => t.path);
    planSha = Object.fromEntries(blobs.map(t => [t.path, t.sha]));
    if ($('topicList')) loadTopics(paths).catch(() => msg('topicMsg','err','Queue unavailable.'));
    loadNow(paths).catch(e => msg('nowMsg', 'err', esc(e.message)));
    const errOf = p => paths.includes(p.replace(/\.json$/, '.error.txt'));
    // pre- and post-market switches (recurring.json)
    const rec = paths.includes('studio/schedule/recurring.json') ? await jsonAt('studio/schedule/recurring.json') : null;
    for (const [id, R] of Object.entries(RUNS)) {
      const run = rec && (rec.runs || []).find(r => r.id === id);
      const lastRun = paths.filter(p => new RegExp(`^studio/schedule/runs/[^/]+-${id}\\.json$`).test(p)).sort().pop();
      const lr = lastRun ? await jsonAt(lastRun) : null;
      if (!run) { $(R.hint).textContent = 'Not set up on this branch yet.'; $(R.btn).disabled = true; $(R.btn).textContent = '—'; continue }
      runCfg[id] = run; lastRunOf[id] = lr;                  // the hint is rebuilt whole: "+=" used to repeat "last run" on every refresh
      if (!runBusy[id] && (tapAt[id] || 0) < t0) setRunUI(id, run.enabled !== false, run); else drawRunHint(id);
    }
    loadDeepDives(paths, rec, t0).catch(e => msg('ddMidMsg', 'err', esc(e.message)));
    loadCalendar(paths, rec).catch(e => { $('calHol').innerHTML = `<div class="empty">${esc(e.message)}</div>` });
    // artwork: full shelf + uploads the Action hasn't filed yet
    const artJson = paths.filter(p => /^studio\/artwork\/[^/]+\/art\.json$/.test(p) && !p.startsWith('studio/artwork/queue/')).sort().reverse();
    const fresh = (await Promise.all(artJson.map(jsonAt))).filter(Boolean).sort((a, b) => (b.added || '').localeCompare(a.added || ''));
    if (!pickBusy && (tapAt.art || 0) < t0) shelf = fresh;
    const unavailable = new Set(fresh.filter(a => ['picked','used'].includes(a.status)).map(a => a.bookmark));
    const bmJson = paths.filter(p => !unavailable.has(p.split('/')[1]) && /^bookmarks\/[^/]+\/bookmark\.json$/.test(p)).sort().reverse().slice(0, 60);
    const have = Object.fromEntries(bmArt.map(b => [b.id, b]));
    bmArt = (await Promise.all(bmJson.map(p => have[p.split('/')[1]] || jsonAt(p)))).filter(b => b && (b.images || []).length);
    drawPicks();
    // scheduled posts: this week's items + queue
    const since = istDay(-7).replace(/-/g, '');
    const itemP = paths.filter(p => { const m = p.match(/^studio\/schedule\/items\/(\d{8})-[^/]+\.json$/); return m && m[1] >= since });
    const items = (await Promise.all(itemP.map(async p => ({ p, m: await jsonAt(p) })))).filter(x => x.m);
    const schQ = (await Promise.all(paths.filter(p => /^studio\/schedule\/queue\/[^/]+\.json$/.test(p)).map(async p => ({ p, m: await jsonAt(p), err: errOf(p) })))).filter(x => x.m);
    const buildP = paths.filter(p => /^studio\/schedule\/build\/[^/]+\.json$/.test(p)).sort().reverse().slice(0, 5);
    const builds = (await Promise.all(buildP.map(async p => ({ p, m: await jsonAt(p) })))).filter(x => x.m);
    drawUpcoming(items, schQ, builds);
  } catch (e) { msg('upMsg', 'err', esc(e.message)) }
  planLoading = false;
  if (planAgain) { planAgain = false; loadPlan() }
}

let runOn = {}, tapAt = {}, runCfg = {}, lastRunOf = {};      // id → enabled, as last read or set; recurring.json entry; last run
const runAt = id => (runCfg[id] && runCfg[id].at) || (id === 'premarket' ? '07:00' : '15:20');   // recurring.json is the truth
const clock = hm => { const [h, m] = hm.split(':').map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}` };
function drawRunHint(id) {
  const R = RUNS[id], on = runOn[id], lr = lastRunOf[id];
  $(R.hint).innerHTML = `<span class="pill ${on ? 'on' : 'off'}">${on ? 'ON' : 'OFF'}</span> Mon–Fri ${esc(clock(runAt(id)))} IST`
    + (lr && sameStudioDay(lr.date) ? ` · ${esc(lr.status)}` : '');
}
function setRunUI(id, on, run) {
  const R = RUNS[id]; runOn[id] = on; if (run) runCfg[id] = run;
  drawRunHint(id);
  $(R.btn).textContent = on ? 'Turn off' : 'Turn on'; $(R.btn).disabled = !!runBusy[id];
}
// Every switch writes the same file (recurring.json): one write at a time, each re-reading the file at the live head,
// so two quick taps (midday + evening, or any of the four) can never overwrite each other or lose to a 409/422 race.
let recQ = Promise.resolve();
function writeRecurring(message, mutate) {
  const job = recQ.then(async () => {
    const { repo } = cfg(); let out = null;
    await commitFiles([], message, null, async head => {
      const r = await api(`/repos/${repo}/contents/studio/schedule/recurring.json?ref=${head}`);
      const j = JSON.parse(utf8b64(r.content)); mutate(j); out = j;
      return [{ path: 'studio/schedule/recurring.json', b64: b64utf8(JSON.stringify(j, null, 2) + '\n') }];
    });
    loadCalendar(planPaths, out).catch(() => {});
    return out;
  });
  recQ = job.catch(() => {}); return job;
}
async function toggleRun(id) {
  if (runBusy[id] || !(id in runOn)) return;
  const R = RUNS[id], turnOn = !runOn[id], was = runOn[id];
  runBusy[id] = true; tapAt[id] = Date.now(); setRunUI(id, turnOn); $(R.btn).disabled = true; clearMsg(R.msg);
  try {
    const j = await writeRecurring(`rm-inbox: ${id} post ${turnOn ? 'on' : 'off'}`, j => (j.runs || []).forEach(x => { if (x.id === id) x.enabled = turnOn }));
    const run = (j.runs || []).find(x => x.id === id); tapAt[id] = Date.now(); setRunUI(id, !!run && run.enabled !== false, run);
    msg(R.msg, 'ok', turnOn ? `On — every market day at ${clock(runAt(id))} IST.` : `Off — no ${R.name.toLowerCase()} post until you turn it on again.`);
  } catch (e) { setRunUI(id, was); msg(R.msg, 'err', esc(e.message)) }
  runBusy[id] = false; $(R.btn).disabled = false;
}
// No "Skip a day" (removed, editor 2026-11-27): each of the four posts is switched off on its own card.
$('pmToggle').onclick = () => toggleRun('premarket');
$('poToggle').onclick = () => toggleRun('postmarket');
// the artwork a pre/post run will take: art.json use_on "next" + slot (or dated today) — one per post
const slotArt = (slot, a) => a.status === 'saved' && a.slot === slot && (a.use_on === 'next' || a.use_on === istDay());
const bmImg = b => `bookmarks/${b.id}/${b.images[0]}`;
function bmArtFiles(b, aid, extra) {                 // a bookmark as a shelf artwork: same art.json the studio reads
  const sha = planSha[bmImg(b)]; if (!sha) throw new Error('That bookmark’s picture isn’t on GitHub yet — refresh and try again.');
  const file = b.images[0], meta = { id: aid, file, title: (b.note || b.id).slice(0, 60), note: b.note || '', status: 'saved', use_on: null, slot: 'any', for: 'cover',
    by: 'rm-inbox', bookmark: b.id, added: new Date().toISOString(), ...extra };
  return [{ path: `studio/artwork/${aid}/${file}`, sha }, { path: `studio/artwork/${aid}/art.json`, b64: b64utf8(JSON.stringify(meta, null, 2) + '\n') }];
}
async function pickRunArt(slot, bmid) {            // bmid '' = no cover art
  if (pickBusy) return;
  const R = ART_RUNS()[slot], cur = shelf.filter(a => slotArt(slot, a)), b = bmArt.find(x => x.id === bmid);
  if (cur.length === (b ? 1 : 0) && (!b || cur[0].bookmark === bmid)) return closeArtSheet();      // no change
  pickBusy = true; tapAt.art = Date.now(); const before = shelf;
  const files = [];
  for (const a of cur) {
    if (a.bookmark) planPaths.filter(p => p.startsWith(`studio/artwork/${a.id}/`)).forEach(path => files.push({ path, del: true }));
    else files.push({ path: `studio/artwork/${a.id}/art.json`, b64: b64utf8(JSON.stringify({ ...a, use_on: null, slot: 'any' }, null, 2) + '\n') });
  }
  let added = [];
  try { if (b) { added = bmArtFiles(b, `bm-${bmid}-${slot}`.slice(0, 80), { use_on: 'next', slot }); files.push(...added) } }
  catch (e) { pickBusy = false; return msg(R.msg, 'err', esc(e.message)) }
  // show the choice at once; the commit follows
  shelf = shelf.filter(a => !cur.includes(a)).concat(b ? [{ id: `bm-${bmid}-${slot}`.slice(0, 80), bookmark: bmid, slot, use_on: 'next', status: 'saved', for: 'cover' }] : []);
  closeArtSheet(); drawPicks(); msg(R.msg, 'info', 'Saving…');
  try {
    await commitFiles(files, `rm-inbox: ${b ? 'set' : 'clear'} ${slot} cover art${b ? ` (bookmark ${bmid})` : ''}`);
    planPaths = planPaths.filter(p => !files.some(f => f.del && f.path === p)).concat(added.map(f => f.path));
    msg(R.msg, 'ok', b ? `Set — the next ${R.name.toLowerCase()} post uses it.` : 'Cleared — the studio makes its own cover.');
  } catch (e) { shelf = before; drawPicks(); msg(R.msg, 'err', esc(e.message)) }
  pickBusy = false;
}
let artSheetSlot = '';
function openArtSheet(slot) {
  artSheetSlot = slot;
  const cur = new Set(shelf.filter(a => slotArt(slot, a)).map(a => a.bookmark));
  $('artSheetTitle').textContent = `${(ART_RUNS()[slot] || { name: 'Post' }).name} cover art`;
  $('artGrid').innerHTML = `<button type="button" class="artpick none${cur.size ? '' : ' on'}" data-apick=""><span>No cover art<br><small>the studio makes its own</small></span></button>`
    + bmArt.map(b => `<button type="button" class="artpick${cur.has(b.id) ? ' on' : ''}" data-apick="${esc(b.id)}"><img data-pick-img="${esc(b.id)}" alt="" src="${bmThumb[b.id] || ''}"><span>${esc((b.note || b.id).slice(0, 40))}</span></button>`).join('')
    + (bmArt.length ? '' : '<p class="hint" style="grid-column:1/-1">No artwork with pictures yet — save one in Artwork.</p>');
  $('artSheet').classList.remove('hide'); document.body.style.overflow = 'hidden';
}
function closeArtSheet() { $('artSheet').classList.add('hide'); document.body.style.overflow = '' }
$('artGrid').addEventListener('click', e => { const x = e.target.closest('[data-apick]'); if (x && artSheetSlot) pickRunArt(artSheetSlot, x.dataset.apick) });
$('artSheetClose').onclick = closeArtSheet;
document.addEventListener('click', e => { const x = e.target.closest('[data-choose]'); if (x) openArtSheet(x.dataset.choose) });
async function buildRun(slot, btn) {       // editor 2026-11-27: build any of the four posts now, with an optional news link + note + cover art
  const R = ART_RUNS()[slot], el = { premarket: 'pm', postmarket: 'po', midday: 'ddMid', evening: 'ddEve' }[slot];
  const link = (($(el + 'Link') || {}).value || '').trim(), note = (($(el + 'BNote') || {}).value || '').trim();
  if (link && !/^https?:\/\/\S+\.\S+/.test(link)) return msg(R.msg, 'err', 'That link doesn’t look like a web address.');
  btn.disabled = true; const t0 = btn.textContent; btn.textContent = 'Sending…';
  try {
    const slug = DD[slot] ? ddSlug(slot) : `${slot}-${istDay()}`;     // deep dives never overwrite the day's first one
    const brief = [link && `Editor's story link: ${link}`, note].filter(Boolean).join('\n');
    const bf = buildFile(slug, slot, brief, { ...(link ? { link } : {}), action: `build-now-${slot}` });
    await commitFiles([bf], `rm-inbox: build ${slug} now${link ? ' (with a link)' : ''}`);
    planPaths = (planPaths || []).concat(bf.path);                  // a second tap before the next refresh gets its own slug
    msg(R.msg, 'ok', 'Building on GitHub now (about 30–60 minutes) — follow it in the bar at the top; it lands in <b>Studio</b>.'); pollLive(2500);
    if ($(el + 'Link')) $(el + 'Link').value = ''; if ($(el + 'BNote')) $(el + 'BNote').value = '';
  } catch (e) { msg(R.msg, 'err', esc(e.message)) }
  btn.disabled = false; btn.textContent = t0;
}
$('pmBuild').onclick = () => buildRun('premarket', $('pmBuild'));
$('poBuild').onclick = () => buildRun('postmarket', $('poBuild'));
document.addEventListener('click', e => { const b = e.target.closest('[data-runbuild]'); if (b) buildRun(b.dataset.runbuild, b) });

// ---------- deep dives (editor 2026-11-27, Finance_Repo studio/schedule/DEEPDIVE.md) ----------
// news/deepdive/<date>/<midday|evening>.json: 4–5 candidates (one stock/company, sector or macro theme each). Build this → chosen +
// a build request; Skip today → skipped; nothing by the build time → the scheduler builds the top pick with the next artwork.
const DD = { midday: { el: 'ddMid', name: 'Midday', menu: '11:30 am', build: '12:30 pm', runs: ['midday-menu', 'midday'] },
  evening: { el: 'ddEve', name: 'Evening', menu: '6:30 pm', build: '7:30 pm', runs: ['evening-menu', 'evening'] } };
const LENS = { stock: 'Stock', company: 'Company', sector: 'Sector', macro: 'Macro' };
let ddMenu = {}, ddBusy = {}, ddTap = {}, ddRuns = {};
async function loadDeepDives(paths, rec, tRead = Date.now()) {
  for (const [ed, D] of Object.entries(DD)) {
    const runs = (rec && rec.runs || []).filter(r => D.runs.includes(r.id));
    const on = runs.length && runs.every(r => r.enabled !== false);
    const ampm = t => { const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}` };
    const mr = runs.find(r => r.kind === 'menu'), br = runs.find(r => r.kind !== 'menu');
    if (mr) D.menu = ampm(mr.at); if (br) D.build = ampm(br.at);
    D.days = runs.length && runs.every(r => (r.days || '').split(',').length === 7) ? 'Every day' : 'Mon–Fri';
    ddRuns[ed] = runs;                                           // a read that began before a tap never overwrites it
    if (!ddBusy[ed] && (ddTap[ed] || 0) < tRead) ddOn[ed] = !!on;
    drawDDSwitch(ed, runs);
    const p = `news/deepdive/${istDay()}/${ed}.json`;
    if (ddBusy[ed]) continue;
    ddMenu[ed] = paths.includes(p) ? await jsonAt(p) : null;
    drawDeepDive(ed);
  }
}
function drawDeepDive(ed) {
  const D = DD[ed], m = ddMenu[ed], box = $(D.el + 'Menu');
  if (!m || !(m.candidates || []).length) { box.innerHTML = `<div class="empty">No topics yet</div>`; return }
  const pick = (m.candidates || []).find(c => c.id === (m.chosen || '')), top = m.top || m.candidates[0].id;
  if (m.status === 'skipped') { box.innerHTML = `<div class="ddstate">Skipped today${m.skipped_why ? ` — ${esc(m.skipped_why)}` : ''}.</div>`; return }
  if (['chosen', 'auto', 'building', 'built'].includes(m.status) && pick) {
    const w = { chosen: 'You chose', auto: 'Top pick (no choice in time)', building: 'Building', built: 'Built — in Studio' }[m.status];
    box.innerHTML = `<div class="ddstate"><b>${w}:</b> ${esc(pick.title || pick.subject)}${m.note ? `<br><span class="hint">Note: ${esc(m.note)}</span>` : ''}</div>`; return }
  const late = m.decide_by && Date.now() > Date.parse(m.decide_by);
  box.innerHTML = `<p class="hint" style="margin:8px 0 4px">${!m.decide_by ? 'Your requested menu — choose one to build.' : late ? 'Building the top pick now…' : `Choose one — if you don't, the top pick builds itself at ${D.build} (${inT(m.decide_by)}).`}</p>`
    + `<input class="ddnote" id="${D.el}Note" placeholder="optional note for the build">`
    + m.candidates.map(c => `<div class="dd"><div class="k"><span class="pill">${esc(LENS[c.lens] || c.lens || '')}</span>${c.id === top ? '<span class="pill top">Top pick</span>' : ''}<span class="hint" style="margin:0">${esc(c.subject || '')}</span></div>
      <h3>${esc(c.title || c.subject)}</h3>${c.why_today ? `<p><b>Why today:</b> ${esc(c.why_today)}</p>` : ''}${c.angle ? `<p><b>The angle:</b> ${esc(c.angle)}</p>` : ''}${c.not_a_repeat ? `<p>${esc(c.not_a_repeat)}</p>` : ''}
      <div class="row2"><button class="btn ${c.id === top ? 'primary' : 'ghost'} small" type="button" data-ddbuild="${ed}:${esc(c.id)}">Build this</button></div></div>`).join('')
    + `<div class="row2" style="margin-top:6px"><button class="btn ghost small" type="button" data-ddskip="${ed}">Skip today</button></div>`;
}
// a second deep dive that day gets -2, -3 … and never replaces the first (a build already requested counts too)
function ddSlug(ed) {
  const taken = s => (planPaths || []).some(p => p === `studio/carousels/${s}/carousel.json` || new RegExp(`^studio/schedule/build/build-\\d{8}-\\d{6}-${s}\\.json$`).test(p));
  let slug = `${ed}-${istDay()}`;
  for (let k = 2; taken(slug); k++) slug = `${ed}-${istDay()}-${k}`;
  return slug;
}
async function ddChoose(ed, cid) {                   // cid '' = skip today
  if (ddBusy[ed]) return;
  const D = DD[ed], m = ddMenu[ed], path = `news/deepdive/${istDay()}/${ed}.json`, note = (($(D.el + 'Note') || {}).value || '').trim();
  const c = cid && m.candidates.find(x => x.id === cid);
  ddBusy[ed] = true; msg(D.el + 'Msg', 'info', 'Saving…');
  try {
    const { repo } = cfg(); let gone = false;
    const slug = ddSlug(ed);
    await commitFiles(cid ? [buildFile(slug, ed, note, { prefer: '', action: 'deep-dive-build-this' })] : [], `rm-inbox: ${ed} deep dive — ${cid ? 'build ' + (c.subject || cid) : 'skip today'}`, null, async head => {
      const r = await api(`/repos/${repo}/contents/${path}?ref=${head}`);
      const j = JSON.parse(utf8b64(r.content));
      if (['chosen', 'auto', 'building', 'built', 'skipped'].includes(j.status)) { gone = true; throw new Error(`Already ${j.status} — refresh to see it.`) }
      Object.assign(j, cid ? { status: 'chosen', chosen: cid, note, chosen_at: new Date().toISOString(), by: 'rm-inbox' } : { status: 'skipped', skipped_why: 'skipped in RM Inbox', by: 'rm-inbox' });
      ddMenu[ed] = j;
      return [{ path, b64: b64utf8(JSON.stringify(j, null, 2) + '\n') }];
    });
    drawDeepDive(ed);
    msg(D.el + 'Msg', 'ok', cid ? 'Building on GitHub now (about 30–60 minutes) — follow it in the bar at the top; it lands in <b>Studio</b>.' : `Skipped — no ${D.name.toLowerCase()} deep dive today.`);
    if (cid) pollLive(2500);
  } catch (e) { msg(D.el + 'Msg', 'err', esc(e.message)) }
  ddBusy[ed] = false;
}
// Suggest subjects (editor 2026-11-28: "an option to ask it to suggest me from its search from our sources"): runs the
// deep-dive menu now (build-now kind menu → /deepdive-menu over ET, Mint, Google News) with an optional focus; the
// menu then shows in the card to choose from, and nothing builds by itself.
async function ddSuggest(ed, btn) {
  const D = DD[ed], focus = (($(D.el + 'Focus') || {}).value || '').trim();
  btn.disabled = true; const t0 = btn.textContent; btn.textContent = 'Asking…';
  try {
    const slug = `menu-${ed}-${istDay()}`;
    await commitFiles([buildFile(slug, 'menu', focus ? `Editor's focus: ${focus}` : '', { edition: ed, manual: true, action: 'suggest-subjects' })], `rm-inbox: suggest ${ed} deep-dive subjects now${focus ? ' (' + focus + ')' : ''}`);
    msg(D.el + 'Msg', 'ok', 'Searching our sources now — 4–5 subjects arrive here in about 10–15 minutes; then tap <b>Build this</b> on the one you want.'); pollLive(2500);
    if ($(D.el + 'Focus')) $(D.el + 'Focus').value = '';
  } catch (e) { msg(D.el + 'Msg', 'err', esc(e.message)) }
  btn.disabled = false; btn.textContent = t0;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-ddsuggest]'); if (b) ddSuggest(b.dataset.ddsuggest, b) });
const ddOn = {};                                   // edition → both its runs enabled, as last read or written
function drawDDSwitch(ed, runs) {
  const D = DD[ed], tg = $(D.el + 'Toggle'), on = !!ddOn[ed];
  $(D.el + 'Hint').innerHTML = runs && runs.length ? `<span class="pill ${on ? 'on' : 'off'}">${on ? 'ON' : 'OFF'}</span> ${D.days || 'Mon–Fri'} · menu ${D.menu} · builds ${D.build} IST` : 'Not set up yet.';
  tg.textContent = on ? 'Turn off' : 'Turn on'; tg.dataset.on = on ? '1' : ''; tg.disabled = !(runs && runs.length) || !!ddBusy[ed];
}
async function ddToggle(ed) {
  if (ddBusy[ed] || !(ddRuns[ed] || []).length) return;
  const D = DD[ed], tg = $(D.el + 'Toggle'), turnOn = !ddOn[ed], was = ddOn[ed];
  ddBusy[ed] = true; ddTap[ed] = Date.now(); ddOn[ed] = turnOn; clearMsg(D.el + 'Msg'); tg.disabled = true;
  drawDDSwitch(ed, ddRuns[ed]);
  try {
    const j = await writeRecurring(`rm-inbox: ${ed} deep dive ${turnOn ? 'on' : 'off'}`, j => (j.runs || []).forEach(x => { if (D.runs.includes(x.id)) x.enabled = turnOn }));
    const rs = (j.runs || []).filter(x => D.runs.includes(x.id)); ddRuns[ed] = rs;       // reflect what was really written
    ddOn[ed] = rs.length > 0 && rs.every(x => x.enabled !== false); ddTap[ed] = Date.now();
    msg(D.el + 'Msg', 'ok', turnOn ? `On — a menu ${D.days === 'Every day' ? 'every day' : 'every market day'} at ${D.menu}.` : `Off — no ${D.name.toLowerCase()} deep dive until you turn it on.`);
  } catch (e) { ddOn[ed] = was; msg(D.el + 'Msg', 'err', esc(e.message)) }
  ddBusy[ed] = false; drawDDSwitch(ed, ddRuns[ed]);
}
$('ddMidToggle').onclick = () => ddToggle('midday'); $('ddEveToggle').onclick = () => ddToggle('evening');
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ddbuild]'); if (b) { const [ed, id] = b.dataset.ddbuild.split(':'); return ddChoose(ed, id) }
  const k = e.target.closest('[data-ddskip]'); if (k) ddChoose(k.dataset.ddskip, '');
});
// "Top 5 now": a request file → Finance_Repo's market-now Action runs Codex Sol → news/morning/<date>/brief-<HHMM>.json
let nowTimer = null, nowBrief = null;
async function loadNow(paths) {
  clearTimeout(nowTimer);
  const reqs = paths.filter(p => /^studio\/schedule\/now\/[^/]+\.json$/.test(p)).sort().reverse();
  const last = reqs.length ? await jsonAt(reqs[0]) : null;
  const current = last && (sameStudioDay(last.added) || mins(last.started || last.added) < 15);
  const busy = current && (last.status === 'pending' || last.status === 'running' || !last.status);
  $('nowGo').disabled = !!busy; $('nowGo').textContent = busy ? 'Working…' : 'Top 5 now';
  if (busy) {
    const mins = Math.max(0, Math.round((Date.now() - Date.parse(last.added)) / 60000));
    msg('nowMsg', 'info', last.status === 'running' ? `Sol is reading the news… (${mins} min so far, about 3 in all)` : `Waiting for GitHub to start the run… (${mins} min)${mins > 4 ? ' — taking long: check the market-now run in GitHub → Actions' : ''}`);
    if (store.get(K.tab) === 'today') nowTimer = setTimeout(loadPlan, 15000);
  } else if (current && last.status === 'failed') msg('nowMsg', 'err', esc(last.error || 'The run failed.'));
  else clearMsg('nowMsg');
  // Only a current IST brief belongs in Market now. Earlier results remain in history.
  for (const r of reqs.slice(0, 6)) {
    if (last?.added && !current) break;
    const m = r === reqs[0] ? last : await jsonAt(r);
    if (m?.status === 'done' && m.result && sameStudioDay(m.finished || m.added)) {
      const b = await jsonAt(m.result);
      if (b && sameStudioDay(b.date || m.result.split('/')[2])) { drawBrief(b, m.result); drawHistory(paths); return }
    }
  }
  nowBrief = null; $('nowBrief').innerHTML = ''; drawHistory(paths);
}
// earlier briefs (editor 2026-11-27: "an expand bar which when clicked shows the older information")
let histOpen = false, histCache = {};
function drawHistory(paths) {
  const list = paths.filter(p => /^news\/morning\/\d{4}-\d\d-\d\d\/brief-\d{4}\.json$/.test(p) && (!nowBrief || p !== nowBrief.path)).sort().reverse();
  if (!list.length) { $('nowHist').innerHTML = ''; return }
  $('nowHist').innerHTML = `<button type="button" class="histbar" id="histBar"><span>Earlier briefs</span><span>${list.length} ${histOpen ? '▲' : '▼'}</span></button><div id="histList" class="${histOpen ? '' : 'hide'}"></div>`;
  $('histBar').onclick = () => { histOpen = !histOpen; drawHistory(paths) };
  if (histOpen) fillHistory(list.slice(0, 15));
}
async function fillHistory(list) {
  const el = $('histList'); if (!el) return;
  el.innerHTML = '<div class="empty">Loading…</div>';
  const items = await Promise.all(list.map(async p => histCache[p] || (histCache[p] = await jsonAt(p))));
  el.innerHTML = items.map((b, i) => !b ? '' : `<details class="hist"><summary><span class="when">${esc(fmtDate(b.date || list[i].split('/')[2]))} · ${esc(b.time_ist || '')} IST${b.market_phase ? ' · ' + esc(b.market_phase) : ''}</span><b>${esc(b.headline || '')}</b></summary>
    <ol>${(b.points || []).map(pt => `<li><b>${esc(pt.title)}</b><div class="w">${esc(pt.what || '')}</div>${pt.why ? `<div class="y">${esc(pt.why)}</div>` : ''}</li>`).join('')}</ol></details>`).join('');
}
function drawBrief(b, path) {
  nowBrief = { b, path };
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } };
  $('nowBrief').innerHTML = `<details class="hist latest"><summary><span class="when">${esc(fmtDate(b.date))} · ${esc(b.time_ist)} IST · ${esc(b.market_phase)}</span><b>${esc(b.headline || '')}</b><span class="more">Show the ${(b.points || []).length} points ▼</span></summary>
    <ol>${(b.points || []).map(p => `<li><b>${esc(p.title)}</b><div class="w">${esc(p.what)}</div><div class="y">${esc(p.why)}</div>
      ${(p.watch || []).length ? `<div class="tagrow" style="margin-top:4px">${p.watch.map(w => `<span class="tag">${esc(w)}</span>`).join('')}</div>` : ''}
      <div class="srcs">${(p.sources || []).map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.outlet || host(s.url))} ↗</a>`).join('')}</div></li>`).join('')}</ol>
    <div class="row"><button class="btn ghost small" id="nowPost">Make it a carousel</button><button class="btn ghost small" id="nowCopy">Copy</button></div></details>`;
  $('nowPost').onclick = () => briefToPost($('nowPost'));
  $('nowCopy').onclick = async () => {
    const t = `${b.headline}\n\n` + (b.points || []).map((p, i) => `${i + 1}. ${p.title} — ${p.what} ${p.why}`).join('\n');
    try { await navigator.clipboard.writeText(t); $('nowCopy').textContent = 'Copied' } catch { $('nowCopy').textContent = 'Copy failed' }
  };
}
async function briefToPost(btn) {                    // builds now on GitHub (build-now), not at the next scheduler slot
  if (!nowBrief) return;
  btn.disabled = true;
  const b = nowBrief.b, stamp13 = new Date(Date.now() + 5.5 * 3600e3).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
  const slug = `top5-${stamp13}`, leads = (b.points || []).flatMap(p => (p.sources || []).map(s => s.url)).filter(Boolean);
  try {
    const meta = { story: b.headline || 'Top 5', url: '', kind: 'carousel', notes: `Carousel from the Top 5 brief ${nowBrief.path}: the five points, one slide each, in that order.`,
      images: [], leads, added: new Date().toISOString() };
    await commitFiles([{ path: `news/inbox/${slug}/meta.json`, b64: b64utf8(JSON.stringify(meta, null, 2) + '\n') }, buildFile(slug, 'carousel', meta.notes, { action: 'top-five-to-carousel' })],
      'rm-inbox: carousel from the Top 5 brief, build now');
    msg('nowMsg', 'ok', 'Building the carousel on GitHub now — follow it in the bar at the top; it lands in Studio.');
    pollLive(2500);
  } catch (e) { msg('nowMsg', 'err', esc(e.message)); btn.disabled = false }
}
$('nowGo').onclick = async () => {
  const btn = $('nowGo'); btn.disabled = true; btn.textContent = 'Sending…'; clearMsg('nowMsg');
  try {
    const d = new Date(Date.now() + 5.5 * 3600e3).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    await commitFiles([{ path: `studio/schedule/now/now-${d}.json`, b64: b64utf8(JSON.stringify({ mode: 'brief', action: 'top-five-now', note: $('nowNote').value.trim(), added: new Date().toISOString(), status: 'pending', by: 'rm-inbox' }, null, 2) + '\n') }],
      'rm-inbox: top 5 now');
    $('nowNote').value = '';
    msg('nowMsg', 'info', 'Sent. GitHub starts the run in a few seconds; the 5 points appear here in about 3 minutes.');
    setTimeout(loadPlan, 4000);
  } catch (e) { msg('nowMsg', 'err', esc(e.message)); btn.disabled = false; btn.textContent = 'Top 5 now' }
};

async function removeFiles(btn, match, what, msgId) {
  if (!armTap(btn, 'Tap again to remove')) return;
  btn.disabled = true;
  try {
    const files = planPaths.filter(match).map(path => ({ path, del: true }));
    if (files.length) await commitFiles(files, `rm-inbox: remove ${what}`);
    msg(msgId, 'ok', `Removed ${esc(what)}.`);
  } catch (e) { msg(msgId, 'err', esc(e.message)); btn.disabled = false }
  await loadPlan();
}

// schedule a post
function bmThumbFor(b) {
  if (bmThumb[b.id]) return;
  bmThumb[b.id] = '';
  rawBlobUrl(bmImg(b)).then(u => { if (u) { bmThumb[b.id] = u; document.querySelectorAll(`[data-pick-img="${CSS.escape(b.id)}"]`).forEach(i => i.src = u) } });
}
const pickBtn = (b, on, attr) => `<button type="button" class="tag${on ? ' on' : ''}" ${attr}="${esc(b.id)}"><img data-pick-img="${esc(b.id)}" alt="" src="${bmThumb[b.id] || ''}">${esc((b.note || b.id).slice(0, 24))}</button>`;
function drawPicks() {
  const none = '<div class="empty">No artwork with pictures yet — save one in Artwork.</div>';
  bmArt.forEach(bmThumbFor);
  for (const [slot, R] of Object.entries(ART_RUNS())) {          // the card shows only the chosen picture; Choose opens the picker
    const a = shelf.find(x => slotArt(slot, x)), b = a && bmArt.find(x => x.id === a.bookmark);
    $(R.art).innerHTML = '';
    const cb = document.querySelector(`[data-choose="${slot}"]`); if (cb) cb.textContent = a ? 'Choose cover art · 1 set' : 'Choose cover art';
  }
  if (nArtId && !bmArt.some(b => b.id === nArtId)) nArtId = '';
  $('nArtPicks').innerHTML = bmArt.map(b => pickBtn(b, b.id === nArtId, 'data-npick')).join('') || none;
  $('nArtPicks').querySelectorAll('[data-npick]').forEach(x => x.onclick = () => {
    nArtId = nArtId === x.dataset.npick ? '' : x.dataset.npick;
    if (nArtId && nArt) { URL.revokeObjectURL(nArt.url); nArt = null; $('nArtPrev').classList.add('hide'); $('nArtPrev').innerHTML = '' }
    drawPicks();
  });
  artPick = new Set([...artPick].filter(id => bmArt.some(b => b.id === id)));
  $('schArt').innerHTML = bmArt.map(b => pickBtn(b, artPick.has(b.id), 'data-pick')).join('') || none;
  $('schArt').querySelectorAll('[data-pick]').forEach(x => x.onclick = () => { const id = x.dataset.pick; artPick.has(id) ? artPick.delete(id) : artPick.add(id); drawPicks() });
}
const schLinks = () => [...new Set(($('schLinks').value.match(/https?:\/\/[^\s<>"']+/g) || []).map(u => u.replace(/[),.]+$/, '')))];
function validateSch() { $('schSend').disabled = !$('schDate').value || !$('schTime').value || (!schLinks().length && !$('schBrief').value.trim()) }
['schDate', 'schTime', 'schLinks', 'schBrief'].forEach(id => $(id).addEventListener('input', validateSch));
$('schDate').value = istDay(1); validateSch();
$('schSend').onclick = async () => {
  const btn = $('schSend'); btn.disabled = true; clearMsg('schMsg');
  const at = `${$('schDate').value} ${$('schTime').value}`;
  const late = new Date(`${$('schDate').value}T${$('schTime').value}:00+05:30`) < new Date();
  try {
    const picked = bmArt.filter(b => artPick.has(b.id)), artFiles = picked.flatMap(b => bmArtFiles(b, `bm-${b.id}`.slice(0, 80), { for: 'any' }));
    const item = { kind: $('schKind').value, run_at: at, tz: 'Asia/Kolkata', links: schLinks(), brief: $('schBrief').value.trim(), artwork: picked.map(b => `bm-${b.id}`.slice(0, 80)), added: new Date().toISOString() };
    await commitFiles([...artFiles, { path: `studio/schedule/queue/sched-${Date.now()}.json`, b64: b64utf8(JSON.stringify(item, null, 2) + '\n') }],
      `rm-inbox: schedule ${item.kind} at ${at} IST`);
    msg('schMsg', 'ok', `Scheduled: ${esc(KIND_NAME[item.kind])} · ${esc(fmtDate($('schDate').value))} ${esc($('schTime').value)} IST${late ? ' — that time has passed, so it starts at the next check' : ''}. You’ll get a notification when the preview is in Studio.`);
    $('schLinks').value = ''; $('schBrief').value = ''; artPick.clear(); drawPicks(); validateSch();
    setTimeout(loadPlan, 2500);
  } catch (e) { msg('schMsg', 'err', esc(e.message)); btn.disabled = false }
};

function drawUpcoming(items, queued, builds = []) {
  const DOT = { pending: 'wait', started: 'run', done: 'ok', failed: 'err', cancelled: '' };
  const WORD = { pending: 'Scheduled', started: 'Building now', done: 'Done — see Studio', failed: 'Failed', cancelled: 'Cancelled' };
  const rows = [];
  const BW = { pending: 'Waiting for GitHub to start', running: 'Building now on GitHub', done: 'Ready — open Studio', failed: 'Failed' };
  for (const x of builds) { const m = x.m;
    rows.push({ at: m.added, html: item(DOT[m.status] ?? 'wait', `Build now · ${esc(KIND_NAME[m.kind] || m.kind)} · ${esc(m.slug)}`,
      `${BW[m.status] || esc(m.status)}${m.verdict ? ' · ' + esc(m.verdict.slice(0, 60)) : ''}`, m.error ? `<div class="e">${esc(m.error)}</div>` : '') }) }
  if (builds.some(x => ['pending', 'running'].includes(x.m.status)) && store.get(K.tab) === 'add') { clearTimeout(nowTimer); nowTimer = setTimeout(loadPlan, 30000) }
  for (const x of queued) rows.push({ at: x.m.run_at, html: item(x.err ? 'err' : 'wait', `${esc(KIND_NAME[x.m.kind] || x.m.kind)} · ${esc(dmyText(x.m.run_at))} IST`,
      x.err ? 'Couldn’t schedule it — remove and try again (needs a date and time).' : 'Saved · the studio files it within a minute',
      `${x.m.brief ? `<div class="s">“${esc(x.m.brief.slice(0, 90))}”</div>` : ''}<div class="acts"><button class="btn ghost small danger" data-sq="${esc(x.p)}">Remove</button></div>`) });
  for (const x of items.sort((a, b) => (a.m.run_at || '').localeCompare(b.m.run_at || ''))) {
    const m = x.m, when = (m.run_at || '').replace('T', ' ').slice(0, 16);
    rows.push({ at: m.run_at, html: item(DOT[m.status] ?? 'wait', `${esc(KIND_NAME[m.kind] || m.kind)} · ${esc(dmyText(when))} IST${m.slug ? ' · ' + esc(m.slug) : ''}`,
      `${WORD[m.status] || esc(m.status)}${m.links && m.links.length ? ` · ${m.links.length} link${m.links.length > 1 ? 's' : ''}` : ''}${(m.artwork || []).length ? ` · ${m.artwork.length} artwork` : ''}${m.error ? ' · ' + esc(m.error) : ''}`,
      `${m.brief ? `<div class="s">“${esc(m.brief.slice(0, 90))}”</div>` : ''}${m.status === 'pending' ? `<div class="acts"><button class="btn ghost small danger" data-cancel="${esc(x.p)}">Cancel</button></div>` : ''}`) });
  }
  $('upCount').textContent = rows.length || '';
  $('upList').innerHTML = rows.map(r => r.html).join('') || '<div class="empty">Nothing scheduled. The pre-market post runs by itself on market days.</div>';
  $('upList').querySelectorAll('[data-sq]').forEach(b => b.onclick = () => { const stem = b.dataset.sq.replace(/\.json$/, ''); removeFiles(b, p => p.startsWith(stem + '.'), 'scheduled post', 'upMsg') });
  $('upList').querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
    if (!armTap(b, 'Tap again to cancel')) return;
    b.disabled = true;
    try {
      const { repo } = cfg(), path = b.dataset.cancel;
      await commitFiles([], 'rm-inbox: cancel scheduled post', null, async head => {
        const r = await api(`/repos/${repo}/contents/${path}?ref=${head}`);
        const j = JSON.parse(utf8b64(r.content)); if (j.status === 'pending') j.status = 'cancelled';
        return [{ path, b64: b64utf8(JSON.stringify(j, null, 2) + '\n') }];
      });
      msg('upMsg', 'ok', 'Cancelled.');
    } catch (e) { msg('upMsg', 'err', esc(e.message)); b.disabled = false }
    await loadPlan();
  });
}

// ---------- bookmarks: the one place to save (editor 2026-11-26). The studio never reads them, except a bookmark the editor picks as artwork ----------
// Finance_Repo bookmarks/<id>/bookmark.json {id, url, note, source, images, added} + bookmarks/<id>/01.jpg …
// No Action processes them and no agent reads them (Finance_Repo bookmarks/README.md).
let bmShots = [], bms = [], bmPaths = [], bmShown = 60, bmSrc = 'unused', bmThumb = {}, bmLoading = false;
const BM_SRC = [['unused', 'Unused'], ['used', 'Used'], ['picked', 'In progress']];
let bmSel = null, bmEdit = null, bmRedrawLater = false;   // select mode: Set of bookmark ids (bulk delete, editor 2026-11-28) · id whose note is being edited
let bmUsed = {}, bmArts = {};   // bookmark id → the post that used it · bookmark id → its studio/artwork art.json files (to mark it not used again)
const bmSource = u => u ? srcOf(u) || 'web' : 'shot';
const ytId = u => { const m = (u || '').match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/); return m ? m[1] : '' };
const validateBm = () => { $('bmSave').disabled = !bmShots.length && !/^https?:\/\/\S+\.\S+/.test($('bmUrl').value.trim()) };
$('bmUrl').oninput = validateBm;
async function addBm(list) {
  for (const f of [...list].filter(f => f.type.startsWith('image/'))) {
    try { const blob = await compress(f); bmShots.push({ blob, url: URL.createObjectURL(blob) }) } catch { msg('bmMsg', 'err', `Couldn’t read ${esc(f.name || 'an image')}.`) }
  }
  drawBmShots();
}
function drawBmShots() {
  $('bmThumbs').innerHTML = bmShots.map((s, i) => `<div class="th"><img src="${s.url}" alt=""><div class="ctl"><span></span><button class="x" data-i="${i}" aria-label="Remove">×</button><span></span></div></div>`).join('');
  $('bmThumbs').querySelectorAll('button').forEach(b => b.onclick = () => { URL.revokeObjectURL(bmShots[+b.dataset.i].url); bmShots.splice(+b.dataset.i, 1); drawBmShots() });
  validateBm();
}
$('bmDrop').onclick = e => { if (e.target.tagName !== 'INPUT') $('bmFiles').click() };
$('bmFiles').onchange = () => { addBm($('bmFiles').files); $('bmFiles').value = '' };
['dragenter', 'dragover'].forEach(ev => $('bmDrop').addEventListener(ev, e => { e.preventDefault(); $('bmDrop').classList.add('over') }));
['dragleave', 'drop'].forEach(ev => $('bmDrop').addEventListener(ev, e => { e.preventDefault(); $('bmDrop').classList.remove('over') }));
$('bmDrop').addEventListener('drop', e => addBm(e.dataTransfer.files));
$('bmSave').onclick = async () => {
  const btn = $('bmSave'); btn.disabled = true; clearMsg('bmMsg');
  try {
    const url = ($('bmUrl').value.trim().match(/https?:\/\/[^\s<>"']+/) || [''])[0];
    const d = new Date(Date.now() + 5.5 * 3600e3).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    let tail = ''; try { tail = url ? slugify(new URL(url).hostname.replace(/^www\./, '').split('.')[0]) : 'shots' } catch {}
    // editor 2026-11-28: screenshots without a link → one bookmark per picture (a bulk upload of 50 = 50 bookmarks, never one stack).
    // With a link, its screenshots stay together on that link's bookmark.
    const base = `${d}-${tail || 'bm'}`, note = $('bmNote').value.trim(), added = new Date().toISOString();
    const groups = !url && bmShots.length > 1 ? bmShots.map((s, i) => ({ id: `${base}-${String(i + 1).padStart(Math.max(2, String(bmShots.length).length), '0')}`, shots: [s] })) : [{ id: base, shots: bmShots }];
    const files = [], metas = [];
    for (const g of groups) {
      const names = g.shots.map((_, i) => String(i + 1).padStart(2, '0') + '.jpg');
      const meta = { id: g.id, url, note, source: bmSource(url), images: names, added };
      for (let i = 0; i < g.shots.length; i++) files.push({ path: `bookmarks/${g.id}/${names[i]}`, b64: await readB64(g.shots[i].blob) });
      files.push({ path: `bookmarks/${g.id}/bookmark.json`, b64: b64utf8(JSON.stringify(meta, null, 2) + '\n') });
      metas.push(meta);
    }
    const id = groups.length > 1 ? `${base} (${groups.length} bookmarks)` : base;
    await commitFiles(files, `rm-inbox: bookmark ${id}`, p => bar('bmBar', p));
    msg('bmMsg', 'ok', metas.length > 1 ? `Saved ${metas.length} bookmarks — one per picture, in the list below.` : 'Saved — it’s in the list below.'); setTimeout(() => loadBookmarks(), 1500);
    bmShots.forEach(s => URL.revokeObjectURL(s.url)); bmShots = []; drawBmShots();
    $('bmUrl').value = ''; $('bmNote').value = ''; validateBm();
    bms.unshift(...metas);
  } catch (e) { msg('bmMsg', 'err', esc(e.message)); btn.disabled = false }
  bar('bmBar', null);
};
async function loadBookmarks(more) {
  if (bmLoading || !cfg().tok) return; bmLoading = true;
  try {
    if (!more) {
      const { repo, branch } = cfg();
      const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
      bmPaths = tree.tree.filter(t => t.type === 'blob' && /^bookmarks\/[^/]+\/bookmark\.json$/.test(t.path)).map(t => t.path).sort().reverse();
      const artP = tree.tree.filter(t => t.type === 'blob' && /^studio\/artwork\/[^/]+\/art\.json$/.test(t.path) && !t.path.startsWith('studio/artwork/queue/')).map(t => t.path);
      const arts = (await Promise.all(artP.map(async p => { const j = await jsonAt(p); return j && { ...j, _p: p } }))).filter(Boolean);
      bmArts = {}; arts.forEach(a => { if (a.bookmark) (bmArts[a.bookmark] = bmArts[a.bookmark] || []).push(a) });
      bmUsed = {};
      for (const a of arts) {
        if (!a.bookmark || !['picked','used'].includes(a.status)) continue;
        const prev = bmUsed[a.bookmark];
        if (!prev || (prev.status !== a.status ? a.status === 'used' : (a.used_at || '') > (prev.used_at || '')))
          bmUsed[a.bookmark] = a;
      }
    }
    const have = new Set(bms.map(b => b.id));
    const want = bmPaths.filter((p,i) => i < bmShown || bmUsed[p.split('/')[1]]).filter(p => !have.has(p.split('/')[1]));
    const got = (await Promise.all(want.map(jsonAt))).filter(Boolean);
    const keep = new Set(bmPaths.map(p => p.split('/')[1]));
    bms = [...bms, ...got].filter((b, i, a) => a.findIndex(x => x.id === b.id) === i && keep.has(b.id)).sort((a, b) => (b.id || '').localeCompare(a.id || ''));
    clearMsg('bmListMsg');
    if (typingIn() && $('bmGrid').contains(typingIn())) bmRedrawLater = true; else drawBookmarks();   // never redraw under a note being typed
  } catch (e) { msg('bmListMsg', 'err', esc(e.message)) }
  bmLoading = false;
}
function drawBookmarks() {
  const isPic = b => (b.images || []).length > 0, isUsed = b => !!bmUsed[b.id];
  const FILT = { unused: b => !isUsed(b), used: b => bmUsed[b.id]?.status === 'used', picked: b => bmUsed[b.id]?.status === 'picked' };
  const count = k => bmPaths.filter(p => FILT[k]({id:p.split('/')[1]})).length;
  $('bmFilter').innerHTML = BM_SRC.map(([k, n]) => `<button class="${bmSrc === k ? 'on' : ''}" data-f="${k}">${n} · ${count(k)}</button>`).join('');
  $('bmFilter').querySelectorAll('button').forEach(b => b.onclick = () => { bmSrc = b.dataset.f; drawBookmarks() });
  const shown = bms.filter(b => (FILT[bmSrc] || FILT.unused)(b));
  const NAME = { ig: 'Instagram', yt: 'YouTube', x: 'X', web: 'Link', shot: 'Picture' };
  $('bmGrid').innerHTML = shown.map(b => {
    const host = (() => { try { return new URL(b.url).hostname.replace(/^www\./, '') } catch { return '' } })();
    const day = dmy(b.added);
    const on = bmSel && bmSel.has(b.id);
    const noteHtml = bmSel ? (b.note ? `<div class="nt">${esc(b.note)}</div>` : '')
      : bmEdit === b.id ? `<textarea data-note="${esc(b.id)}" enterkeyhint="done" placeholder="How you'd use it — Claude listens, then decides">${esc(b.note || '')}</textarea><div class="ne"><button data-ncancel>Cancel</button><button data-nsave="${esc(b.id)}">Save</button></div>`
      : b.note ? `<div class="nt idea" data-nedit="${esc(b.id)}" title="Edit your idea">${esc(b.note)} ✎</div>` : `<div class="nt add" data-nedit="${esc(b.id)}">＋ Your idea for it</div>`;
    return `<div class="bm${on ? ' on' : ''}"><div class="bp" data-open="${esc(b.id)}">${bmSel ? `<span class="ck">${on ? '✓' : ''}</span>` : ''}<span class="big">${esc(NAME[b.source] || 'Link')}</span>${isUsed(b) ? `<span class="used">${FILT.used(b) ? 'Used' : 'In progress'}</span>` : ''}${(b.images || []).length > 1 ? `<span class="cnt">${b.images.length}</span>` : ''}</div>
      <div class="bb">${isUsed(b) ? `<div class="dt">${esc(bmUsed[b.id].used_by || 'Reserved')}</div>` : ''}${noteHtml}<div class="dt">${esc(day)}${host ? ' · ' + esc(host) : ''}</div>
      <div class="ba">${FILT.used(b) && !bmArts[b.id].some(a => a.status === 'picked') ? `<button class="again" data-again="${esc(b.id)}">Use again</button>` : b.url ? `<a href="${esc(b.url)}" target="_blank" rel="noopener">Open ↗</a>` : '<span></span>'}${bmSel ? '' : `<button data-del="${esc(b.id)}">Delete</button>`}</div></div></div>`;
  }).join('') || `<div class="empty" style="grid-column:1/-1">${bms.length ? 'Nothing matches.' : 'Nothing saved yet — save one above.'}</div>`;
  for (const b of shown) {
    const el = $('bmGrid').querySelector(`[data-open="${CSS.escape(b.id)}"]`); if (!el) continue;
    const set = u => { el.style.backgroundImage = `url(${u})`; el.querySelector('.big').classList.add('hide') };
    if (bmThumb[b.id]) set(bmThumb[b.id]);
    else if ((b.images || []).length) rawBlobUrl(`bookmarks/${b.id}/${b.images[0]}`).then(u => { if (u) { bmThumb[b.id] = u; set(u) } });
    else if (ytId(b.url)) { bmThumb[b.id] = `https://i.ytimg.com/vi/${ytId(b.url)}/hqdefault.jpg`; set(bmThumb[b.id]) }
    el.onclick = () => bmSel ? (bmSel.has(b.id) ? bmSel.delete(b.id) : bmSel.add(b.id), drawBookmarks())
      : (b.images || []).length ? openLightbox(b) : b.url && window.open(b.url, '_blank', 'noopener');
  }
  $('bmGrid').querySelectorAll('[data-nedit]').forEach(el => el.onclick = () => { bmEdit = el.dataset.nedit; drawBookmarks(); const t = $('bmGrid').querySelector('textarea[data-note]'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length) } });
  $('bmGrid').querySelectorAll('[data-ncancel]').forEach(el => el.onclick = () => { bmEdit = null; drawBookmarks() });
  $('bmGrid').querySelectorAll('[data-nsave]').forEach(el => el.onclick = () => saveBmNote(el, el.dataset.nsave, $('bmGrid').querySelector('textarea[data-note]').value.trim()));
  $('bmSelect').textContent = bmSel ? 'Cancel' : 'Select';
  $('bmSelBar').classList.toggle('hide', !bmSel); $('bmGrid').classList.toggle('selmode', !!bmSel);
  if (bmSel) {
    for (const id of [...bmSel]) if (!shown.some(b => b.id === id)) bmSel.delete(id);   // only what this section shows
    $('bmSelN').textContent = `${bmSel.size} selected`;
    $('bmSelDel').textContent = bmSel.size ? `Delete ${bmSel.size}` : 'Delete'; $('bmSelDel').disabled = !bmSel.size;
    $('bmSelAll').textContent = shown.length && shown.every(b => bmSel.has(b.id)) ? 'None' : 'All';
    $('bmSelAll').onclick = () => { if (shown.every(b => bmSel.has(b.id))) bmSel.clear(); else shown.forEach(b => bmSel.add(b.id)); drawBookmarks() };
  }
  $('bmGrid').querySelectorAll('[data-del]').forEach(btn => btn.onclick = () => deleteBm(btn, btn.dataset.del));
  $('bmGrid').querySelectorAll('[data-again]').forEach(btn => btn.onclick = () => useAgain(btn, btn.dataset.again));
  $('bmMore').classList.toggle('hide', bmSrc !== 'unused' || bmPaths.length <= bmShown);
}
async function openLightbox(b) {
  $('lbStrip').innerHTML = b.images.map((_, i) => `<img data-i="${i}" alt="">`).join(''); $('lightbox').classList.remove('hide');
  b.images.forEach(async (n, i) => { const u = i === 0 && bmThumb[b.id] ? bmThumb[b.id] : await rawBlobUrl(`bookmarks/${b.id}/${n}`); const im = $('lbStrip').querySelector(`[data-i="${i}"]`); if (u && im) im.src = u });
}
$('lbClose').onclick = () => $('lightbox').classList.add('hide');
// Use again (editor 2026-11-27: "an easy option to shift an image from used to not used, I want to repeat the design"):
// every art.json of this bookmark that is `used` → `released` + released_by "editor"; the picker offers it again and
// Finance_Repo's `art settle` never flips an editor release back.
async function useAgain(btn, id) {
  btn.disabled = true; btn.textContent = 'Moving…';
  try {
    const { repo } = cfg();
    await commitFiles([], `rm-inbox: bookmark ${id} → not used (use again)`, null, async head => {
      const out = [];
      for (const a of bmArts[id] || []) {
        if (a.status !== 'used') continue;
        const j = JSON.parse(utf8b64((await api(`/repos/${repo}/contents/${a._p}?ref=${head}`)).content));
        if (j.status !== 'used' || j.used_by !== a.used_by) throw new Error('Artwork changed. Reload first.');
        j.status = 'released'; j.released_by = 'editor'; j.released_at = new Date().toISOString();
        out.push({ path: a._p, b64: b64utf8(JSON.stringify(j, null, 2) + '\n') });
      }
      return out;
    });
    delete bmUsed[id]; (bmArts[id] || []).forEach(a => { if (a.status === 'used') a.status = 'released' }); drawBookmarks();
    msg('bmListMsg', 'ok', 'Available again.'); loadPlan();
  } catch (e) { btn.disabled = false; btn.textContent = 'Use again'; msg('bmListMsg', 'err', esc(e.message)) }
}
async function deleteBm(btn, id) {
  if (!armTap(btn, 'Sure?')) return;
  btn.disabled = true;
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const files = tree.tree.filter(t => t.type === 'blob' && t.path.startsWith(`bookmarks/${id}/`)).map(t => ({ path: t.path, del: true }));
    if (files.length) await commitFiles(files, `rm-inbox: delete bookmark ${id}`);
    bms = bms.filter(b => b.id !== id); bmPaths = bmPaths.filter(p => !p.startsWith(`bookmarks/${id}/`)); drawBookmarks();
  } catch (e) { msg('bmListMsg', 'err', esc(e.message)); btn.disabled = false }
}
$('bmMore').onclick = () => { bmShown += 60; loadBookmarks(true) };
// Enter saves (editor 2026-11-28: "Enter … should go for saving and not the next line"); Shift+Enter still makes a new line.
const enterSaves = e => e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229;
[['bmUrl', 'bmSave'], ['bmNote', 'bmSave'], ['popName', 'popSave'], ['popNote', 'popSave']].forEach(([f, b]) => $(f).addEventListener('keydown', e => {
  if (!enterSaves(e)) return; e.preventDefault(); if (!$(b).disabled) { $(f).blur(); $(b).click() }
}));
$('bmGrid').addEventListener('keydown', e => {
  const t = e.target.closest && e.target.closest('textarea[data-note]'); if (!t || !enterSaves(e)) return;
  e.preventDefault(); const b = $('bmGrid').querySelector('[data-nsave]'); if (b && !b.disabled) { b.click(); t.blur() }
});
// Bulk delete (editor 2026-11-28: "a checkbox kind of setup for bulk deleting together"): Select → tick cards → Delete n, one commit.
$('bmSelect').onclick = () => { bmSel = bmSel ? null : new Set(); bmEdit = null; clearMsg('bmListMsg'); drawBookmarks() };
$('bmSelDone').onclick = () => { bmSel = null; drawBookmarks() };
$('bmSelDel').onclick = async () => {
  const btn = $('bmSelDel'), ids = [...(bmSel || [])]; if (!ids.length) return;
  if (!armTap(btn, `Delete ${ids.length}? Tap again`)) return;
  btn.disabled = true; btn.textContent = 'Deleting…';
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const pre = ids.map(id => `bookmarks/${id}/`);
    const files = tree.tree.filter(t => t.type === 'blob' && pre.some(p => t.path.startsWith(p))).map(t => ({ path: t.path, del: true }));
    if (files.length) await commitFiles(files, `rm-inbox: delete ${ids.length} bookmark${ids.length > 1 ? 's' : ''}`);
    const gone = new Set(ids);
    bms = bms.filter(b => !gone.has(b.id)); bmPaths = bmPaths.filter(p => !gone.has(p.split('/')[1]));
    bmSel = null; drawBookmarks(); msg('bmListMsg', 'ok', `Deleted ${ids.length} bookmark${ids.length > 1 ? 's' : ''}.`);
  } catch (e) { msg('bmListMsg', 'err', esc(e.message)); btn.disabled = false; drawBookmarks() }
};
// Your idea for a bookmark (editor 2026-11-28): bookmark.json `note`, editable any time. The studio hears it and decides —
// take, bend or set aside for a fresher idea (Finance_Repo COVER-PLAYBOOK §7e), never a robot executing it.
async function saveBmNote(btn, id, note) {
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const { repo } = cfg(), p = `bookmarks/${id}/bookmark.json`;
    await commitFiles([], `rm-inbox: bookmark ${id} idea`, null, async head => {
      const j = JSON.parse(utf8b64((await api(`/repos/${repo}/contents/${p}?ref=${head}`)).content));
      j.note = note; j.note_updated = new Date().toISOString();
      return [{ path: p, b64: b64utf8(JSON.stringify(j, null, 2) + '\n') }];
    });
    const b = bms.find(x => x.id === id); if (b) b.note = note;
    bmEdit = null; drawBookmarks();
  } catch (e) { msg('bmListMsg', 'err', esc(e.message)); btn.disabled = false; btn.textContent = 'Save' }
}

// ---------- quick tags: one tap adds a tag the studio routes on (pacing → pacer agent, transitions → transitioner agent) ----------
const QUICK = ['pacing', 'transitions', 'hook', 'color', 'typography', 'kinetic'];
function drawQuick() {
  document.querySelectorAll('.quick').forEach(row => {
    const inp = $(row.dataset.for), cur = tagList(inp.value).map(t => t.toLowerCase());
    row.innerHTML = QUICK.map(t => `<button type="button" class="tag${cur.includes(t) ? ' on' : ''}" data-q="${t}">${t}</button>`).join('');
    row.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
      const list = tagList(inp.value), i = list.map(x => x.toLowerCase()).indexOf(b.dataset.q);
      if (i >= 0) list.splice(i, 1); else list.push(b.dataset.q);
      inp.value = list.join(', '); drawQuick();
    });
    inp.oninput = drawQuick;
  });
}
drawQuick();
['sendLinks', 'sendVid'].forEach(id => $(id).addEventListener('click', () => setTimeout(drawQuick, 1500)));

// ---------- share button: Android (installed page in the Share menu) and iPhone (a Shortcut opening ?url=…) ----------
// The phone opens The Rupee Magazine with ?url= / ?text= / ?title=. We keep the link until a token exists, put it in Links and
// leave one tap ("Send to studio"), so a stray reload never sends twice.
const SHARE_KEY = 'rm.shared';
function takeShared() {
  const q = new URLSearchParams(location.search);
  const found = ['url', 'text', 'title'].map(k => q.get(k) || '').join(' ').match(/https?:\/\/[^\s<>"']+/);
  if (found) { try { sessionStorage.setItem(SHARE_KEY, found[0]) } catch {} }
  if (q.has('url') || q.has('text') || q.has('title')) history.replaceState(null, '', location.pathname);
}
function applyShared() {
  let u = ''; try { u = sessionStorage.getItem(SHARE_KEY) || '' } catch {}
  if (!u || !cfg().tok) return;
  try { sessionStorage.removeItem(SHARE_KEY) } catch {}
  showTab('add');
  $('shareUrl').textContent = u; $('shareCard').classList.remove('hide');
  $('shareCard').querySelectorAll('[data-share]').forEach(b => b.onclick = () => {
    const to = b.dataset.share; $('shareCard').classList.add('hide');
    if (to === 'bookmark') { store.set('rm.sub.saved', 'bookmarks'); showTab('saved'); $('bmUrl').value = u; validateBm(); $('bmNote').focus(); return }
    if (to === 'reference') showTab('learn'); else showSub('add', to);
    if (to === 'news') { $('aurl').value = u; validateNews() }
    else {
      const cur = $('links').value.trim();
      if (!cur.includes(u)) $('links').value = (cur ? cur + '\n' : '') + u;
      parseLinks();
      msg('shareMsg', 'info', 'Add a note on what you like, then tap <b>Send to studio</b>.');
      const note = $('linkCards').querySelector('input'); if (note) note.focus();
    }
  });
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
takeShared();
boot();
applyShared();

// Back closes the open picture / sheet instead of the app (editor 2026-11-27: "back button closes the app"):
// opening an overlay pushes a history entry; Back pops it and closes the overlay; closing with × drops the entry.
(() => {
  const ids = ['lightbox', 'artSheet', 'edSheet'];
  let popping = false;
  const open = () => ids.some(id => $(id) && !$(id).classList.contains('hide'));
  const mo = new MutationObserver(recs => recs.forEach(r => {
    const el = r.target, shown = !el.classList.contains('hide'), was = !(r.oldValue || '').split(/\s+/).includes('hide');
    if (shown && !was) { try { history.pushState({ rmOverlay: el.id }, '') } catch {} }
    else if (!shown && was && !popping && history.state && history.state.rmOverlay === el.id) { try { history.back() } catch {} }
  }));
  ids.forEach(id => $(id) && mo.observe($(id), { attributes: true, attributeFilter: ['class'], attributeOldValue: true }));
  window.addEventListener('popstate', () => {
    if (!open()) return;
    popping = true;
    ids.forEach(id => { const el = $(id); if (el && !el.classList.contains('hide')) { el.classList.add('hide') } });
    document.body.style.overflow = '';
    setTimeout(() => { popping = false }, 0);
  });
})();

// ---------- pop culture shelf (editor 2026-11-28): anything hot (a show, a film in trend, a news moment, a controversy, a viral
// moment). Finance_Repo studio/popculture/<id>/cue.json {id, name, note, images, added, by, archived, uses} + 01.jpg …, written
// straight in one commit (contract: Finance_Repo studio/schedule/README.md § Pop-culture shelf). The pop-wit agent uses a cue only
// when it makes a post witty, funny or clever; the engine owns `uses` (picked → used); a used cue cools down, then comes back.
var popShots = [], pops = [], popCool = 14, popF = 'ready', popThumb = {}, popLoading = false;   // var: showTab runs loadPop at start-up, before this line
const validatePop = () => { $('popSave').disabled = !$('popName').value.trim() };
$('popName').oninput = validatePop;
async function addPop(list) {
  for (const f of [...list].filter(f => f.type.startsWith('image/'))) {
    try { const blob = await compress(f); popShots.push({ blob, url: URL.createObjectURL(blob) }) } catch { msg('popMsg', 'err', `Couldn’t read ${esc(f.name || 'an image')}.`) }
  }
  drawPopShots();
}
function drawPopShots() {
  $('popThumbs').innerHTML = popShots.map((s, i) => `<div class="th"><img src="${s.url}" alt=""><div class="ctl"><span></span><button class="x" data-i="${i}" aria-label="Remove">×</button><span></span></div></div>`).join('');
  $('popThumbs').querySelectorAll('button').forEach(b => b.onclick = () => { URL.revokeObjectURL(popShots[+b.dataset.i].url); popShots.splice(+b.dataset.i, 1); drawPopShots() });
}
$('popDrop').onclick = e => { if (e.target.tagName !== 'INPUT') $('popFiles').click() };
$('popFiles').onchange = () => { addPop($('popFiles').files); $('popFiles').value = '' };
['dragenter', 'dragover'].forEach(ev => $('popDrop').addEventListener(ev, e => { e.preventDefault(); $('popDrop').classList.add('over') }));
['dragleave', 'drop'].forEach(ev => $('popDrop').addEventListener(ev, e => { e.preventDefault(); $('popDrop').classList.remove('over') }));
$('popDrop').addEventListener('drop', e => addPop(e.dataTransfer.files));
$('popSave').onclick = async () => {
  const btn = $('popSave'), name = $('popName').value.trim(); if (!name) return;
  btn.disabled = true; clearMsg('popMsg');
  try {
    const id = `${istStamp()}-${slugify(name).slice(0, 40) || 'cue'}`, names = popShots.map((_, i) => String(i + 1).padStart(2, '0') + '.jpg');
    const istNow = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 19) + '+05:30';
    const meta = { id, name, note: $('popNote').value.trim(), images: names, added: istNow, by: 'rm-inbox', archived: false, uses: [] };
    const files = [];
    for (let i = 0; i < popShots.length; i++) files.push({ path: `studio/popculture/${id}/${names[i]}`, b64: await readB64(popShots[i].blob) });
    files.push({ path: `studio/popculture/${id}/cue.json`, b64: b64utf8(JSON.stringify(meta, null, 2) + '\n') });
    await commitFiles(files, `rm-inbox: pop culture ${id}`, p => bar('popBar', p));
    popShots.forEach(s => URL.revokeObjectURL(s.url)); popShots = []; drawPopShots();
    $('popName').value = ''; $('popNote').value = ''; validatePop();
    pops.unshift({ ...meta, _p: `studio/popculture/${id}/cue.json` }); popF = 'ready'; drawPop();
    msg('popMsg', 'ok', 'Saved. The writers can use it from the next post.');
  } catch (e) { msg('popMsg', 'err', esc(e.message)); btn.disabled = false }
  bar('popBar', null);
};
async function loadPop() {
  if (popLoading || !cfg().tok) return; popLoading = true;
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const paths = tree.tree.filter(t => t.type === 'blob' && /^studio\/popculture\/[^/]+\/cue\.json$/.test(t.path)).map(t => t.path);
    if (tree.tree.some(t => t.path === 'studio/popculture/config.json')) { const c = await jsonAt('studio/popculture/config.json'); if (c && c.cooldown_days) popCool = +c.cooldown_days }
    pops = (await Promise.all(paths.map(async p => { const j = await jsonAt(p); return j && { ...j, _p: p } }))).filter(Boolean)
      .sort((a, b) => (b.id || '').localeCompare(a.id || ''));
    clearMsg('popListMsg'); drawPop();
  } catch (e) { msg('popListMsg', 'err', esc(e.message)) }
  popLoading = false;
}
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function popState(c) {         // same rules as Finance_Repo engine/popculture.py state()
  if (c.archived) return { k: 'archived', t: 'Archived' };
  const uses = c.uses || [], pk = uses.find(u => u.status === 'picked');
  if (pk) return { k: 'used', t: `In progress · ${pk.slug || 'a post'}` };
  const last = uses.filter(u => u.status === 'used' && u.date).map(u => u.date.slice(0, 10)).sort().pop();
  if (last) { const back = addDays(last, popCool); if (istToday() < back) return { k: 'used', t: `Used ${fmtDate(last)} · back ${fmtDate(back)}`, last } }
  return { k: 'ready', t: last ? `Ready · last used ${fmtDate(last)}` : 'Ready', last };
}
function drawPop() {
  const F = [['ready', 'Ready'], ['used', 'Used'], ['archived', 'Archived']];
  $('popFilter').innerHTML = F.map(([k, n]) => `<button class="${popF === k ? 'on' : ''}" data-f="${k}">${n} · ${pops.filter(c => popState(c).k === k).length}</button>`).join('');
  $('popFilter').querySelectorAll('button').forEach(b => b.onclick = () => { popF = b.dataset.f; drawPop() });
  const shown = pops.filter(c => popState(c).k === popF);
  $('popList').innerHTML = shown.map(c => {
    const st = popState(c), n = (c.uses || []).filter(u => u.status === 'used').length;
    const last = (c.uses || []).filter(u => u.status === 'used' && u.how).pop();
    const canDel = !(c.uses || []).length;
    return `<div class="pop"><div class="pt" data-open="${esc(c.id)}">${esc((c.name || '?').trim().charAt(0).toUpperCase())}</div>
      <div class="pb"><div class="pn">${esc(c.name)}</div>${c.note ? `<div class="pnote">${esc(c.note)}</div>` : ''}
      <div class="pst ${st.k}">${esc(st.t)}${n ? ` · used ${n}×` : ''}</div>${last ? `<div class="pst">Last: ${esc(last.slug || '')}${last.how ? ' · ' + esc(String(last.how).slice(0, 90)) : ''}</div>` : ''}
      <div class="pa"><button data-arch="${esc(c.id)}">${c.archived ? 'Bring back' : 'Archive'}</button>${canDel ? `<button class="del" data-del="${esc(c.id)}">Delete</button>` : ''}</div></div></div>`;
  }).join('') || `<div class="empty">${pops.length ? 'Nothing here.' : 'Nothing saved yet. Add something hot above; with an empty shelf the posts are made as usual.'}</div>`;
  for (const c of shown) {
    const el = $('popList').querySelector(`[data-open="${CSS.escape(c.id)}"]`); if (!el || !(c.images || []).length) continue;
    const set = u => { el.style.backgroundImage = `url(${u})`; el.textContent = '' };
    if (popThumb[c.id]) set(popThumb[c.id]); else rawBlobUrl(`studio/popculture/${c.id}/${c.images[0]}`).then(u => { if (u) { popThumb[c.id] = u; set(u) } });
    el.onclick = () => openPopBox(c);
  }
  $('popList').querySelectorAll('[data-arch]').forEach(b => b.onclick = () => archivePop(b, b.dataset.arch));
  $('popList').querySelectorAll('[data-del]').forEach(b => b.onclick = () => deletePop(b, b.dataset.del));
}
function openPopBox(c) {
  $('lbStrip').innerHTML = c.images.map((_, i) => `<img data-i="${i}" alt="">`).join(''); $('lightbox').classList.remove('hide');
  c.images.forEach(async (n, i) => { const u = i === 0 && popThumb[c.id] ? popThumb[c.id] : await rawBlobUrl(`studio/popculture/${c.id}/${n}`); const im = $('lbStrip').querySelector(`[data-i="${i}"]`); if (u && im) im.src = u });
}
async function archivePop(btn, id) {               // the page only flips `archived`; it re-reads the file at the head so `uses` the engine wrote stay
  const c = pops.find(x => x.id === id); if (!c) return;
  btn.disabled = true;
  try {
    const { repo } = cfg(); let to;
    await commitFiles([], `rm-inbox: pop culture ${id} → ${c.archived ? 'back on the shelf' : 'archived'}`, null, async head => {
      const j = JSON.parse(utf8b64((await api(`/repos/${repo}/contents/${c._p}?ref=${head}`)).content));
      j.archived = to = !c.archived;
      Object.assign(c, j);
      return [{ path: c._p, b64: b64utf8(JSON.stringify(j, null, 2) + '\n') }];
    });
    popF = to ? 'archived' : popState(c).k; drawPop();
  } catch (e) { btn.disabled = false; msg('popListMsg', 'err', esc(e.message)) }
}
async function deletePop(btn, id) {
  if (!armTap(btn, 'Sure?')) return;
  btn.disabled = true;
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const files = tree.tree.filter(t => t.type === 'blob' && t.path.startsWith(`studio/popculture/${id}/`)).map(t => ({ path: t.path, del: true }));
    if (files.length) await commitFiles(files, `rm-inbox: delete pop culture ${id}`);
    pops = pops.filter(c => c.id !== id); drawPop();
  } catch (e) { btn.disabled = false; msg('popListMsg', 'err', esc(e.message)) }
}

// ---------- voice shelf (editor 2026-12-08: "newspapers' front pages for the last 20 days plus Instagram pages … use them as a model …
// add or replace monthly"). Writes Finance_Repo studio/voice/inbox/<id>/meta.json {id, kind, name, note, date, images, added, by,
// pinned, archived, status} + 01.jpg … in one commit (contract: Finance_Repo studio/voice/README.md). The voice-coach studies it into
// studio/VOICE.md (principles only); the engine owns status/studied/rotated; an upload older than 35 days rotates out unless pinned.
var vcShots = [], vcs = [], vcKind = 'newspaper', vcF = 'live', vcThumb = {}, vcLoading = false;
const VC_DAYS = 35;
const validateVoice = () => { $('vcSave').disabled = vcKind === 'headline' ? !$('vcHead').value.trim() : !vcShots.length };   // upload only (editor 2026-12-09): no name, date or note fields
$('vcKind').querySelectorAll('button').forEach(b => b.onclick = () => {
  vcKind = b.dataset.k; $('vcKind').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  $('vcShotBox').classList.toggle('hide', vcKind === 'headline'); $('vcHeadBox').classList.toggle('hide', vcKind !== 'headline');
  if (vcKind === 'headline') vcF = 'mine'; else if (vcF === 'mine') vcF = 'live';
  validateVoice(); drawVoice();
});
$('vcHead').oninput = validateVoice;
// the editor's own headlines (editor 2026-12-09: "a manual headline saving mechanism … an inventory for choosing when its
// applicable/contextual") → Finance_Repo studio/voice/headlines.json {headlines: [{id, text, note, added, by, used}]}; re-read at the head
const VH_PATH = 'studio/voice/headlines.json';
var vhs = [];
async function editHeadlines(message, change) {
  const { repo } = cfg();
  await commitFiles([], message, null, async head => {
    let j = { headlines: [] };
    try { j = JSON.parse(utf8b64((await api(`/repos/${repo}/contents/${VH_PATH}?ref=${head}`)).content)) } catch (e) { if (e.status && e.status !== 404) throw e }
    j.headlines = change(j.headlines || []); vhs = j.headlines;
    return [{ path: VH_PATH, b64: b64utf8(JSON.stringify(j, null, 2) + '\n') }];
  });
}
async function saveHeadline() {
  const btn = $('vcSave'), text = $('vcHead').value.trim().replace(/\s+/g, ' '), note = $('vcHNote').value.trim();
  if (!text) return; btn.disabled = true; clearMsg('vcMsg');
  try {
    const istNow = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 19) + '+05:30';
    const h = { id: `${istStamp()}-${slugify(text).slice(0, 32) || 'headline'}`, text, note, added: istNow, by: 'rm-inbox', used: [] };
    await editHeadlines(`rm-inbox: headline ${h.id}`, hs => [h, ...hs.filter(x => x.id !== h.id)]);
    $('vcHead').value = ''; $('vcHNote').value = ''; vcF = 'mine'; drawVoice();
    msg('vcMsg', 'ok', 'Saved. The writers consider it on the next post where it fits.');
  } catch (e) { msg('vcMsg', 'err', esc(e.message)) }
  validateVoice();
}
async function deleteHeadline(btn, id) {
  if (!armTap(btn, 'Sure?')) return;
  btn.disabled = true;
  try { await editHeadlines(`rm-inbox: delete headline ${id}`, hs => hs.filter(x => x.id !== id)); drawVoice() }
  catch (e) { btn.disabled = false; msg('vcListMsg', 'err', esc(e.message)) }
}
async function addVoice(list) {
  for (const f of [...list].filter(f => f.type.startsWith('image/'))) {
    try { const blob = await compress(f); vcShots.push({ blob, url: URL.createObjectURL(blob) }) } catch { msg('vcMsg', 'err', `Couldn’t read ${esc(f.name || 'an image')}.`) }
  }
  drawVoiceShots(); validateVoice();
}
function drawVoiceShots() {
  $('vcThumbs').innerHTML = vcShots.map((s, i) => `<div class="th"><img src="${s.url}" alt=""><div class="ctl"><span></span><button class="x" data-i="${i}" aria-label="Remove">×</button><span></span></div></div>`).join('');
  $('vcThumbs').querySelectorAll('button').forEach(b => b.onclick = () => { URL.revokeObjectURL(vcShots[+b.dataset.i].url); vcShots.splice(+b.dataset.i, 1); drawVoiceShots(); validateVoice() });
}
$('vcDrop').onclick = e => { if (e.target.tagName !== 'INPUT') $('vcFiles').click() };
$('vcFiles').onchange = () => { addVoice($('vcFiles').files); $('vcFiles').value = '' };
['dragenter', 'dragover'].forEach(ev => $('vcDrop').addEventListener(ev, e => { e.preventDefault(); $('vcDrop').classList.add('over') }));
['dragleave', 'drop'].forEach(ev => $('vcDrop').addEventListener(ev, e => { e.preventDefault(); $('vcDrop').classList.remove('over') }));
$('vcDrop').addEventListener('drop', e => addVoice(e.dataTransfer.files));
$('vcSave').onclick = async () => {
  if (vcKind === 'headline') return saveHeadline();
  const btn = $('vcSave'), name = `${vcKind === 'instagram' ? 'Instagram page' : 'Newspaper front page'} ${dmy(istToday())}`; if (!vcShots.length) return;
  btn.disabled = true; clearMsg('vcMsg');
  try {
    const id = `${istStamp()}-${slugify(name).slice(0, 40) || 'page'}`, names = vcShots.map((_, i) => String(i + 1).padStart(2, '0') + '.jpg');
    const istNow = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 19) + '+05:30';
    const meta = { id, kind: vcKind, name, note: '', date: istToday(), images: names, added: istNow, by: 'rm-inbox', pinned: false, archived: false, status: 'new' };
    const files = [];
    for (let i = 0; i < vcShots.length; i++) files.push({ path: `studio/voice/inbox/${id}/${names[i]}`, b64: await readB64(vcShots[i].blob) });
    files.push({ path: `studio/voice/inbox/${id}/meta.json`, b64: b64utf8(JSON.stringify(meta, null, 2) + '\n') });
    await commitFiles(files, `rm-inbox: voice ${id}`, p => bar('vcBar', p));
    vcShots.forEach(s => URL.revokeObjectURL(s.url)); vcShots = []; drawVoiceShots();
    validateVoice();
    vcs.unshift({ ...meta, _p: `studio/voice/inbox/${id}/meta.json` }); vcF = 'live'; drawVoice();
    msg('vcMsg', 'ok', 'Saved. The voice coach studies it at the next hourly run.');
  } catch (e) { msg('vcMsg', 'err', esc(e.message)); btn.disabled = false }
  bar('vcBar', null);
};
async function loadVoice() {
  if (vcLoading || !cfg().tok) return; vcLoading = true;
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const paths = tree.tree.filter(t => t.type === 'blob' && /^studio\/voice\/inbox\/[^/]+\/meta\.json$/.test(t.path)).map(t => t.path);
    vcs = (await Promise.all(paths.map(async p => { const j = await jsonAt(p); return j && { ...j, _p: p } }))).filter(Boolean)
      .sort((a, b) => (b.id || '').localeCompare(a.id || ''));
    vhs = tree.tree.some(t => t.path === VH_PATH) ? ((await jsonAt(VH_PATH)) || {}).headlines || [] : [];
    clearMsg('vcListMsg'); drawVoice();
  } catch (e) { msg('vcListMsg', 'err', esc(e.message)) }
  vcLoading = false;
}
function vcState(c) {           // same rules as Finance_Repo engine/voice.py (rotate: page date older than 35 days, unless pinned)
  if (c.archived) return { k: 'out', t: c.rotated ? `Rotated out ${fmtDate(c.rotated.slice(0, 10))}` : 'Rotated out' };
  const due = addDays(c.date || (c.added || '').slice(0, 10), VC_DAYS);
  const st = c.status === 'studied' ? `Studied${c.studied ? ' ' + fmtDate(c.studied.slice(0, 10)) : ''}` : 'Waiting for the voice coach';
  return { k: 'live', t: `${st} · ${c.pinned ? 'pinned' : 'rotates ' + fmtDate(due)}` };
}
function drawVoice() {
  const F = [['live', 'On the shelf'], ['out', 'Rotated out'], ['mine', 'My headlines']];
  $('vcFilter').innerHTML = F.map(([k, n]) => `<button class="${vcF === k ? 'on' : ''}" data-f="${k}">${n} · ${k === 'mine' ? vhs.length : vcs.filter(c => vcState(c).k === k).length}</button>`).join('');
  $('vcFilter').querySelectorAll('button').forEach(b => b.onclick = () => { vcF = b.dataset.f; drawVoice() });
  if (vcF === 'mine') {
    const rest = h => { const u = (h.used || []).map(x => x.at).sort().pop(); if (!u) return ''; const back = addDays(u.slice(0, 10), 30); return back > istToday() ? ` · resting until ${fmtDate(back)}` : '' };
    $('vcList').innerHTML = vhs.map(h => `<div class="pop"><div class="pb"><div class="pn">${esc(h.text)}</div>
      ${h.note ? `<div class="pnote">${esc(h.note)}</div>` : ''}<div class="pst ${(h.used || []).length ? 'used' : 'ready'}">${(h.used || []).length ? `Used ${(h.used || []).length}×${rest(h)}` : 'Not used yet'} · added ${fmtDate((h.added || '').slice(0, 10))}</div>
      <div class="pa"><button class="del" data-hdel="${esc(h.id)}">Delete</button></div></div></div>`).join('')
      || '<div class="empty">No headlines yet. Tap My headline above and save one; the writers use it when a story fits.</div>';
    $('vcList').querySelectorAll('[data-hdel]').forEach(b => b.onclick = () => deleteHeadline(b, b.dataset.hdel));
    return;
  }
  const shown = vcs.filter(c => vcState(c).k === vcF);
  $('vcList').innerHTML = shown.map(c => {
    const st = vcState(c), kind = c.kind === 'instagram' ? 'Instagram page' : 'Newspaper front page';
    return `<div class="pop"><div class="pt" data-open="${esc(c.id)}">${esc((c.name || '?').trim().charAt(0).toUpperCase())}</div>
      <div class="pb"><div class="pn">${esc(c.name)}</div><div class="pst">${kind} · ${fmtDate(c.date || '')} · ${(c.images || []).length} page(s)</div>
      ${c.note ? `<div class="pnote">${esc(c.note)}</div>` : ''}<div class="pst ${c.status === 'studied' ? 'ready' : 'used'}">${esc(st.t)}</div>
      <div class="pa"><button data-pin="${esc(c.id)}">${c.archived ? 'Bring back' : c.pinned ? 'Unpin' : 'Pin'}</button>${c.status !== 'studied' ? `<button class="del" data-del="${esc(c.id)}">Delete</button>` : ''}</div></div></div>`;
  }).join('') || `<div class="empty">${vcs.length ? 'Nothing here.' : 'Nothing saved yet. Add front pages or Instagram pages above; with an empty shelf the writers write as usual.'}</div>`;
  for (const c of shown) {
    const el = $('vcList').querySelector(`[data-open="${CSS.escape(c.id)}"]`); if (!el || !(c.images || []).length) continue;
    const set = u => { el.style.backgroundImage = `url(${u})`; el.textContent = '' };
    if (vcThumb[c.id]) set(vcThumb[c.id]); else rawBlobUrl(`studio/voice/inbox/${c.id}/${c.images[0]}`).then(u => { if (u) { vcThumb[c.id] = u; set(u) } });
    el.onclick = () => {
      $('lbStrip').innerHTML = c.images.map((_, i) => `<img data-i="${i}" alt="">`).join(''); $('lightbox').classList.remove('hide');
      c.images.forEach(async (n, i) => { const u = await rawBlobUrl(`studio/voice/inbox/${c.id}/${n}`); const im = $('lbStrip').querySelector(`[data-i="${i}"]`); if (u && im) im.src = u });
    };
  }
  $('vcList').querySelectorAll('[data-pin]').forEach(b => b.onclick = () => pinVoice(b, b.dataset.pin));
  $('vcList').querySelectorAll('[data-del]').forEach(b => b.onclick = () => deleteVoice(b, b.dataset.del));
}
async function pinVoice(btn, id) {     // Pin / Unpin; on a rotated-out page "Bring back" = pinned and back on the shelf. Re-reads at the head.
  const c = vcs.find(x => x.id === id); if (!c) return;
  btn.disabled = true;
  try {
    const { repo } = cfg();
    await commitFiles([], `rm-inbox: voice ${id} → ${c.archived ? 'back, pinned' : c.pinned ? 'unpinned' : 'pinned'}`, null, async head => {
      const j = JSON.parse(utf8b64((await api(`/repos/${repo}/contents/${c._p}?ref=${head}`)).content));
      if (j.archived) { j.archived = false; j.pinned = true; delete j.rotated } else j.pinned = !j.pinned;
      Object.keys(c).forEach(k => { if (k !== '_p') delete c[k] }); Object.assign(c, j);
      return [{ path: c._p, b64: b64utf8(JSON.stringify(j, null, 2) + '\n') }];
    });
    vcF = vcState(c).k; drawVoice();
  } catch (e) { btn.disabled = false; msg('vcListMsg', 'err', esc(e.message)) }
}
async function deleteVoice(btn, id) {
  if (!armTap(btn, 'Sure?')) return;
  btn.disabled = true;
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const files = tree.tree.filter(t => t.type === 'blob' && t.path.startsWith(`studio/voice/inbox/${id}/`)).map(t => ({ path: t.path, del: true }));
    if (files.length) await commitFiles(files, `rm-inbox: delete voice ${id}`);
    vcs = vcs.filter(c => c.id !== id); drawVoice();
  } catch (e) { btn.disabled = false; msg('vcListMsg', 'err', esc(e.message)) }
}

// ---------- palette library (editor 2026-11-29: "install a section of colour palette which has been downloaded by agent · a button
// that I can ss a palette and upload for it to be considered in the palette choices · mention the source of it where it was saved
// from"). Reads Finance_Repo studio/palettes/library.json (engine/palette_seeds.py: Coolors' top 20 trending saved daily, tag pages a
// post searched, the editor's uploads — every entry has `source` {name, page, url, via}). Upload writes straight to
// studio/palettes/uploads/<id>/ shot.jpg + palette.json {id, name, note, hex, file, added, by} in one commit; the engine joins it to
// the library on its next run (lib_load) and ranks it above trending palettes. Contract: Finance_Repo studio/schedule/README.md
// § Palette library. Swatches here are the studio's own palettes shown as data, not this page's UI palette.
var palLib = [], palUps = [], palRm = new Set(), palF = 'all', palN = 40, palShot = null, palHexes = [], palLoading = false;
const PAL_F = [['all', 'All'], ['yours', 'Yours'], ['coolors', 'Coolors'], ['colorhunt', 'Color Hunt'], ['used', 'Used']];
const ink = h => { const n = parseInt(h.slice(1), 16), r = n >> 16, g = n >> 8 & 255, b = n & 255; return (r * 299 + g * 587 + b * 114) / 1000 > 140 ? '#0d1222' : '#fff' };
const swatches = (hex, edit) => hex.map((h, i) => `<span style="background:${esc(h)};color:${ink(h)}"${edit ? ` data-i="${i}" title="Tap to remove"` : ''}>${esc(h.slice(1))}${edit ? ' ×' : ''}</span>`).join('');
async function rawText(path) {
  const { tok, repo, branch } = cfg();
  const r = await fetch(`${API}/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github.raw' }, cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub ${r.status} reading ${path}`);
  return r.text();
}
function shotHexes(bmp) {              // main colours of the screenshot, left → right: k-means on a 96-px copy
  const s = Math.min(1, 96 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s));
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data, P = [];
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) P.push([d[i], d[i + 1], d[i + 2], (i / 4) % c.width]);
  if (!P.length) return [];
  const dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2, K = 8;
  const C = [P[Math.floor(P.length / 2)].slice(0, 3)];
  while (C.length < K) { let best = null, bd = -1; for (let i = 0; i < P.length; i += 3) { const m = Math.min(...C.map(q => dist(P[i], q))); if (m > bd) { bd = m; best = P[i] } } if (bd < 200) break; C.push(best.slice(0, 3)) }
  let S;
  for (let it = 0; it < 10; it++) {
    S = C.map(() => [0, 0, 0, 0, 0, 0]);
    for (const p of P) { let j = 0, m = 1e9; C.forEach((q, k) => { const v = dist(p, q); if (v < m) { m = v; j = k } }); const t = S[j]; t[0] += p[0]; t[1] += p[1]; t[2] += p[2]; t[3] += p[3]; t[4]++; t[5] += p[3] * p[3] }
    S.forEach((t, k) => { if (t[4]) C[k] = [t[0] / t[4], t[1] / t[4], t[2] / t[4]] });
  }
  const out = [];
  let cl = S.map((t, k) => { const x = t[4] ? t[3] / t[4] : 0; return { c: C[k], n: t[4], x, sd: t[4] ? Math.sqrt(Math.max(0, t[5] / t[4] - x * x)) : 0 } })
    .filter(o => o.n / P.length >= 0.025);
  const stripe = o => o.sd < c.width * 0.2;      // a palette strip's colour sits in one column; the page around it spans the width
  if (cl.filter(stripe).length >= 3) cl = cl.filter(stripe);
  cl.sort((a, b) => b.n - a.n).forEach(o => { if (!out.some(q => dist(q.c, o.c) < 28 * 28)) out.push(o) });
  return out.slice(0, 8).sort((a, b) => a.x - b.x).map(o => '#' + o.c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase());
}
async function addPalShot(list) {
  const f = [...list].find(f => f.type.startsWith('image/')); if (!f) return;
  clearMsg('palMsg');
  try {
    const bmp = await createImageBitmap(f); palHexes = shotHexes(bmp); bmp.close && bmp.close();
    if (palShot) URL.revokeObjectURL(palShot.url);
    const blob = await compress(f); palShot = { blob, url: URL.createObjectURL(blob) };
    $('palShot').src = palShot.url; $('palPrev').classList.remove('hide'); drawPalSw();
    if (palHexes.length < 3) msg('palMsg', 'err', 'Couldn’t read 3 colours off this picture. Add them below, or try a tighter screenshot.');
  } catch { msg('palMsg', 'err', `Couldn’t read ${esc(f.name || 'the image')}.`) }
}
function drawPalSw() {
  $('palSw').innerHTML = swatches(palHexes, true) || '<span style="color:var(--sub)">no colours yet</span>';
  $('palSw').querySelectorAll('[data-i]').forEach(sp => sp.onclick = () => { palHexes.splice(+sp.dataset.i, 1); drawPalSw() });
  $('palSave').disabled = !palShot || palHexes.length < 3;
}
$('palDrop').onclick = e => { if (e.target.tagName !== 'INPUT') $('palFile').click() };
$('palFile').onchange = () => { addPalShot($('palFile').files); $('palFile').value = '' };
['dragenter', 'dragover'].forEach(ev => $('palDrop').addEventListener(ev, e => { e.preventDefault(); $('palDrop').classList.add('over') }));
['dragleave', 'drop'].forEach(ev => $('palDrop').addEventListener(ev, e => { e.preventDefault(); $('palDrop').classList.remove('over') }));
$('palDrop').addEventListener('drop', e => addPalShot(e.dataTransfer.files));
$('palHexAdd').onclick = () => {
  const v = $('palHex').value.trim().replace(/^#?/, '#').toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(v)) return msg('palMsg', 'err', 'A colour is 6 hex digits, like #1B998B.');
  clearMsg('palMsg'); if (palHexes.length < 10 && !palHexes.includes(v)) palHexes.push(v); $('palHex').value = ''; drawPalSw();
};
$('palHex').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('palHexAdd').click() } };
$('palSave').onclick = async () => {
  const btn = $('palSave'); if (!palShot || palHexes.length < 3) return;
  btn.disabled = true; clearMsg('palMsg');
  try {
    const name = $('palName').value.trim(), id = `${istStamp()}-${slugify(name || 'palette').slice(0, 40) || 'palette'}`;
    const added = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 19) + '+05:30';
    const meta = { id, name: name || 'My palette', note: $('palNote').value.trim(), hex: palHexes.slice(), file: 'shot.jpg', added, by: 'rm-inbox' };
    await commitFiles([{ path: `studio/palettes/uploads/${id}/shot.jpg`, b64: await readB64(palShot.blob) },
      { path: `studio/palettes/uploads/${id}/palette.json`, b64: b64utf8(JSON.stringify(meta, null, 2) + '\n') }], `rm-inbox: palette ${id}`, p => bar('palBar', p));
    URL.revokeObjectURL(palShot.url); palShot = null; palHexes = []; $('palPrev').classList.add('hide');
    $('palName').value = ''; $('palNote').value = '';
    palUps.unshift(meta); palF = 'yours'; drawPal();
    msg('palMsg', 'ok', 'Saved. It joins the palette library at the next palette run and ranks first for the colorist.');
  } catch (e) { msg('palMsg', 'err', esc(e.message)); btn.disabled = false }
  bar('palBar', null);
};
$('palReload').onclick = () => loadPal(true);
$('palMore').onclick = () => { palN += 40; drawPal() };
async function loadPal(force) {
  if (!Array.isArray(palLib)) return setTimeout(() => loadPal(force), 0);   // start-up: showSub runs before this part of the file
  if (palLoading || !cfg().tok || (palLib.length && !force)) return palLib.length && drawPal(); palLoading = true;
  try {
    const { repo, branch } = cfg();
    const [txt, tree, rm, aud] = await Promise.all([rawText('studio/palettes/library.json'), api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`), rawText(PAL_RM), rawText('studio/palettes/audit.json').catch(() => null)]);
    try { drawPalAudit(aud ? JSON.parse(aud) : null) } catch { drawPalAudit(null) }
    palLib = txt ? (JSON.parse(txt).palettes || []) : [];
    palRm = new Set((rm ? JSON.parse(rm).removed || [] : []).map(r => palKey(r.hex)));
    const paths = tree.tree.filter(t => t.type === 'blob' && /^studio\/palettes\/uploads\/[^/]+\/palette\.json$/.test(t.path)).map(t => t.path);
    palUps = (await Promise.all(paths.map(p => jsonAt(p)))).filter(Boolean);
    clearMsg('palListMsg'); drawPal();
  } catch (e) { msg('palListMsg', 'err', esc(e.message)) }
  palLoading = false;
}
// Delete on any palette (editor 2026-11-29: "option if i want to delete a pallate shortlisted by agent"): an unused upload of yours
// loses its folder; every other palette goes on studio/palettes/removed.json {removed: [{id, name, hex, at, by, note}]} and the engine
// drops it from the library, never saves it again and never offers it to a post (kept, flagged `removed`, if a post already used it).
// One-hue palettes a post used stay in the library flagged `one_hue` (engine/palette_seeds.py tidy) — hidden here like `removed`.
const PAL_RM = 'studio/palettes/removed.json';
const palKey = hex => (hex || []).map(h => String(h).replace('#', '').toUpperCase()).join('-');
function palKind(p) {     // by source (editor 2026-11-29: Coolors + Color Hunt, balanced; tags logic removed)
  if (p.editor || p.pending) return 'yours';
  return p.source && p.source.name === 'Color Hunt' ? 'colorhunt' : 'coolors';
}
// Sourcing audit (editor 2026-11-29: "audit … after 3 days sourcing of palettes is working fine and … no one source palettes are more
// or less"): Finance_Repo studio/palettes/audit.json {date, ok, every_days, mix, rows[]} written by engine/palette_seeds.py audit.
function drawPalAudit(a) {
  const el = $('palAudit'); if (!a || !a.date) { el.classList.add('hide'); return }
  const mix = Object.entries(a.mix || {}).map(([k, v]) => `${esc(k)} ${v}`).join(' · ');
  el.querySelector('summary').innerHTML = `${a.ok ? '✓' : '✗'} Sourcing check ${fmtDate(a.date)}${a.ok ? ' · all good' : ' · ' + a.rows.filter(r => r.startsWith('✗')).length + ' problem(s)'}${mix ? ' · ' + mix : ''}`;
  el.querySelector('div').textContent = (a.rows || []).join('\n') + `\nRuns every ${a.every_days || 3} days.`;
  el.classList.remove('hide');
}
function palSource(p) {
  if (p.pending) return 'Your screenshot · uploaded from RM Inbox · <b>waiting</b>: joins the library at the next palette run';
  const s = p.source || { name: 'Coolors', page: 'Trending', url: 'https://coolors.co/palettes/trending', via: '' };
  const where = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)} · ${esc(s.page)}</a>` : `<b>${esc(s.name)}</b> · ${esc(s.page)}`;
  const via = s.via === 'daily top 20' || s.via === 'daily run' ? 'saved by the daily run' : s.via === 'editor upload' ? 'uploaded by you' : s.via ? `saved by a ${esc(s.via)}` : '';
  return `Source: ${where}${via ? ' · ' + via : ''}`;
}
function drawPal() {
  const inLib = new Set(palLib.map(p => p.upload).filter(Boolean)), libUp = Object.fromEntries(palLib.filter(p => p.upload).map(p => [p.upload, p]));
  const pend = palUps.filter(u => !inLib.has(u.id)).map(u => ({ ...u, pending: true, first_seen: String(u.added || '').slice(0, 10), used_by: [] }));
  const all = [...pend, ...palLib.filter(p => !p.removed && !p.one_hue && !palRm.has(palKey(p.hex))).sort((a, b) => (b.editor ? 1 : 0) - (a.editor ? 1 : 0) || (b.last_seen || '').localeCompare(a.last_seen || '') || (a.best_rank || 999) - (b.best_rank || 999))];
  const hit = p => palF === 'all' || (palF === 'used' ? (p.used_by || []).length : palKind(p) === palF);
  $('palFilter').innerHTML = PAL_F.map(([k, n]) => `<button class="${palF === k ? 'on' : ''}" data-f="${k}">${n} · ${all.filter(p => k === 'all' || (k === 'used' ? (p.used_by || []).length : palKind(p) === k)).length}</button>`).join('');
  $('palFilter').querySelectorAll('button').forEach(b => b.onclick = () => { palF = b.dataset.f; palN = 40; drawPal() });
  $('palCount').textContent = `${all.length - pend.length} palettes in the library${pend.length ? ` · ${pend.length} waiting` : ''}`;
  const shown = all.filter(hit);
  $('palList').innerHTML = shown.slice(0, palN).map(p => {
    const uid = p.pending ? p.id : p.upload, used = (p.used_by || []);
    const meta = [p.pending ? '' : p.id, p.first_seen ? `saved ${fmtDate(p.first_seen)}` : '', p.days_trending ? `trending ${p.days_trending} day${p.days_trending > 1 ? 's' : ''}` : '', p.best_rank ? `best #${p.best_rank}` : '', p.likes ? `♥ ${esc(p.likes)}` : ''].filter(Boolean).join(' · ');
    return `<div class="pal"><div class="palsw">${swatches(p.hex || [])}</div>
      <div class="pn">${esc(p.name || 'untitled')}${palKind(p) === 'yours' ? '<span class="you">Yours</span>' : ''}</div>
      <div class="psrc">${palSource(p)}</div>${p.note ? `<div class="pnote">${esc(p.note)}</div>` : ''}
      <div class="psrc">${meta}${used.length ? ` · used by ${used.map(u => esc(u.slug)).join(', ')}` : ''}</div>
      <div class="pa">${uid ? `<button data-shot="${esc(uid)}" data-file="${esc((p.pending ? p.file : (p.source && p.source.file || '').split('/').pop()) || 'shot.jpg')}">Screenshot</button>` : ''}${uid && !used.length ? `<button class="del" data-del="${esc(uid)}">Delete</button>` : `<button class="del" data-rm="${esc(p.id)}">Delete</button>`}</div></div>`;
  }).join('') || `<div class="empty">${all.length ? 'Nothing here.' : 'No palettes yet. The daily run saves Coolors’ trending and Color Hunt’s popular palettes each day.'}</div>`;
  $('palMore').classList.toggle('hide', shown.length <= palN);
  $('palList').querySelectorAll('[data-shot]').forEach(b => b.onclick = async () => {
    $('lbStrip').innerHTML = '<img alt="">'; $('lightbox').classList.remove('hide');
    const u = await rawBlobUrl(`studio/palettes/uploads/${b.dataset.shot}/${b.dataset.file}`); const im = $('lbStrip').querySelector('img'); if (u && im) im.src = u;
  });
  $('palList').querySelectorAll('[data-del]').forEach(b => b.onclick = () => deletePal(b, b.dataset.del));
  $('palList').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => removePal(b, palLib.find(p => p.id === b.dataset.rm)));
}
async function removePal(btn, p) {
  if (!p || !armTap(btn, 'Sure?')) return;
  btn.disabled = true;
  try {
    const txt = await rawText(PAL_RM);       // read fresh right before the write so a delete from another tab isn't lost
    const data = txt ? JSON.parse(txt) : { about: 'palettes the editor deleted (RM Inbox → Artwork → Palettes → Delete, or `palette_seeds.py remove`): never saved again, never offered to a post (editor 2026-11-29)', removed: [] };
    if (!(data.removed || []).some(r => palKey(r.hex) === palKey(p.hex))) {
      (data.removed = data.removed || []).push({ id: p.id, name: p.name || '', hex: p.hex, at: new Date().toISOString(), by: 'rm-inbox', note: '' });
      await commitFiles([{ path: PAL_RM, b64: b64utf8(JSON.stringify(data, null, 1) + '\n') }], `rm-inbox: delete palette ${p.id}`);
    }
    palRm.add(palKey(p.hex)); drawPal();
  } catch (e) { btn.disabled = false; msg('palListMsg', 'err', esc(e.message)) }
}
async function deletePal(btn, id) {       // removes the upload folder; the engine drops its library entry on its next run (never once used)
  if (!armTap(btn, 'Sure?')) return;
  btn.disabled = true;
  try {
    const { repo, branch } = cfg();
    const tree = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const files = tree.tree.filter(t => t.type === 'blob' && t.path.startsWith(`studio/palettes/uploads/${id}/`)).map(t => ({ path: t.path, del: true }));
    if (files.length) await commitFiles(files, `rm-inbox: delete palette ${id}`);
    palUps = palUps.filter(u => u.id !== id); palLib = palLib.filter(p => p.upload !== id); drawPal();
  } catch (e) { btn.disabled = false; msg('palListMsg', 'err', esc(e.message)) }
}

// ---------- Chat (editor 2026-12-01; runs on Codex Sol since 2026-12-04) ----------
// "I want chat box with claude inside the app … send the chat to the 2 accounts basis smart selection … ask it to edit a post in
// Studio, change the app, save a pop-culture reference … if it is difficult use a better model."
// The page is static, so a message is a file: studio/chat/<thread>/m-<id>.json (+ pictures next to it). Finance_Repo's chat Action
// answers it (engine/chat.py: the account chosen by engine/accounts.py rank(), the model by difficulty) and writes the reply into
// the same file and thread.json, which this reads. The page only ever creates message files. Contract: Finance_Repo studio/chat/README.md.
const CHAT = 'studio/chat';
const CHAT_MODE_HINT = { auto: 'Sol thinks as hard as the ask needs', fast: 'Fast: medium effort at most', deep: 'Deep: starts at high effort' };
const chat = { thread: '', server: [], local: [], timer: 0, tick: 0, shots: [], past: false, sending: false, unseen: 0 };
const chatMode = () => { const v = store.get('rm.chatMode'); return ['auto', 'fast', 'deep'].includes(v) ? v : 'auto' };
const newThread = () => 't-' + istStamp();
const msgId = () => `m-${istStamp()}-${Math.floor(Math.random() * 4096).toString(16).padStart(3, '0')}`;
const threadLabel = id => { const m = /^t-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)/.exec(id); return m ? `${+m[3]} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m[2] - 1]}, ${m[4]}:${m[5]}` : id };

async function chatRead() {           // thread.json at the branch's newest commit (a branch-name read can lag by a minute)
  const { repo, branch } = cfg();
  try {
    const ref = await api(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}?t=${Date.now()}`);
    const j = await api(`/repos/${repo}/contents/${CHAT}/${chat.thread}/thread.json?ref=${ref.object.sha}`);
    return JSON.parse(utf8b64(j.content)).messages || [];
  } catch (e) { if (e.status === 404) return []; throw e }
}
const chatMsgs = () => {
  const have = new Set(chat.server.map(m => m.id)), mine = Object.fromEntries(chat.local.map(l => [l.id, l]));
  return [...chat.server.map(m => mine[m.id] && mine[m.id].previews ? { ...m, previews: mine[m.id].previews } : m), ...chat.local.filter(l => !have.has(l.id))].sort((a, b) => a.id < b.id ? -1 : 1);
};
const chatBusy = () => chatMsgs().some(m => (m.status === 'pending' || m.status === 'running' || m.status === 'sending') && Date.now() - Date.parse(m.added || 0) < 45 * 60000);   // older than 45 min = never answered: stop polling

async function chatRefresh() {
  clearTimeout(chat.timer);
  try { chat.server = await chatRead() } catch (e) { if (e.status === 401) return }
  const was = chat.busyWas, closed = $('chatSheet').classList.contains('hide'); chat.busyWas = chatBusy();
  if (was && !chat.busyWas && closed) chat.unseen++;            // a reply arrived while the chat was closed → badge on the button
  chatDraw();
  if (chat.busyWas) chat.timer = setTimeout(chatRefresh, closed ? 20000 : 6000);
}
function chatFabState() { const f = $('chatFab'), b = $('chatBadge'); f.classList.toggle('has', chat.unseen > 0 || chatBusy()); b.textContent = chat.unseen > 0 ? String(chat.unseen) : '…' }

const CHAT_START = [
  ['Edit a post in Studio', 'e.g. “On the latest pre-market post, change slide 3’s headline to …”', 'On the latest post, change '],
  ['Save a pop-culture reference', 'a show, a trend, a viral moment — add pictures with the camera button', 'Save this pop-culture reference: '],
  ['Change something in the app', 'a button, a tab, how something looks or works', 'In the app, '],
];
function chatActHtml(a) {
  const go = (label, tab, sub) => `<button type="button" data-go="${tab}${sub ? ':' + sub : ''}">${label}</button>`;
  if (a.kind === 'revise') return `<div class="act"><span>Fix queued for <b>${esc(a.slug)}</b> — it rebuilds in the studio</span>${go('Studio', 'studio')}</div>`;
  if (a.kind === 'pop') return `<div class="act"><span>Saved to Pop culture: <b>${esc(a.name || a.id)}</b></span>${go('Open', 'saved', 'pop')}</div>`;
  if (a.kind === 'app') return a.ok === false ? `<div class="act bad"><span>App change not live: ${esc(a.note || 'it failed its check')}</span></div>` : `<div class="act"><span>App updated — ${esc(a.note || 'close and reopen the app to see it')}</span></div>`;
  if (a.kind === 'app-queued') return `<div class="act"><span>App change queued — it needs the chat’s app access (one-time setup) or a studio chat session</span></div>`;
  if (['carousel', 'poster', 'reel'].includes(a.kind)) return `<div class="act"><span>Build queued: <b>${esc(a.slug)}</b></span>${go('Studio', 'studio')}</div>`;
  if (a.kind === 'studio') return `<div class="act"><span>Studio file updated</span></div>`;
  return '';
}
function chatMeta(m) {
  const bits = [];
  if (m.account) bits.push(ACCT[m.account] || m.account);
  if (m.model_word) bits.push(m.model_word);
  let t = bits.join(' · ');
  const why = [];
  if (m.route_why) why.push(m.route_why);
  if (m.why) why.push('account: ' + m.why);
  if ((m.escalated || []).length) why.push('moved up: ' + m.escalated.map(e => e.why).join('; '));
  return t ? `${esc(t)}${why.length ? `<br>${esc(why.join(' · '))}` : ''}` : '';
}
function chatDraw() {
  const list = $('chatList'), ms = chatMsgs();
  const near = list.scrollHeight - list.scrollTop - list.clientHeight < 140;
  if (!ms.length) {
    list.innerHTML = `<div class="cempty"><b style="color:var(--ink)">Ask anything about the studio.</b><br>It can edit a post in Studio, save a pop-culture idea, or change this app — and it runs on Codex Sol.<div class="cq">${CHAT_START.map((q, i) => `<button type="button" data-q="${i}">${esc(q[0])}<small>${esc(q[1])}</small></button>`).join('')}</div></div>`;
    chatFabState(); return;
  }
  list.innerHTML = ms.map(m => {
    const me = `<div class="b me">${m.images && m.images.length ? `<div class="imgs">${m.images.map((n, i) => `<img data-p="${CHAT}/${esc(m.thread || chat.thread)}/${esc(n)}" ${m.previews && m.previews[i] ? `src="${m.previews[i]}"` : ''} alt="">`).join('')}</div>` : ''}${esc(m.text)}</div>`;
    let ai;
    if (m.status === 'pending' || m.status === 'running' || m.status === 'sending') {
      const secs = m.started ? Math.max(0, Math.round((Date.now() - Date.parse(m.started)) / 1000)) : 0;
      ai = `<div class="b ai"><div class="wait"><i></i><i></i><i></i><span data-since="${esc(m.started || '')}">${m.status === 'sending' ? 'Sending…' : m.status === 'running' ? `Sol is working… ${secs}s` : 'Queued — GitHub starts it in about a minute'}</span></div></div>`;
    } else {
      const paras = String(m.reply || '').split(/\n{2,}/).map(p => `<p>${mdInline(p).replace(/\n/g, '<br>')}</p>`).join('');
      const retry = m.status === 'failed' || m.status === 'limited' ? `<div class="acts"><button class="retry" type="button" data-retry="${esc(m.id)}">Retry${m.retry_at ? ` (accounts free again ${esc(ist(m.retry_at))})` : ''}</button></div>` : '';
      ai = `<div class="b ai">${paras}${(m.actions || []).length ? `<div class="acts">${m.actions.map(chatActHtml).join('')}</div>` : ''}${retry}</div>${chatMeta(m) ? `<div class="meta">${chatMeta(m)}</div>` : ''}`;
    }
    return me + ai;
  }).join('');
  list.querySelectorAll('img[data-p]:not([src])').forEach(async im => { const u = await rawBlobUrl(im.dataset.p, 'image/jpeg'); if (u) im.src = u });
  if (near || chat.stick) { list.scrollTop = list.scrollHeight; chat.stick = false }
  chatFabState();
}
function chatThumbs() {
  $('chatThumbs').innerHTML = chat.shots.map((s, i) => `<div class="t" style="background-image:url(${s.url})"><button type="button" data-rm="${i}" aria-label="Remove">×</button></div>`).join('');
  chatValidate();
}
function chatValidate() { $('chatSend').disabled = chat.sending || !($('chatText').value.trim() || chat.shots.length) }
function chatGrow() { const t = $('chatText'); t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px' }

async function chatSend(text, names = [], retryOf = '') {
  text = text.trim(); if (!text && !names.length && !chat.shots.length) return;
  if (!text) text = 'Please look at the attached picture' + (chat.shots.length > 1 ? 's' : '') + '.';
  const id = msgId(), files = [], shots = chat.shots.splice(0), imgs = [...names];
  for (let i = 0; i < shots.length; i++) { const n = `${id}.${i + 1}.jpg`; imgs.push(n); files.push({ path: `${CHAT}/${chat.thread}/${n}`, b64: await blobB64(shots[i].blob) }) }
  const m = { id, thread: chat.thread, text, images: imgs, mode: chatMode(), added: new Date().toISOString(), status: 'pending', by: 'rm-inbox', action: retryOf ? 'retry-chat' : 'chat-send', ...(retryOf ? { retry_of: retryOf } : {}) };
  files.push({ path: `${CHAT}/${chat.thread}/${id}.json`, b64: b64utf8(JSON.stringify(m, null, 2) + '\n') });
  chat.local.push({ ...m, status: 'sending', previews: shots.map(s => s.url) });
  chat.stick = true; chat.sending = true; chatThumbs(); chatDraw();
  try {
    await commitFiles(files, `chat: ${id}`);
    chat.local = chat.local.map(l => l.id === id ? { ...l, status: 'pending' } : l);
    chat.sending = false; chatDraw(); chat.timer = setTimeout(chatRefresh, 9000);
  } catch (e) {
    chat.sending = false; chat.local = chat.local.filter(l => l.id !== id);
    chat.shots.push(...shots); chatThumbs(); chatDraw();
    $('chatText').value = text; chatValidate();
    alert(e.status === 403 || e.status === 404 ? 'Your GitHub token needs “Contents: Read and write” on Finance_Repo to send chat messages.' : (e.message || 'Could not send.'));
  }
}
async function chatOpen() {
  if (!chat.thread) chat.thread = store.get('rm.chat') || newThread();
  store.set('rm.chat', chat.thread);
  $('chatSheet').classList.remove('hide'); document.body.classList.add('chatopen'); document.body.style.overflow = 'hidden';
  chat.unseen = 0; chatFabState(); chatMode_draw(); chatDraw(); chatViewport();
  chat.stick = true; await chatRefresh();
}
function chatClose() { $('chatSheet').classList.add('hide'); document.body.classList.remove('chatopen'); document.body.style.overflow = ''; $('chatPast').classList.add('hide'); chatFabState(); if (chatBusy()) { clearTimeout(chat.timer); chat.timer = setTimeout(chatRefresh, 15000) } }
function chatMode_draw() { $('chatMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === chatMode())); $('chatMode').title = CHAT_MODE_HINT[chatMode()] }
function chatViewport() { const v = window.visualViewport, s = $('chatSheet'); if (!v) return; s.style.height = v.height + 'px'; s.style.top = v.offsetTop + 'px'; s.style.bottom = 'auto'; const l = $('chatList'); l.scrollTop = l.scrollHeight }
async function chatPastOpen() {
  const box = $('chatPast'); if (!box.classList.contains('hide')) return box.classList.add('hide');
  box.classList.remove('hide'); box.innerHTML = '<div class="cempty">Loading…</div>';
  try {
    const rows = (await dirList(CHAT)).filter(f => f.type === 'dir' && /^t-/.test(f.name)).map(f => f.name).sort().reverse().slice(0, 25);
    box.innerHTML = rows.length ? rows.map(t => `<button type="button" data-t="${esc(t)}">${esc(threadLabel(t))}${t === chat.thread ? ' · this chat' : ''}</button>`).join('') : '<div class="cempty">No earlier chats yet.</div>';
  } catch (e) { box.innerHTML = `<div class="cempty">${esc(e.message || 'Could not load.')}</div>` }
}
function chatInit() {
  const on = !!cfg().tok; $('chatFab').classList.toggle('hide', !on);
  if (on && !chat.inited) {
    chat.inited = true; chat.thread = store.get('rm.chat') || newThread();
    chatRead().then(s => { chat.server = s; chat.busyWas = chatBusy(); if (chat.busyWas) { chatFabState(); chat.timer = setTimeout(chatRefresh, 15000) } }).catch(() => {});
  }
}
$('chatFab').onclick = chatOpen;
$('chatX').onclick = chatClose;
$('chatNew').onclick = () => { chat.thread = newThread(); chat.server = []; chat.local = []; chat.shots = []; clearTimeout(chat.timer); store.set('rm.chat', chat.thread); $('chatPast').classList.add('hide'); chatThumbs(); chatDraw(); $('chatText').focus() };
$('chatPastBtn').onclick = chatPastOpen;
$('chatPast').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; chat.thread = b.dataset.t; chat.server = []; chat.local = []; store.set('rm.chat', chat.thread); $('chatPast').classList.add('hide'); chat.stick = true; chatDraw(); chatRefresh() };
$('chatMode').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; store.set('rm.chatMode', b.dataset.m); chatMode_draw() };
$('chatText').addEventListener('input', () => { chatValidate(); chatGrow() });
$('chatText').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('chatSend').click() } });
$('chatSend').onclick = () => { const t = $('chatText').value; if ($('chatSend').disabled) return; $('chatText').value = ''; chatGrow(); chatSend(t) };
$('chatFile').onchange = async e => {
  for (const f of [...e.target.files].filter(f => f.type.startsWith('image/')).slice(0, 6 - chat.shots.length)) { try { const blob = await compress(f); chat.shots.push({ blob, url: URL.createObjectURL(blob) }) } catch {} }
  e.target.value = ''; chatThumbs();
};
$('chatThumbs').onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { chat.shots.splice(+b.dataset.rm, 1); chatThumbs() } };
$('chatList').onclick = e => {
  const q = e.target.closest('[data-q]'); if (q) { const t = $('chatText'); t.value = CHAT_START[+q.dataset.q][2]; chatValidate(); chatGrow(); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return }
  const g = e.target.closest('[data-go]'); if (g) { const [tab, sub] = g.dataset.go.split(':'); chatClose(); if (sub) store.set('rm.sub.' + tab, sub); showTab(tab); window.scrollTo({ top: 0 }); return }
  const r = e.target.closest('[data-retry]'); if (r) { const m = chatMsgs().find(x => x.id === r.dataset.retry); if (m) chatSend(m.text, m.images || [], m.id) }
};
setInterval(() => { document.querySelectorAll('#chatList [data-since]').forEach(el => { const s = el.dataset.since; if (s) el.textContent = `Sol is working… ${Math.max(0, Math.round((Date.now() - Date.parse(s)) / 1000))}s` }) }, 1000);
if (window.visualViewport) { visualViewport.addEventListener('resize', chatViewport); visualViewport.addEventListener('scroll', chatViewport) }
const _bootBeforeChat = boot; boot = function () { _bootBeforeChat(); chatInit() };
chatInit();

// Quality checks (editor 2026-12-01: "where to find taste list? … I didn't know what all 3 pts mean and their implementation is on or not"):
// studio/gates.json — every check with a plain line, its tier, and a button that moves it between floor and taste (one commit)
let gates = null;
async function loadGates() {
  try { gates = JSON.parse(await fileText('studio/gates.json')) } catch (e) { $('gtBody').innerHTML = `<div class="card"><div class="empty">Couldn't read the checks: ${esc(e.message)}</div></div>`; return }
  props = await loadProposals();
  drawGates();
}
// Rule proposals (editor 2026-12-08: "when the audit fails … it learns why it failed and it improves on those automatically and
// modifies its rules"): Finance_Repo engine/audit_learn.py writes studio/rule-proposals/<id>.json; nothing changes until the
// editor taps Accept. Accept on a "taste" proposal moves the check in studio/gates.json in the same commit; an accepted engine
// request is filed into studio/requests.md by the engine's next review.
let props = [];
async function loadProposals() {
  const { repo, branch } = cfg();
  try {
    const list = await api(`/repos/${repo}/contents/studio/rule-proposals?ref=${encodeURIComponent(branch)}`);
    const files = (Array.isArray(list) ? list : []).filter(f => f.name.endsWith('.json'));
    return (await Promise.all(files.map(f => fileText(f.path).then(JSON.parse).catch(() => null)))).filter(Boolean);
  } catch (e) { return [] }
}
function propsHtml() {
  const pend = props.filter(p => p.status === 'pending'), done = props.filter(p => p.status !== 'pending');
  const KIND = { taste: 'Make it a taste note', engine: 'Engine fix needed' };
  return `<div class="card"><h2 style="margin:0">Rule proposals from failed audits</h2><p class="hint" style="margin:4px 0 6px">The audit learns from its failures and suggests rule changes. Nothing changes until you accept.${done.length ? ` · ${done.length} answered` : ''}</p>${pend.length ? pend.map(p => `<div class="gt"><div class="b"><div class="n">${esc(p.gate)}<span class="gtag ${p.kind === 'taste' ? 'taste' : 'floor'}">${esc(KIND[p.kind] || p.kind)}</span></div><div class="e">${esc(p.why)}</div></div>
      <div style="display:flex;flex-direction:column;gap:6px"><button class="btn primary small" type="button" data-prop="${esc(p.id)}|accepted">Accept</button><button class="btn ghost small" type="button" data-prop="${esc(p.id)}|rejected">Reject</button></div></div>`).join('') : '<div class="empty">No proposals right now.</div>'}</div>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-prop]'); if (!b) return;
  const [id, status] = b.dataset.prop.split('|'), p = props.find(x => x.id === id); if (!p) return;
  b.disabled = true; b.textContent = 'Saving…';
  try {
    const { repo } = cfg();
    await commitFiles([], `rm-inbox: rule proposal ${id} → ${status}`, null, async head => {
      const read = async path => JSON.parse(utf8b64((await api(`/repos/${repo}/contents/${path}?ref=${head}`)).content));
      const path = `studio/rule-proposals/${id}.json`, j = await read(path);
      Object.assign(j, { status, answered: new Date().toISOString(), by: 'rm-inbox' });
      const out = [{ path, b64: b64utf8(JSON.stringify(j, null, 1) + '\n') }];
      if (status === 'accepted' && j.kind === 'taste') {
        const g = await read('studio/gates.json');
        for (const kind of ['carousel', 'poster']) if ((g['explain_' + kind] || {})[j.gate] != null || kind === 'carousel' && !(g.explain_poster || {})[j.gate]) {
          const L = new Set(g[kind + '_taste'] || []); L.add(j.gate); g[kind + '_taste'] = [...L] }
        gates = g; j.applied = 'studio/gates.json';
        out[0].b64 = b64utf8(JSON.stringify(j, null, 1) + '\n');
        out.push({ path: 'studio/gates.json', b64: b64utf8(JSON.stringify(g, null, 1) + '\n') });
      }
      Object.assign(p, j);
      return out;
    });
    drawGates(); msg('gtMsg', 'ok', status === 'rejected' ? `Rejected — “${esc(p.gate)}” stays as it is and won't be proposed again.` : p.kind === 'taste' ? `Accepted — “${esc(p.gate)}” is now a taste note, from the next post.` : `Accepted — filed as an engine request for the next maintenance session.`);
  } catch (err) { b.disabled = false; b.textContent = status === 'accepted' ? 'Accept' : 'Reject'; msg('gtMsg', 'err', esc(err.message)) }
});
function drawGates() {
  const part = (kind, title, sub) => {
    const ex = gates['explain_' + kind] || {}, taste = new Set(gates[kind + '_taste'] || []);
    const names = Object.keys(ex).sort((a, b) => (taste.has(a) - taste.has(b)) || a.localeCompare(b));
    const nF = names.filter(n => !taste.has(n)).length;
    return `<div class="card"><h2 style="margin:0">${title}</h2><p class="hint" style="margin:4px 0 6px">${sub} · ${nF} floor · ${names.length - nF} taste</p>${names.map(n => {
      const t = taste.has(n);
      return `<div class="gt"><div class="b"><div class="n">${esc(n)}<span class="gtag ${t ? 'taste' : 'floor'}">${t ? 'TASTE' : 'FLOOR'}</span></div><div class="e">${esc(ex[n])}</div></div>
        <button class="btn ghost small" type="button" data-gmove="${kind}|${esc(n)}">${t ? 'Make floor' : 'Make taste'}</button></div>` }).join('')}</div>`;
  };
  $('gtBody').innerHTML = propsHtml() + part('carousel', 'Carousel checks', 'every slide of every carousel') + part('poster', 'Cover & poster checks', 'the cover poster and single posters');
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-gmove]'); if (!b || !gates) return;
  const [kind, name] = b.dataset.gmove.split('|'), key = kind + '_taste', toTaste = !(gates[key] || []).includes(name);
  b.disabled = true; b.textContent = 'Saving…';
  try {
    const { repo } = cfg();
    await commitFiles([], `rm-inbox: quality check "${name}" → ${toTaste ? 'taste' : 'floor'}`, null, async head => {
      const g = JSON.parse(utf8b64((await api(`/repos/${repo}/contents/studio/gates.json?ref=${head}`)).content));
      const L = new Set(g[key] || []); toTaste ? L.add(name) : L.delete(name); g[key] = [...L];
      gates = g;
      return [{ path: 'studio/gates.json', b64: b64utf8(JSON.stringify(g, null, 1) + '\n') }];
    });
    drawGates(); msg('gtMsg', 'ok', `“${esc(name)}” is now ${toTaste ? 'taste (a note, never blocks)' : 'floor (blocks the post)'} — from the next post.`);
  } catch (err) { b.disabled = false; b.textContent = toTaste ? 'Make taste' : 'Make floor'; msg('gtMsg', 'err', esc(err.message)) }
});

// DD-MM-YYYY on every screen (editor 2026-12-09: the live bar, the bell and "some places" still showed YYYY-MM-DD — slugs, studio notes,
// errors, verdicts). Free text from the studio and post slugs carry ISO dates, so one sweep rewrites any visible text node; inputs,
// textareas, code and anything marked data-raw keep their value, and ids in attributes are untouched.
(() => {
  const ISO = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE', 'PRE', 'OPTION']);
  const fix = root => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => ISO.test(n.nodeValue) && !(ISO.lastIndex = 0) && n.parentElement && !SKIP.has(n.parentElement.tagName) && !n.parentElement.closest('[data-raw]') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
    const hits = []; while (w.nextNode()) hits.push(w.currentNode);
    for (const n of hits) n.nodeValue = n.nodeValue.replace(ISO, '$3-$2-$1').replace(/(\d{4})T(\d{2}:\d{2})/, '$1 $2');
  };
  let queued = false;
  const run = () => { queued = false; mo.disconnect(); try { fix(document.body) } finally { mo.observe(document.body, { childList: true, subtree: true, characterData: true }) } };
  const mo = new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run) } });
  run();
})();
