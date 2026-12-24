const $ = s => document.querySelector(s);
const fa = n => Number(n || 0).toLocaleString('fa-IR');
const toEn = s => String(s || '').replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d]/g, '');
const jdate = d => { try { return new Date(d + 'T12:00:00').toLocaleDateString('fa-IR'); } catch { return d; } };
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let groups = [], gid = localStorage.getItem('gid'), S = null, editId = null;
let tab = sessionStorage.getItem('tab');

async function api(method, url, data) {
  const r = await fetch(url, {method, headers: {'Content-Type': 'application/json'}, body: data ? JSON.stringify(data) : undefined});
  const j = await r.json();
  if (!r.ok) { toast(j.error || 'خطا'); throw new Error(j.error); }
  return j;
}
function toast(m) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', 2500); }
const name = id => (S.people.find(p => p.id === id) || {}).name || '؟';

async function loadGroups() {
  groups = await api('GET', '/api/groups');
  if (!groups.find(g => g.id === gid)) gid = groups[0].id;
  $('#groupSel').innerHTML = groups.map(g => `<option value="${g.id}" ${g.id === gid ? 'selected' : ''}>${esc(g.name)}</option>`).join('');
  await refresh();
}
async function refresh() {
  localStorage.setItem('gid', gid);
  S = await api('GET', `/api/groups/${gid}/state`);
  if (!tab) tab = S.people.length ? 'expenses' : 'people';
  render();
}
function showTab(t) {
  tab = t; sessionStorage.setItem('tab', t);
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-' + t));
  if (t === 'report' && window.loadReport) window.loadReport();
}
function opts(sel, val) { return S.people.map(p => `<option value="${p.id}" ${p.id === val ? 'selected' : ''}>${esc(p.name)}</option>`).join(''); }

function render() {
  showTab(tab);
  $('#bPeople').textContent = S.people.length ? fa(S.people.length) : '';
  $('#bExp').textContent = S.expenses.length ? fa(S.expenses.length) : '';
  $('#bTr').textContent = S.transfers.length ? fa(S.transfers.length) : '';
  // people
  $('#peopleList').innerHTML = S.people.length ? S.people.map(p => `<li><span class="grow">${esc(p.name)}</span>
    <button class="ghost" onclick="renPerson('${p.id}')">✎</button><button class="ghost danger" onclick="delPerson('${p.id}')">🗑</button></li>`).join('')
    : '<li class="empty">هنوز کسی ثبت نشده. نام افراد گروه را اضافه کنید.</li>';
  // expense form
  if (!editId) resetExpForm(false);
  $('#expList').innerHTML = S.expenses.length ? S.expenses.map(e => `<li><div class="grow"><b>${esc(e.title)}</b> — ${fa(e.amount)} تومان
    <small>پرداخت: ${esc(name(e.payer_id))} · ${jdate(e.date)} · سهیم: ${e.shares.map(s => esc(name(s.person_id))).join('، ')}</small></div>
    <button class="ghost" onclick="editExp('${e.id}')">✎</button><button class="ghost danger" onclick="delExp('${e.id}')">🗑</button></li>`).join('')
    : `<li class="empty">${S.people.length ? 'هنوز هزینه‌ای ثبت نشده.' : 'ابتدا افراد را در صفحه «افراد» اضافه کنید.'}</li>`;
  // balances
  $('#sTotal').textContent = fa(S.total); $('#sCount').textContent = fa(S.expenses.length); $('#sPeople').textContent = fa(S.people.length);
  $('#balTable tbody').innerHTML = S.people.map(p => { const b = S.balances[p.id]; const st = b.sent - b.received;
    const cls = b.net > 0 ? 'pos' : b.net < 0 ? 'neg' : ''; const lbl = b.net > 0 ? 'بستانکار' : b.net < 0 ? 'بدهکار' : 'تسویه';
    return `<tr><td>${esc(p.name)}</td><td>${fa(b.paid)}</td><td>${fa(b.share)}</td><td>${fa(st)}</td><td class="${cls}">${fa(Math.abs(b.net))}<br><small>${lbl}</small></td></tr>`; }).join('')
    || '<tr><td colspan="5" class="empty">داده‌ای نیست</td></tr>';
  $('#balTransfers').innerHTML = S.transfers.length ? S.transfers.map(t => `<li>${esc(name(t.from_id))} باید <b>${fa(t.amount)}</b> تومان به ${esc(name(t.to_id))} بدهد</li>`).join('') : '<li class="empty">همه تسویه هستند 🎉</li>';
  // settle
  $('#trList').innerHTML = S.transfers.length ? S.transfers.map(t => `<li><span class="grow">${esc(name(t.from_id))} باید <b>${fa(t.amount)}</b> تومان به ${esc(name(t.to_id))} بدهد</span>
    <button onclick="paySug('${t.from_id}','${t.to_id}',${t.amount})">ثبت پرداخت</button></li>`).join('')
    : '<li class="empty">همه تسویه هستند 🎉</li>';
  $('#setFrom').innerHTML = opts(); $('#setTo').innerHTML = opts();
  if (S.people[1]) $('#setTo').value = S.people[1].id;
  $('#setList').innerHTML = S.settlements.length ? S.settlements.map(s => `<li><span class="grow">${esc(name(s.from_id))} ← ${fa(s.amount)} تومان → ${esc(name(s.to_id))}<small>${jdate(s.date)}</small></span>
    <button class="ghost danger" onclick="delSet('${s.id}')">🗑</button></li>`).join('') : '<li class="empty">پرداختی ثبت نشده.</li>';
}

