const cfg = window.APP_CONFIG || {};
const sb = supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const PAGE = 50, RETENTION_DAYS = 7;
const STATUSES = ['Saved', 'Applied', 'Interviewing', 'Rejected'];
const COLS = 'job_id,title,company,location,posted,link,grp,fetched_at,status,note';
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
let jobs = [], page = 0, sort = { k: 'fetched_at', dir: -1 };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '#';
const hue = s => {let h=2166136261;for(const c of String(s||'').toLowerCase()){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return (h>>>0)%360};
const TREND = { hot: ['🔥', 'Hot'], warm: ['☀️', 'Warm'], cold: ['❄️', 'Cold'] };
const trendOf = d => { const h = (Date.now() - new Date(d)) / 36e5; return h < 24 ? 'hot' : h < 72 ? 'warm' : 'cold'; };
// India group -> "City, State" (drop country). International -> country only (last part).
const clean = s => s.replace(/\b(greater|division|area|district|metropolitan|region)\b/gi, '').replace(/\s{2,}/g, ' ').trim() || s;
function places(j) {
  const p = String(j.location || '').split(',').map(s => s.trim()).filter(Boolean).map(clean);
  if (!p.length) return [];
  const india = j.grp ? j.grp === 'india' : /india/i.test(j.location);
  if (india) { const q = p.length > 1 && /^india$/i.test(p[p.length - 1]) ? p.slice(0, -1) : p; return q.slice(0, 2); }
  return [p[p.length - 1]];
}
const pills = j => places(j).map(v => `<span class="loc" style="--h:${hue(v)}">${esc(v)}</span>`).join('');
// LinkedIn's "Posted" text ("4 hours ago") was true at fetch time. Convert it to an absolute time
// (fetched_at - age) so the label can keep counting up in the browser without touching the database.
const UNIT = { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6 };
function ageMs(txt) {
  const m = /(\d+)\s*(second|minute|hour|day|week|month|year)s?/i.exec(txt || '');
  return m ? +m[1] * UNIT[m[2].toLowerCase()] : /just now|moments?/i.test(txt || '') ? 0 : null;
}
const postedTs = j => { const a = ageMs(j.posted); return new Date(j.fetched_at).getTime() - (a ?? 0); };
function since(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const t = [[60, 'minute'], [3600, 'hour'], [86400, 'day'], [604800, 'week'], [2592000, 'month']];
  let u = ['second', 1]; for (const [n, name] of t) if (s >= n) u = [name, n];
  const v = Math.floor(s / u[1]); return `${v} ${u[0]}${v > 1 ? 's' : ''} ago`;
}
const prep = j => { j.posted_ts = postedTs(j); return j; };
const ago = d => { const h = (Date.now() - new Date(d)) / 36e5; return h < 1 ? Math.max(1, Math.round(h * 60)) + 'm ago' : h < 48 ? Math.round(h) + 'h ago' : Math.round(h / 24) + 'd ago'; };

async function load() {
  const all = []; // page through PostgREST's 1000-row cap
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('jobs').select(COLS).order('fetched_at', { ascending: false }).range(from, from + 999);
    if (error) { alert(error.message); break; }
    all.push(...data);
    if (data.length < 1000) break;
  }
  jobs = all.map(prep);
  fillSelect('fGroup', 'grp', 'All groups'); fillCompanies();
  render();
}

