const cfg = window.APP_CONFIG || {};
const sb = supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const PAGE = 50;
const COLS = 'job_id,title,company,location,posted,link,grp,applied,fetched_at,work_mode';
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
const modePill = j => `<span class="mode ${j.mode.toLowerCase().replace('-', '')}">${MODE_ICON[j.mode]} ${j.mode}</span>`;
const pills = j => places(j).map(v => `<span class="loc" style="--h:${hue(v)}">${esc(v)}</span>`).join('');
// Mode: use the stored value; for older rows without one, guess from title/location.
const modeOf = j => j.work_mode || (/\bhybrid\b/i.test(`${j.title} ${j.location}`) ? 'Hybrid' : /\bremote(ly)?\b|work from home/i.test(`${j.title} ${j.location}`) ? 'Remote' : 'On-site');
const MODE_ICON = { 'Remote': '🏠', 'Hybrid': '🔀', 'On-site': '🏢' };
const prep = j => { j.mode = modeOf(j); return j; };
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
    t = $('fTrend').value, a = $('fApplied').value, m = $('fMode').value;
  const list = jobs.filter(j =>
    (!q || `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q)) &&
    (!g || j.grp === g) && (!c || (j.company || '').toLowerCase().includes(c)) &&
    (!t || trendOf(j.fetched_at) === t) && (!m || j.mode === m) &&
    (!a || (a === 'yes') === j.applied));
  const { k, dir } = sort;
  return list.sort((x, y) => {
    const A = x[k] ?? '', B = y[k] ?? '';
    return (typeof A === 'boolean' ? A - B : String(A).localeCompare(String(B))) * dir;
  });
}

function render() {
  const list = filtered(), pages = Math.max(1, Math.ceil(list.length / PAGE));
  page = Math.min(page, pages - 1);
  const slice = list.slice(page * PAGE, page * PAGE + PAGE);
  $('rows').innerHTML = slice.map(j => {
    const [em, lb] = TREND[trendOf(j.fetched_at)], k = trendOf(j.fetched_at);
    return `<tr class="${j.applied ? 'done' : ''}">
      <td class="c"><input type="checkbox" data-id="${esc(j.job_id)}" ${j.applied ? 'checked' : ''}></td>
      <td class="title" title="${esc(j.title)}" data-open="${esc(j.job_id)}" tabindex="0" role="button">${esc(j.title)}</td>
      <td><span class="co"><i style="--h:${hue(j.company)}">${esc((j.company || '?')[0].toUpperCase())}</i>${esc(j.company)}</span></td>
      <td>${pills(j)}</td>
      <td>${modePill(j)}</td>
      <td><span class="trend ${k}" title="Fetched ${esc(ago(j.fetched_at))} · ${esc(new Date(j.fetched_at).toLocaleString())}">${em} ${lb}</span></td>
      <td class="muted">${esc(j.posted)}</td>
      <td class="c"><a class="open" href="${esc(safeUrl(j.link))}" target="_blank" rel="noopener noreferrer">View ↗</a></td></tr>`;
  }).join('');
  $('empty').classList.toggle('hidden', list.length > 0);
  $('count').textContent = `${list.length} of ${jobs.length} jobs`;
  $('page').textContent = `${page + 1} / ${pages}`;
  $('prev').disabled = page === 0; $('next').disabled = page >= pages - 1;
  const n = k => jobs.filter(j => trendOf(j.fetched_at) === k).length;
  $('stats').innerHTML = [['Total', jobs.length], ['🔥 Hot', n('hot')], ['☀️ Warm', n('warm')], ['❄️ Cold', n('cold')], ['Applied', jobs.filter(j => j.applied).length]]
    .map(([l, c]) => `<span class="stat">${l} <b>${c}</b></span>`).join('');
}

async function setApplied(j, val) {
  j.applied = val; render();
  const { error } = await sb.from('jobs').update({ applied: val }).eq('job_id', j.job_id);
  if (error) { j.applied = !val; render(); alert('Could not save: ' + error.message); }
}
$('rows').addEventListener('change', e => {
  const id = e.target.dataset.id; if (!id) return;
  setApplied(jobs.find(x => x.job_id === id), e.target.checked);
});

// ---- description modal ----
const ALLOWED = new Set(['P', 'BR', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'U', 'H1', 'H2', 'H3', 'H4']);
function safeHtml(html) { // second line of defence: whitelist again before using innerHTML
  const t = document.createElement('template'); t.innerHTML = html;
  const walk = n => [...n.childNodes].forEach(c => {
    if (c.nodeType === 3) return;
    if (c.nodeType !== 1 || !ALLOWED.has(c.tagName)) { c.replaceWith(...(c.nodeType === 1 && !/^(SCRIPT|STYLE|IFRAME)$/.test(c.tagName) ? c.childNodes : [])); return; }
    [...c.attributes].forEach(at => c.removeAttribute(at.name)); walk(c);
  });
  // replaceWith can leave new children un-walked, so loop until stable
  for (let i = 0; i < 4; i++) walk(t.content);
  return t.innerHTML;
}
let openId = null, lastFocus = null;
async function openJob(id) {
  const j = jobs.find(x => x.job_id === id); if (!j) return;
  openId = id; lastFocus = document.activeElement;
  $('mTitle').textContent = j.title;
  $('mMeta').innerHTML = `<span class="co"><i style="--h:${hue(j.company)}">${esc((j.company || '?')[0].toUpperCase())}</i>${esc(j.company)}</span> ${pills(j)} ${modePill(j)}
    <span class="trend ${trendOf(j.fetched_at)}">${TREND[trendOf(j.fetched_at)].join(' ')}</span> <span class="muted">${esc(j.posted)}</span>`;
  $('mApplied').checked = !!j.applied;
  $('mLink').href = safeUrl(j.link);
  $('mBody').innerHTML = '<p class="muted">Loading description…</p>';
  $('modal').classList.remove('hidden'); document.body.classList.add('noscroll'); $('mClose').focus();
  if (j.description === undefined) { // fetched lazily so the list stays light
    const { data, error } = await sb.from('jobs').select('description').eq('job_id', id).maybeSingle();
    if (openId !== id) return;
    if (error) { $('mBody').innerHTML = `<p class="err">Could not load: ${esc(error.message)}</p>`; return; }
    j.description = data ? data.description : null;
  }
  $('mBody').innerHTML = j.description ? safeHtml(j.description)
    : `<p class="muted">${j.description === '' ? 'LinkedIn returned no description for this job.' : 'Description not fetched yet — it is added by the monitor on a later run.'} Use “Open on LinkedIn” to read it there.</p>`;
}
function closeJob() { openId = null; $('modal').classList.add('hidden'); document.body.classList.remove('noscroll'); lastFocus && lastFocus.focus && lastFocus.focus(); }
$('rows').addEventListener('click', e => { const t = e.target.closest('td.title'); if (t) openJob(t.dataset.open); });
$('rows').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('td.title')) openJob(e.target.dataset.open); });
$('mClose').onclick = closeJob;
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeJob(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && openId) closeJob(); });
$('mApplied').onchange = e => { const j = jobs.find(x => x.job_id === openId); if (j) setApplied(j, e.target.checked); };
document.querySelectorAll('th[data-s]').forEach(th => th.onclick = () => {
  const k = th.dataset.s; sort = { k, dir: sort.k === k ? -sort.dir : (k === 'fetched_at' || k === 'applied' ? -1 : 1) };
  document.querySelectorAll('th[data-s]').forEach(t => t.textContent = t.textContent.replace(/ [▾▴]$/, ''));
  th.textContent += sort.dir < 0 ? ' ▾' : ' ▴'; render();
});
['q', 'fGroup', 'fCompany', 'fMode', 'fTrend', 'fApplied'].forEach(id => $(id).addEventListener('input', () => { page = 0; render(); }));
$('fApplied').value = store.get('appliedFilter') ?? 'no';
$('fApplied').addEventListener('change', () => store.set('appliedFilter', $('fApplied').value));
$('reset').onclick = () => { ['q', 'fGroup', 'fCompany', 'fMode', 'fTrend'].forEach(id => $(id).value = ''); $('fApplied').value = 'no'; store.set('appliedFilter', 'no'); page = 0; render(); };
$('prev').onclick = () => { page--; render(); }; $('next').onclick = () => { page++; render(); };

async function show(session) {
  $('login').classList.toggle('hidden', !!session); $('app').classList.toggle('hidden', !session);
  if (session) {
    await load();
    sb.channel('jobs').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'jobs' }, p => {
      if (!jobs.some(j => j.job_id === p.new.job_id)) { delete p.new.description; jobs.unshift(prep(p.new)); fillCompanies(); render(); }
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
