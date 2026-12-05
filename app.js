import {
  auth, fs, $, esc, num, tl, today, fmtDate, nowStr, who, toast, fail, download, csv, setupAuth,
  collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, runTransaction, writeBatch, arrayUnion,
} from './firebase.js';

const recordsCol = collection(fs, 'records');
const settingsDoc = doc(fs, 'meta', 'settings');
const counterDoc = doc(fs, 'meta', 'counter');

const STATUSES = [
  { key: 'alindi',      label: 'Teslim Alındı',      color: 'var(--s-alindi)' },
  { key: 'inceleniyor', label: 'İnceleniyor',        color: 'var(--s-inceleniyor)' },
  { key: 'onay',        label: 'Müşteri Onayı Bekliyor', color: 'var(--s-onay)' },
  { key: 'parca',       label: 'Parça Bekleniyor',   color: 'var(--s-parca)' },
  { key: 'hazir',       label: 'Hazır (Teslim Edilecek)', color: 'var(--s-hazir)' },
  { key: 'teslim',      label: 'Teslim Edildi',      color: 'var(--s-teslim)' },
  { key: 'iade',        label: 'Tamir Edilemedi / İade', color: 'var(--s-iade)' },
];
const OPEN = ['alindi', 'inceleniyor', 'onay', 'parca'];
const ACCESSORIES = ['Şarj Aleti', 'Kablo', 'Kılıf', 'SIM Kart', 'Hafıza Kartı', 'Kutu', 'Kulaklık'];
const FIELDS = ['date', 'status', 'due', 'customer', 'phone', 'customerNote', 'brand', 'model', 'imei', 'color', 'passcode',
  'condition', 'fault', 'work', 'tech', 'estimate', 'partCost', 'deposit', 'total'];

const DEFAULT_SETTINGS = {
  shopName: 'Teknik Servis', shopPhone: '', shopAddress: '', prefix: 'TS-',
  terms: '1. Cihaz teslim alınırken içindeki veriler için sorumluluk kabul edilmez; yedek almanız önerilir.\n2. Tamiri tamamlanan cihazlar 30 gün içinde teslim alınmalıdır.\n3. Yapılan işlemler 3 ay garantilidir. Sıvı temaslı ve darbeli cihazlarda garanti verilmez.\n4. Cihaz bu fiş ile teslim edilir.',
  waTemplate: 'Merhaba {musteri}, {fisno} numaralı {cihaz} cihazınızın işlemi tamamlanmıştır. Ücret: {ucret}. Teslim almak için bekliyoruz. {dukkan}',
};

let records = [];
let settings = { ...DEFAULT_SETTINGS };
let editingId = null;
let unsubs = [];

const statusOf = k => STATUSES.find(s => s.key === k) || STATUSES[0];
const badge = k => { const s = statusOf(k); return `<span class="badge" style="background:${s.color}">${esc(s.label)}</span>`; };

/* ---------- Giriş / Çıkış ---------- */
setupAuth(() => {
  show('list');
  unsubs.push(onSnapshot(recordsCol, { includeMetadataChanges: true }, snap => {
    records = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    $('#netState').textContent = snap.metadata.hasPendingWrites ? '● Gönderiliyor…' : (snap.metadata.fromCache && !navigator.onLine ? '● Çevrimdışı' : '');
    if (!$('#view-list').classList.contains('hidden')) renderList();
  }, fail));
  unsubs.push(onSnapshot(settingsDoc, snap => {
    settings = { ...DEFAULT_SETTINGS, ...(snap.data() || {}) };
    applyTitle();
  }, fail));
}, () => {
  unsubs.forEach(u => u()); unsubs = [];
  records = [];
  ['list', 'form', 'settings'].forEach(v => $('#view-' + v).classList.add('hidden'));
});

