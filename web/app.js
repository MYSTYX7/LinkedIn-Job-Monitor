const cfg = window.APP_CONFIG || {};
const sb = supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const PAGE = 50;
let jobs = [], page = 0, sort = { k: 'fetched_at', dir: -1 };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '#';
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
  fillSelect('fGroup', 'grp', 'All groups'); fillSelect('fCompany', 'company', 'All companies');
  render();
}

function fillSelect(id, key, label) {
  const el = $(id), cur = el.value;
  const vals = [...new Set(jobs.map(j => j[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  el.innerHTML = `<option value="">${label}</option>` + vals.map(v => `<option>${esc(v)}</option>`).join('');
  el.value = vals.includes(cur) ? cur : '';
}

function filtered() {
  const q = $('q').value.trim().toLowerCase(), g = $('fGroup').value, c = $('fCompany').value,
    d = +$('fDate').value, a = $('fApplied').value, cutoff = d ? Date.now() - d * 864e5 : 0;
  const list = jobs.filter(j =>
    (!q || `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q)) &&
    (!g || j.grp === g) && (!c || j.company === c) &&
    (!cutoff || new Date(j.fetched_at) >= cutoff) &&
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
    const fresh = Date.now() - new Date(j.fetched_at) < 864e5;
    return `<tr class="${j.applied ? 'done' : ''}">
      <td class="c"><input type="checkbox" data-id="${esc(j.job_id)}" ${j.applied ? 'checked' : ''}></td>
      <td class="title" title="${esc(j.title)}">${esc(j.title)}${fresh ? '<span class="new">🔥 New</span>' : ''}</td>
      <td>${esc(j.company)}</td><td>${esc(j.location)}</td>
      <td>${j.grp ? `<span class="chip">${esc(j.grp)}</span>` : ''}</td>
      <td>${esc(j.posted)}</td><td title="${esc(new Date(j.fetched_at).toLocaleString())}">${ago(j.fetched_at)}</td>
      <td class="c"><a class="open" href="${esc(safeUrl(j.link))}" target="_blank" rel="noopener noreferrer">↗</a></td></tr>`;
  }).join('');
  $('empty').classList.toggle('hidden', list.length > 0);
  $('count').textContent = `${list.length} of ${jobs.length} jobs`;
  $('page').textContent = `${page + 1} / ${pages}`;
  $('prev').disabled = page === 0; $('next').disabled = page >= pages - 1;
  const day = jobs.filter(j => Date.now() - new Date(j.fetched_at) < 864e5).length;
  $('stats').innerHTML = [['Total', jobs.length], ['Last 24h', day], ['Not applied', jobs.filter(j => !j.applied).length], ['Applied', jobs.filter(j => j.applied).length]]
    .map(([l, n]) => `<span class="stat">${l} <b>${n}</b></span>`).join('');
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
['q', 'fGroup', 'fCompany', 'fDate', 'fApplied'].forEach(id => $(id).addEventListener('input', () => { page = 0; render(); }));
$('reset').onclick = () => { ['q', 'fGroup', 'fCompany', 'fDate', 'fApplied'].forEach(id => $(id).value = ''); page = 0; render(); };
$('prev').onclick = () => { page--; render(); }; $('next').onclick = () => { page++; render(); };

async function show(session) {
  $('login').classList.toggle('hidden', !!session); $('app').classList.toggle('hidden', !session);
  if (session) {
    await load();
    sb.channel('jobs').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'jobs' }, p => {
      if (!jobs.some(j => j.job_id === p.new.job_id)) { jobs.unshift(p.new); fillSelect('fCompany', 'company', 'All companies'); render(); }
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