function resetExpForm(clear = true) {
  if (clear) { editId = null; $('#expTitle').value = ''; $('#expAmount').value = ''; }
  $('#expFormTitle').textContent = editId ? 'ویرایش هزینه' : 'هزینه جدید';
  $('#expSave').textContent = editId ? 'ذخیره تغییرات' : 'ثبت هزینه';
  $('#expCancel').hidden = !editId;
  const cur = $('#expPayer').value;
  $('#expPayer').innerHTML = opts(null, cur);
  if (!$('#expDate').value) { $('#expDate').value = new Date().toISOString().slice(0, 10); $('#expDate')._sync && $('#expDate')._sync(); }
  $('#expParts').innerHTML = S.people.map(p => `<label><input type="checkbox" value="${p.id}" checked> ${esc(p.name)}</label>`).join('');
  preview();
}
function parts() { return [...document.querySelectorAll('#expParts input:checked')].map(i => i.value); }
function preview() {
  const a = +toEn($('#expAmount').value), ps = parts();
  if (!a || !ps.length) { $('#expPreview').textContent = ''; return; }
  const n = ps.length, U = 1;
  const units = Math.floor(a / U), sub = a % U, base = Math.floor(units / n), rest = units % n;
  const payer = $('#expPayer').value, order = ps.includes(payer) ? [payer, ...ps.filter(p => p !== payer)] : ps;
  const m = {}; ps.forEach(p => m[p] = base * U); order.slice(0, rest).forEach(p => m[p] += U); if (sub) m[order[0]] += sub;
  const sh = ps.map(p => m[p]);
  $('#expPreview').textContent = 'سهم هر نفر: ' + ps.map((p, i) => `${name(p)} ${fa(sh[i])}`).join('، ');
}
window.editExp = id => { const e = S.expenses.find(x => x.id === id); editId = id; showTab('expenses');
  $('#expTitle').value = e.title; $('#expAmount').value = e.amount; $('#expDate').value = e.date; $('#expDate')._sync();
  resetExpForm(false); $('#expPayer').value = e.payer_id;
  const set = new Set(e.shares.map(s => s.person_id));
  document.querySelectorAll('#expParts input').forEach(i => i.checked = set.has(i.value)); preview(); window.scrollTo(0, 0); };
window.delExp = async id => { if (confirm('این هزینه حذف شود؟')) { await api('DELETE', `/api/expenses/${id}`); refresh(); } };
window.renPerson = async id => { const n = prompt('نام جدید', name(id)); if (n) { await api('PUT', `/api/people/${id}`, {name: n}); refresh(); } };
window.delPerson = async id => { if (confirm('حذف شود؟')) { await api('DELETE', `/api/people/${id}`); refresh(); } };
window.paySug = async (f, t, a) => { await api('POST', `/api/groups/${gid}/settlements`, {from_id: f, to_id: t, amount: a}); toast('ثبت شد'); refresh(); };
window.delSet = async id => { if (confirm('این پرداخت حذف شود؟')) { await api('DELETE', `/api/settlements/${id}`); refresh(); } };