/* ---------- Görünümler ---------- */
function show(view) {
  ['list', 'form', 'settings'].forEach(v => $('#view-' + v).classList.toggle('hidden', v !== view));
  document.querySelectorAll('header nav button[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'list') renderList();
  if (view === 'settings') fillSettings();
  window.scrollTo(0, 0);
}
document.querySelectorAll('header nav button[data-view]').forEach(b => b.onclick = () => b.dataset.view === 'form' ? openForm() : show(b.dataset.view));
$('#btnNew').onclick = () => openForm();
$('#btnCancel').onclick = () => show('list');

/* ---------- Liste ---------- */
$('#statusFilter').innerHTML = `<option value="">Tüm durumlar</option><option value="acik">Açık işler</option>` +
  STATUSES.map(s => `<option value="${s.key}">${s.label}</option>`).join('');
$('#search').oninput = renderList;
$('#statusFilter').onchange = renderList;

function renderStats() {
  const r = records, month = today().slice(0, 7);
  const delivered = r.filter(x => x.status === 'teslim' && (x.deliveredAt || '').slice(0, 7) === month);
  const revenue = delivered.reduce((a, x) => a + num(x.total), 0);
  const profit = delivered.reduce((a, x) => a + num(x.total) - num(x.partCost), 0);
  const cards = [
    { n: r.filter(x => OPEN.includes(x.status)).length, l: 'Açık iş', f: 'acik' },
    { n: r.filter(x => x.status === 'hazir').length, l: 'Teslim bekleyen', f: 'hazir' },
    { n: r.filter(x => x.status === 'parca').length, l: 'Parça bekleyen', f: 'parca' },
    { n: delivered.length, l: 'Bu ay teslim edilen', f: 'teslim' },
    { n: tl(revenue), l: 'Bu ay ciro' },
    { n: tl(profit), l: 'Bu ay kâr (ciro − parça)' },
  ];
  $('#stats').innerHTML = cards.map(c => `<div class="stat" data-f="${c.f || ''}"><div class="n">${c.n}</div><div class="l">${c.l}</div></div>`).join('');
  document.querySelectorAll('.stat').forEach(el => el.onclick = () => { if (el.dataset.f) { $('#statusFilter').value = el.dataset.f; renderList(); } });
}

function renderList() {
  renderStats();
  const q = $('#search').value.trim().toLocaleLowerCase('tr');
  const f = $('#statusFilter').value;
  const qDigits = q.replace(/\D/g, '');
  const list = records.filter(r => {
    if (f === 'acik' && !OPEN.includes(r.status)) return false;
    if (f && f !== 'acik' && r.status !== f) return false;
    if (!q) return true;
    const hay = [r.no, r.customer, r.phone, r.brand, r.model, r.imei, r.fault].join(' ').toLocaleLowerCase('tr');
    return hay.includes(q) || (qDigits.length >= 4 && String(r.phone).replace(/\D/g, '').includes(qDigits));
  }).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  $('#rows').innerHTML = list.length ? list.map(r => `
    <tr data-id="${esc(r.id)}">
      <td><b>${esc(r.no)}</b></td>
      <td>${fmtDate(r.date)}</td>
      <td>${esc(r.customer)}<div class="muted">${esc(r.phone)}</div></td>
      <td>${esc(r.brand)} ${esc(r.model)}${r.imei ? `<div class="muted">${esc(r.imei)}</div>` : ''}</td>
      <td class="hide-sm">${esc((r.fault || '').slice(0, 60))}${(r.fault || '').length > 60 ? '…' : ''}</td>
      <td>${num(r.total) ? tl(r.total) : (num(r.estimate) ? `<span class="muted">~${tl(r.estimate)}</span>` : '')}</td>
      <td>${badge(r.status)}</td>
    </tr>`).join('')
    : `<tr><td colspan="7" class="empty">${records.length ? 'Aramaya uygun kayıt yok.' : 'Henüz kayıt yok. "+ Yeni Kayıt" ile başlayın.'}</td></tr>`;
  document.querySelectorAll('#rows tr[data-id]').forEach(tr => tr.onclick = () => openForm(tr.dataset.id));
}

/* ---------- Form ---------- */
const form = $('#recForm');
form.status.innerHTML = STATUSES.map(s => `<option value="${s.key}">${s.label}</option>`).join('');
$('#accChecks').innerHTML = ACCESSORIES.map(a => `<label><input type="checkbox" value="${a}"> ${a}</label>`).join('');
['estimate', 'deposit', 'total', 'partCost'].forEach(n => form[n].oninput = updateMoney);

function updateMoney() {
  const total = num(form.total.value) || num(form.estimate.value);
  $('#moneySum').textContent = total ? `Kalan ödeme: ${tl(total - num(form.deposit.value))}` : '';
}

function openForm(id) {
  editingId = id || null;
  form.reset();
  const r = id ? records.find(x => x.id === id) : null;
  $('#formTitle').textContent = r ? `Servis Kaydı — ${r.no}` : 'Yeni Servis Kaydı';
  if (r) { form.no.value = r.no; FIELDS.forEach(f => form[f].value = r[f] ?? ''); }
  else { form.no.value = '(kaydedince verilecek)'; form.date.value = today(); form.status.value = 'alindi'; }
  const acc = r ? (r.accessories || []) : [];
  document.querySelectorAll('#accChecks input').forEach(c => c.checked = acc.includes(c.value));
  ['#btnDelete', '#btnWa', '#historyBox'].forEach(s => $(s).classList.toggle('hidden', !r));
  $('#history').innerHTML = r ? (r.history || []).slice().reverse()
    .map(h => `<li>${esc(h.at)} — ${badge(h.status)}${h.by ? ` <span class="muted">(${esc(h.by)})</span>` : ''}</li>`).join('') : '';
  updateMoney();
  show('form');
}

async function saveForm() {
  if (!form.reportValidity()) return null;
  const data = {};
  FIELDS.forEach(f => data[f] = form[f].value);
  data.accessories = [...document.querySelectorAll('#accChecks input:checked')].map(c => c.value);
  data.updatedAt = Date.now();
  data.updatedBy = who();
  try {
    if (editingId) {
      const old = records.find(x => x.id === editingId);
      if (old && old.status !== data.status) {
        data.history = arrayUnion({ status: data.status, at: nowStr(), by: who() });
        if (data.status === 'teslim') data.deliveredAt = today();
      }
      await updateDoc(doc(recordsCol, editingId), data);
      toast('Kaydedildi');
      return { ...old, ...data, id: editingId, history: old?.history };
    }
    // Yeni kayıt: fiş numarası sunucuda sırayla verilir, iki kişi aynı anda kaydetse de çakışmaz.
    const ref = doc(recordsCol);
    const rec = await runTransaction(fs, async tx => {
      const c = await tx.get(counterDoc);
      const n = (c.data()?.value || 0) + 1;
      const r = { ...data, no: settings.prefix + String(n).padStart(4, '0'), createdAt: Date.now(), createdBy: who(),
        history: [{ status: data.status, at: nowStr(), by: who() }], ...(data.status === 'teslim' ? { deliveredAt: today() } : {}) };
      tx.set(counterDoc, { value: n });
      tx.set(ref, r);
      return r;
    });
    editingId = ref.id;
    toast(`Kaydedildi: ${rec.no}`);
    return { ...rec, id: ref.id };
  } catch (e) {
    if (!editingId && (e.code === 'unavailable' || e.code === 'failed-precondition'))
      alert('Yeni kayıt için internet bağlantısı gerekiyor (fiş numarası sunucudan alınır). Bağlantıyı kontrol edip tekrar deneyin.');
    else fail(e);
    return null;
  }
}

let busy = false;
async function guarded(fn) { if (busy) return; busy = true; try { await fn(); } finally { busy = false; } }

form.onsubmit = e => { e.preventDefault(); guarded(async () => { if (await saveForm()) show('list'); }); };
$('#btnPrint').onclick = () => guarded(async () => { const r = await saveForm(); if (r) { openForm(r.id); printSlip(r); } });
$('#btnDelete').onclick = () => {
  const r = records.find(x => x.id === editingId);
  if (r && confirm(`${r.no} numaralı kayıt silinsin mi? Bu işlem geri alınamaz.`))
    deleteDoc(doc(recordsCol, editingId)).then(() => { toast('Silindi'); show('list'); }, fail);
};
$('#btnWa').onclick = () => {
  // Pencereyi hemen açıyoruz (tarayıcı açılır pencere engeline takılmasın), kaydettikten sonra adresi veriyoruz.
  const w = window.open('', '_blank');
  guarded(async () => {
    const r = await saveForm();
    if (!r) { w?.close(); return; }
    let p = String(r.phone).replace(/\D/g, '');
    if (p.startsWith('0')) p = p.slice(1);
    if (p.length === 10) p = '90' + p;
    const msg = settings.waTemplate
      .replaceAll('{musteri}', r.customer).replaceAll('{fisno}', r.no)
      .replaceAll('{cihaz}', `${r.brand} ${r.model}`)
      .replaceAll('{ucret}', tl(num(r.total) || num(r.estimate)))
      .replaceAll('{dukkan}', settings.shopName + (settings.shopPhone ? ' ' + settings.shopPhone : ''));
    const url = `https://wa.me/${p}?text=${encodeURIComponent(msg)}`;
    if (w) w.location.href = url; else location.href = url;
  });
};

/* ---------- Fiş ---------- */
function printSlip(r) {
  const s = settings;
  const total = num(r.total) || num(r.estimate);
  const one = copy => `
    <div class="slip">
      <div class="top">
        <div><div class="shop">${esc(s.shopName)}</div><div>${esc(s.shopAddress)}</div><div>${esc(s.shopPhone)}</div></div>
        <div class="no">SERVİS FİŞİ<br>${esc(r.no)}<div class="copy">${copy}</div></div>
      </div>
      <table>
        <tr><td>Tarih</td><td>${fmtDate(r.date)}${r.due ? ` &nbsp; (Tahmini teslim: ${fmtDate(r.due)})` : ''}</td></tr>
        <tr><td>Müşteri</td><td>${esc(r.customer)} — ${esc(r.phone)}</td></tr>
        <tr><td>Cihaz</td><td>${esc(r.brand)} ${esc(r.model)} ${r.color ? '(' + esc(r.color) + ')' : ''}</td></tr>
        ${r.imei ? `<tr><td>IMEI / Seri</td><td>${esc(r.imei)}</td></tr>` : ''}
        <tr><td>Aksesuarlar</td><td>${esc((r.accessories || []).join(', ') || 'Yok')}</td></tr>
        ${r.condition ? `<tr><td>Fiziksel Durum</td><td>${esc(r.condition)}</td></tr>` : ''}
        <tr><td>Arıza</td><td>${esc(r.fault)}</td></tr>
        ${r.work ? `<tr><td>Yapılan İşlem</td><td>${esc(r.work)}</td></tr>` : ''}
        <tr><td>${num(r.total) ? 'Ücret' : 'Tahmini Ücret'}</td><td>${total ? tl(total) : '-'}${num(r.deposit) ? ` &nbsp; Alınan: ${tl(r.deposit)} &nbsp; Kalan: ${tl(total - num(r.deposit))}` : ''}</td></tr>
      </table>
      <div class="terms">${esc(s.terms)}</div>
      <div class="sign"><div>Teslim Eden (Müşteri)</div><div>Teslim Alan (Servis)</div></div>
    </div>`;
  $('#print-area').innerHTML = one('Müşteri Nüshası') + '<div class="cut">✂ - - - - - - - - - - - - - - - - - - - - - - -</div>' + one('Dükkan Nüshası');
  window.print();
}

/* ---------- Ayarlar ---------- */
const setForm = $('#setForm');
function fillSettings() { Object.keys(DEFAULT_SETTINGS).forEach(k => setForm[k].value = settings[k] ?? ''); }
setForm.onsubmit = e => {
  e.preventDefault();
  const s = {};
  Object.keys(DEFAULT_SETTINGS).forEach(k => s[k] = setForm[k].value);
  setDoc(settingsDoc, s).then(() => toast('Ayarlar kaydedildi'), fail);
};
function applyTitle() { $('#shopTitle').textContent = (settings.shopName || 'Teknik Servis') + ' — Servis Takip'; }

/* ---------- Yedek / Aktarma ---------- */
$('#btnExport').onclick = () => {
  const counter = Math.max(0, ...records.map(r => parseInt(String(r.no).replace(/\D/g, '')) || 0));
  download(`servis-yedek-${today()}.json`, JSON.stringify({ records, counter, settings }, null, 2), 'application/json');
};
$('#btnCsv').onclick = () => {
  const cols = [['no', 'Fiş No'], ['date', 'Tarih'], ['customer', 'Müşteri'], ['phone', 'Telefon'], ['brand', 'Marka'], ['model', 'Model'], ['imei', 'IMEI'], ['fault', 'Arıza'], ['work', 'Yapılan İşlem'], ['estimate', 'Tahmini'], ['partCost', 'Parça Maliyeti'], ['deposit', 'Kapora'], ['total', 'Toplam'], ['status', 'Durum', r => statusOf(r.status).label], ['deliveredAt', 'Teslim Tarihi']];
  download(`servis-kayitlari-${today()}.csv`, csv(records, cols), 'text/csv;charset=utf-8');
};
$('#btnImport').onclick = () => $('#importFile').click();
$('#importFile').onchange = e => {
  const file = e.target.files[0]; if (!file) return;
  file.text().then(t => importData(JSON.parse(t))).catch(() => alert('Geçersiz yedek dosyası.')).finally(() => e.target.value = '');
};
$('#btnLocal').onclick = () => {
  let d = null;
  try { d = JSON.parse(localStorage.getItem('servisDB') || 'null'); } catch (e) {}
  if (!d?.records?.length) return alert('Bu tarayıcıda eski (çevrimdışı sürümden kalma) kayıt bulunamadı.');
  importData(d);
};

// Eski sürümün kayıtlarını aktarır. Aynı fiş numarası zaten varsa o kayıt atlanır (iki kez aktarılırsa çoğalmaz).
async function importData(d) {
  if (!Array.isArray(d?.records)) throw new Error('bad');
  const existing = new Set(records.map(r => r.no));
  const toAdd = d.records.filter(r => r.no && !existing.has(r.no));
  if (!toAdd.length) return alert('Aktarılacak yeni kayıt yok; hepsi zaten mevcut.');
  if (!confirm(`${toAdd.length} kayıt aktarılacak (${d.records.length - toAdd.length} tanesi zaten var, atlanacak). Devam edilsin mi?`)) return;
  try {
    for (let i = 0; i < toAdd.length; i += 400) {
      const batch = writeBatch(fs);
      toAdd.slice(i, i + 400).forEach(r => {
        const { id, ...rest } = r;
        batch.set(doc(recordsCol), { ...rest, createdAt: rest.createdAt || Date.now(), importedBy: who() });
      });
      await batch.commit();
    }
    // Fiş sayacını en büyük numaranın üstüne taşı, yeni kayıtlar çakışmasın.
    const maxNo = Math.max(0, ...d.records.concat(records).map(r => parseInt(String(r.no).replace(/\D/g, '')) || 0));
    await runTransaction(fs, async tx => {
      const c = await tx.get(counterDoc);
      if ((c.data()?.value || 0) < maxNo) tx.set(counterDoc, { value: maxNo });
    });
    if (d.settings && confirm('Yedekteki dükkan ayarları (ad, adres, fiş şartları) da yüklensin mi?'))
      await setDoc(settingsDoc, { ...DEFAULT_SETTINGS, ...d.settings });
    toast(`${toAdd.length} kayıt aktarıldı`);
  } catch (e) { fail(e); }
}