function fillSelect(id, key, label) {
  const el = $(id), cur = el.value;
  const vals = [...new Set(jobs.map(j => j[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  el.innerHTML = `<option value="">${label}</option>` + vals.map(v => `<option>${esc(v)}</option>`).join('');
  el.value = vals.includes(cur) ? cur : '';
}

function fillCompanies() {
  $('companies').innerHTML = [...new Set(jobs.map(j => j.company).filter(Boolean))].sort((x, y) => x.localeCompare(y)).map(v => `<option value="${esc(v)}">`).join('');
}

function filtered() {
  const q = $('q').value.trim().toLowerCase(), g = $('fGroup').value, c = $('fCompany').value.trim().toLowerCase(),
    t = $('fTrend').value, a = $('fApplied').value;
  const list = jobs.filter(j =>
    (!q || `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q)) &&
    (!g || j.grp === g) && (!c || (j.company || '').toLowerCase().includes(c)) &&
    (!t || trendOf(j.fetched_at) === t) &&
    (a === '' || (a === 'none' ? !j.status : a === 'any' ? !!j.status : j.status === a)));
  const { k, dir } = sort;
  return list.sort((x, y) => {
    const A = x[k] ?? '', B = y[k] ?? '';
    return (typeof A === 'boolean' || typeof A === 'number' ? A - B : String(A).localeCompare(String(B))) * dir;
  });
}

function render() {
  const list = filtered(), pages = Math.max(1, Math.ceil(list.length / PAGE));
  page = Math.min(page, pages - 1);
  const slice = list.slice(page * PAGE, page * PAGE + PAGE);
  $('rows').innerHTML = slice.map(j => {
    const [em, lb] = TREND[trendOf(j.fetched_at)], k = trendOf(j.fetched_at);
    return `<tr class="${j.status === 'Rejected' ? 'done' : ''}">
      <td class="stcell"><select class="st ${j.status ? 'st-' + j.status.toLowerCase() : ''}" data-st="${esc(j.job_id)}" aria-label="Status">
        <option value="">＋ Track</option>${STATUSES.map(s => `<option ${j.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <button class="note ${j.note ? 'has' : ''}" data-note="${esc(j.job_id)}" title="${esc(j.note || 'Add a note')}" aria-label="Note">${j.note ? '🗒️' : '📝'}</button></td>
      <td class="title" title="${esc(j.title)}" >${esc(j.title)}</td>
      <td><span class="co" title="${esc(j.company)}"><i style="--h:${hue(j.company)}">${esc((j.company || '?')[0].toUpperCase())}</i><span class="cn">${esc(j.company)}</span></span></td>
      <td class="loc-cell">${pills(j)}</td>
      <td><span class="trend ${k}" title="Fetched ${esc(ago(j.fetched_at))} · ${esc(new Date(j.fetched_at).toLocaleString())}">${em} ${lb}</span></td>
      <td class="muted posted" data-ts="${j.posted_ts}" title="Posted ~${esc(new Date(j.posted_ts).toLocaleString())}">${since(j.posted_ts)}</td>
      <td class="c"><a class="open" href="${esc(safeUrl(j.link))}" target="_blank" rel="noopener noreferrer">View ↗</a></td></tr>`;
  }).join('');
  $('empty').classList.toggle('hidden', list.length > 0);
  $('count').textContent = `${list.length} of ${jobs.length} jobs`;
  $('page').textContent = `${page + 1} / ${pages}`;
  $('prev').disabled = page === 0; $('next').disabled = page >= pages - 1;
  const n = k => jobs.filter(j => trendOf(j.fetched_at) === k).length;
  $('stats').innerHTML = [['Total', jobs.length], ['🔥 Hot', n('hot')], ['☀️ Warm', n('warm')], ['❄️ Cold', n('cold')], ['Tracked', jobs.filter(j => j.status).length]]
    .map(([l, c]) => `<span class="stat">${l} <b>${c}</b></span>`).join('');
}

async function setStatus(j, val) {
  const prev = j.status; j.status = val || null; render();
  let { error } = await sb.from('jobs').update({ status: j.status }).eq('job_id', j.job_id);
  // Clearing the status of a job older than the retention window: it would be purged anyway, so delete it now.
  if (!error && !j.status && Date.now() - new Date(j.fetched_at) > RETENTION_DAYS * 864e5) {
    ({ error } = await sb.from('jobs').delete().eq('job_id', j.job_id));
    if (!error) { jobs = jobs.filter(x => x !== j); render(); return; }
  }
  if (error) { j.status = prev; render(); alert('Could not save: ' + error.message); }
}
$('rows').addEventListener('change', e => {
  const id = e.target.dataset.st; if (!id) return;
  const j = jobs.find(x => x.job_id === id), val = e.target.value;
  if (!val && j.status && Date.now() - new Date(j.fetched_at) > RETENTION_DAYS * 864e5
      && !confirm('This job is older than ' + RETENTION_DAYS + ' days. Clearing its status will remove it from the database. Continue?')) { render(); return; }
  setStatus(j, val);
});
$('rows').addEventListener('click', async e => {
  const b = e.target.closest('button.note'); if (!b) return;
  const j = jobs.find(x => x.job_id === b.dataset.note);
  const v = prompt('Note for "' + j.title + '"', j.note || ''); if (v === null) return;
  const prev = j.note; j.note = v.trim() || null; render();
  const { error } = await sb.from('jobs').update({ note: j.note }).eq('job_id', j.job_id);
  if (error) { j.note = prev; render(); alert('Could not save: ' + error.message); }
});
document.querySelectorAll('th[data-s]').forEach(th => th.onclick = () => {
  const k = th.dataset.s; sort = { k, dir: sort.k === k ? -sort.dir : (k === 'fetched_at' || k === 'posted_ts' ? -1 : 1) };
  document.querySelectorAll('th[data-s]').forEach(t => t.textContent = t.textContent.replace(/ [▾▴]$/, ''));
  th.textContent += sort.dir < 0 ? ' ▾' : ' ▴'; render();
});
['q', 'fGroup', 'fCompany', 'fTrend', 'fApplied'].forEach(id => $(id).addEventListener('input', () => { page = 0; render(); }));
$('fApplied').value = store.get('statusFilter') ?? 'none';
if ($('fApplied').value !== (store.get('statusFilter') ?? 'none')) $('fApplied').value = 'none';
$('fApplied').addEventListener('change', () => store.set('statusFilter', $('fApplied').value));
$('reset').onclick = () => { ['q', 'fGroup', 'fCompany', 'fTrend'].forEach(id => $(id).value = ''); $('fApplied').value = 'none'; store.set('statusFilter', 'none'); page = 0; render(); };
$('prev').onclick = () => { page--; render(); }; $('next').onclick = () => { page++; render(); };

async function show(session) {
  $('login').classList.toggle('hidden', !!session); $('app').classList.toggle('hidden', !session);
  if (session) {
    await load();
    sb.channel('jobs').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'jobs' }, p => {
      if (!jobs.some(j => j.job_id === p.new.job_id)) { jobs.unshift(prep(p.new)); fillCompanies(); render(); }
    }).subscribe();
  }
}
$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('loginErr').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) $('loginErr').textContent = error.message; else show((await sb.auth.getSession()).data.session);
};
$('logout').onclick = async () => { await sb.auth.signOut(); location.reload(); };
sb.auth.getSession().then(({ data }) => show(data.session));

let sig = '';
setInterval(() => {
  document.querySelectorAll('td.posted').forEach(td => { td.textContent = since(+td.dataset.ts); });
  const s = jobs.map(j => trendOf(j.fetched_at)[0]).join('');
  if (sig && s !== sig) render(); sig = s;
}, 30000);