$('#expAmount').addEventListener('input', e => { const v = toEn(e.target.value); e.target.value = v ? Number(v).toLocaleString('fa-IR') : ''; preview(); });
$('#setAmount').addEventListener('input', e => { const v = toEn(e.target.value); e.target.value = v ? Number(v).toLocaleString('fa-IR') : ''; });
$('#expParts').addEventListener('change', preview);
$('#expPayer').addEventListener('change', preview);
$('#expCancel').onclick = () => resetExpForm(true);
$('#personForm').onsubmit = async e => { e.preventDefault(); await api('POST', `/api/groups/${gid}/people`, {name: $('#personName').value}); $('#personName').value = ''; refresh(); };
$('#expForm').onsubmit = async e => { e.preventDefault();
  const d = {title: $('#expTitle').value, amount: +toEn($('#expAmount').value), payer_id: $('#expPayer').value, date: $('#expDate').value, participants: parts()};
  await api(editId ? 'PUT' : 'POST', editId ? `/api/groups/${gid}/expenses/${editId}` : `/api/groups/${gid}/expenses`, d);
  toast(editId ? 'ذخیره شد' : 'ثبت شد'); resetExpForm(true); refresh(); };
$('#setForm').onsubmit = async e => { e.preventDefault();
  await api('POST', `/api/groups/${gid}/settlements`, {from_id: $('#setFrom').value, to_id: $('#setTo').value, amount: +toEn($('#setAmount').value)});
  $('#setAmount').value = ''; toast('ثبت شد'); refresh(); };
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
$('#groupSel').onchange = e => { gid = e.target.value; editId = null; refresh(); };
$('#addGroup').onclick = async () => { const n = prompt('نام گروه جدید'); if (n) { const g = await api('POST', '/api/groups', {name: n}); gid = g.id; loadGroups(); } };
$('#renGroup').onclick = async () => { const n = prompt('نام جدید گروه', $('#groupSel').selectedOptions[0].text); if (n) { await api('PUT', `/api/groups/${gid}`, {name: n}); loadGroups(); } };
$('#delGroup').onclick = async () => { if (confirm('گروه و همه داده‌هایش حذف شود؟')) { await api('DELETE', `/api/groups/${gid}`); gid = null; loadGroups(); } };
let R = [], RPX = null;
const rp = key => document.getElementById(`rp-${key}`);
const rpSort = (a, b) => a.localeCompare(b, "fa");
const rpNum = n => fa(Math.round(n));

function rpOptions(key, all, pairs) {
  const el = rp(key), old = el.value;
  el.replaceChildren(new Option(all, ""), ...pairs.map(([v, t]) => new Option(t, v)));
  el.value = pairs.some(([v]) => String(v) === old) ? old : "";
}

async function loadReport() {
  R = await api("GET", "/api/report");
  rpOptions("group", "همه گروه‌ها", groups.map(g => [g.id, g.name]));
  const names = new Set(R.flatMap(e => [e.payer_name, ...e.shares.map(s => s.name)]));
  rpOptions("person", "همه افراد", [...names].sort(rpSort).map(n => [n, n]));
  renderReport();
}

