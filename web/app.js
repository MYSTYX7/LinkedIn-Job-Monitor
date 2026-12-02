const cfg = window.APP_CONFIG || {};
const sb = supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const PAGE = 50;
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
const ago = d => { const h = (Date.now() - new Date(d)) / 36e5; return h < 1 ? Math.max(1, Math.round(h * 60)) + 'm ago' : h < 48 ? Math.round(h) + 'h ago' : Math.round(h / 24) + 'd ago'; };

async function load() {
  const all = []; // page through PostgREST's 1000-row cap
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('jobs').select('*').order('fetched_at', { ascending: false }).range(from, from + 999);
    if (error) { alert(error.message); break; }
    all.push(...data);
    if (data.length < 1000) break;
  }
  jobs = all;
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
      <td class="title" title="${esc(j.title)}">${esc(j.title)}</td>
      <td><span class="co"><i style="--h:${hue(j.company)}">${esc((j.company || '?')[0].toUpperCase())}</i>${esc(j.company)}</span></td>
      <td>${pills(j)}</td>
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

$('rows').addEventListener('change', async e => {
  const id = e.target.dataset.id; if (!id) return;
  const j = jobs.find(x => x.job_id === id), val = e.target.checked;
  j.applied = val; render();
  const { error } = await sb.from('jobs').update({ applied: val }).eq('job_id', id);
  if (error) { j.applied = !val; render(); alert('Could not save: ' + error.message); }
});
document.querySelectorAll('th[data-s]').forEach(th => th.onclick = () => {
  const k = th.dataset.s; sort = { k, dir: sort.k === k ? -sort.dir : (k === 'fetched_at' || k === 'applied' ? -1 : 1) };
  document.querySelectorAll('th[data-s]').forEach(t => t.textContent = t.textContent.replace(/ [▾▴]$/, ''));
  th.textContent += sort.dir < 0 ? ' ▾' : ' ▴'; render();
});
['q', 'fGroup', 'fCompany', 'fTrend', 'fApplied'].forEach(id => $(id).addEventListener('input', () => { page = 0; render(); }));
$('fApplied').value = store.get('appliedFilter') ?? 'no';
$('fApplied').addEventListener('change', () => store.set('appliedFilter', $('fApplied').value));
$('reset').onclick = () => { ['q', 'fGroup', 'fCompany', 'fTrend'].forEach(id => $(id).value = ''); $('fApplied').value = 'no'; store.set('appliedFilter', 'no'); page = 0; render(); };
$('prev').onclick = () => { page--; render(); }; $('next').onclick = () => { page++; render(); };

async function show(session) {
  $('login').classList.toggle('hidden', !!session); $('app').classList.toggle('hidden', !session);
  if (session) {
    await load();
    sb.channel('jobs').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'jobs' }, p => {
      if (!jobs.some(j => j.job_id === p.new.job_id)) { jobs.unshift(p.new); fillCompanies(); render(); }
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