function renderReport() {
  const [group, from, to, person, role] =
    ["group", "from", "to", "person", "role"].map(k => rp(k).value);
  const rows = R.filter(e =>
    (!group || String(e.group_id) === group) &&
    (!from || e.date >= from) && (!to || e.date <= to) &&
    (!person || (role === "payer" ? e.payer_name === person :
      e.shares.some(s => s.name === person)))
  );
  const byGroup = new Map(), byDate = new Map(), byPerson = new Map();
  function bucket(map, key, label) {
    if (!map.has(key)) map.set(key, [label, 0, 0]);
    return map.get(key);
  }

  let total = 0;
  const details = rows.map(e => {
    let own = 0;
    bucket(byPerson, e.payer_name, e.payer_name)[1] += e.amount;
    for (const s of e.shares) {
      bucket(byPerson, s.name, s.name)[2] += s.share;
      if (s.name === person) own += s.share;
    }
    const value = person && role === "share" ? own : e.amount;
    total += value;
    for (const b of [bucket(byGroup, e.group_id, e.group_name),
                     bucket(byDate, e.date, jdate(e.date))]) {
      b[1]++;
      b[2] += value;
    }
    return `<li><div class="grow"><div class="row" style="justify-content:space-between"><b>${esc(e.title)}</b><span>${rpNum(e.amount)} تومان</span></div>
      <div class="muted">گروه: ${esc(e.group_name)} · پرداخت‌کننده: ${esc(e.payer_name)} ·
      ${esc(jdate(e.date))}${person ? ` · سهم فرد: ${rpNum(own)} تومان` : ""}</div></div></li>`;
  });

  rp("total").textContent = rpNum(total);
  rp("count").textContent = fa(rows.length);
  rp("avg").textContent = rpNum(rows.length ? total / rows.length : 0);

  const empty = 'هزینه‌ای یافت نشد';
  function table(key, entries) {
    rp(key).innerHTML = entries.map(([label, a, b]) =>
      `<tr><td>${esc(label)}</td><td>${rpNum(a)}</td><td>${rpNum(b)}</td></tr>`
    ).join("") || `<tr><td colspan="3" class="empty">${empty}</td></tr>`;
  }
  const byLabel = (a, b) => rpSort(a[0], b[0]);
  table("groups", [...byGroup.values()].sort(byLabel));
  table("people", [...byPerson.values()].sort(byLabel));
  table("dates", [...byDate.keys()].sort().reverse().map(d => byDate.get(d)));
  RPX = {rows, person, role, groups: [...byGroup.values()].sort(byLabel), people: [...byPerson.values()].sort(byLabel), dates: [...byDate.keys()].sort().reverse().map(d => byDate.get(d)), total};
  rp("details").innerHTML = details.join("") || `<li class="empty">${empty}</li>`;
}

document.addEventListener("change", e => {
  if (e.target.matches("#tab-report select, #tab-report input")) renderReport();
});
window.loadReport = loadReport;
async function exportReport() {
  if (!RPX) return;
  const r0 = n => Math.round(n);
  const own = e => r0(e.shares.filter(s => s.name === RPX.person).reduce((a, s) => a + s.share, 0));
  const dh = ['عنوان', 'مبلغ (تومان)', 'گروه', 'پرداخت‌کننده', 'تاریخ', 'سهیم‌ها'];
  if (RPX.person) dh.push('سهم ' + RPX.person);
  const sheets = [
    {name: 'ریز هزینه‌ها', headers: dh, rows: RPX.rows.map(e => { const r = [e.title, e.amount, e.group_name, e.payer_name, jdate(e.date), e.shares.map(s => s.name).join('، ')]; if (RPX.person) r.push(own(e)); return r; })},
    {name: 'بر اساس گروه', headers: ['گروه', 'تعداد', 'جمع (تومان)'], rows: RPX.groups.map(([l, a, b]) => [l, a, r0(b)])},
    {name: 'بر اساس فرد', headers: ['نام', 'پرداختی (تومان)', 'سهم (تومان)'], rows: RPX.people.map(([l, a, b]) => [l, r0(a), r0(b)])},
    {name: 'بر اساس تاریخ', headers: ['تاریخ', 'تعداد', 'جمع (تومان)'], rows: RPX.dates.map(([l, a, b]) => [l, a, r0(b)])},
  ];
  const res = await fetch('/api/report.xlsx', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({title: 'گزارش حساب دنگ', sheets})});
  if (!res.ok) { toast('خطا در ساخت فایل اکسل'); return; }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = 'گزارش-حساب-دنگ.xlsx'; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000); toast('فایل اکسل ذخیره شد');
}
document.getElementById('rp-excel').onclick = exportReport;

{ const d = new Date(); $('#expDate').value = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
jalaliPicker($('#expDate'));
jalaliPicker($('#rp-from'), {allowEmpty: true});
jalaliPicker($('#rp-to'), {allowEmpty: true});
loadGroups();
