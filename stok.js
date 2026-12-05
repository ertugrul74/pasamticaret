import {
  fs, $, esc, num, tl, tl0, today, fmtDate, nowStr, who, toast, fail, download, csv, setupAuth,
  collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, runTransaction, arrayUnion,
} from './firebase.js';

const phonesCol = collection(fs, 'phones');
const stockSettingsDoc = doc(fs, 'meta', 'stockSettings');
const shopSettingsDoc = doc(fs, 'meta', 'settings');
const counterDoc = doc(fs, 'meta', 'stockCounter');

const KINDS = { sifir: 'Sıfır', ikinciel: '2. El', yenilenmis: 'Yenilenmiş' };
const STATUSES = {
  stokta:  { label: 'Satışta',       color: '#2f855a' },
  rezerve: { label: 'Rezerve',       color: '#d9480f' },
  tamirde: { label: 'Tamirde / Hazırlanıyor', color: '#9b4dca' },
  satildi: { label: 'Satıldı',       color: '#1f5fbf' },
  iade:    { label: 'Tedarikçiye İade', color: '#6b7280' },
};
const ON_HAND = ['stokta', 'rezerve', 'tamirde'];
const PAYMENTS = { nakit: 'Nakit', kart: 'Kredi kartı (tek çekim)', taksit: 'Kredi kartı (taksitli)', havale: 'Havale / EFT', karma: 'Nakit + kart' };
const WARRANTY = { yok: 'Garantisiz', resmi: 'Resmi distribütör garantili', ithalatci: 'İthalatçı garantili', apple: 'Apple garantili', dukkan: 'Dükkan garantili' };
const EXTRAS = ['Kutu', 'Fatura', 'Şarj Aleti', 'Kablo', 'Kulaklık', 'Kılıf', 'Ekran Koruyucu'];
const STORAGES = ['32 GB', '64 GB', '128 GB', '256 GB', '512 GB', '1 TB', '2 TB'];
const RAMS = ['2 GB', '3 GB', '4 GB', '6 GB', '8 GB', '12 GB', '16 GB'];

const TEXT_FIELDS = ['kind', 'status', 'location', 'reservedFor', 'reservedPhone', 'reserveUntil', 'brand', 'model', 'storage', 'ram', 'color',
  'imei1', 'imei2', 'serial', 'imeiReg', 'warranty', 'warrantyEnd', 'grade', 'replacedParts', 'accountLock', 'conditionNote',
  'buyDate', 'sourceType', 'sourceName', 'sourcePhone', 'sourceIdNo', 'buyDocNo', 'buyNote'];
const NUM_FIELDS = ['reserveDeposit', 'battery', 'buyPrice', 'listPrice', 'minPrice'];
const SALE_TEXT = ['saleDate', 'payment', 'buyerName', 'buyerPhone', 'saleWarranty', 'tradeBrand', 'tradeModel', 'tradeImei', 'saleNote'];
const SALE_NUM = ['salePrice', 'commissionRate', 'cardAmount', 'commission', 'tradeValue'];

const DEFAULT_SETTINGS = {
  prefix: 'ST-', agingDays: 60, targetMargin: 15, cardRate: 3, installmentRate: 8, defaultWarranty: '3 ay',
  saleTerms: '1. 2. el cihazlarda dükkan garantisi bu belgede yazan süre ile sınırlıdır; kullanıcı hatası, sıvı teması, düşme ve kırılma garanti kapsamı dışındadır.\n2. Sıfır cihazlarda üretici / distribütör garantisi geçerlidir.\n3. Alıcı cihazı kontrol ederek eksiksiz ve çalışır durumda teslim almıştır.',
};

let phones = [];
let settings = { ...DEFAULT_SETTINGS };
let shop = { shopName: '', shopAddress: '', shopPhone: '' };
let editingId = null;
let expenses = [];
let saleMode = false;
let unsubs = [];

/* ---------- Hesaplamalar ---------- */
const days = (a, b) => (a && b) ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86400000)) : 0;
const expTotal = p => (p.expenses || []).reduce((a, e) => a + num(e.amount), 0);
const cost = p => num(p.buyPrice) + expTotal(p);
const isSold = p => p.status === 'satildi';
const daysHeld = p => days(p.buyDate, isSold(p) ? p.saleDate : today());
const netSale = p => num(p.salePrice) - num(p.commission);
const profit = p => isSold(p) ? netSale(p) - cost(p) : (num(p.listPrice) ? num(p.listPrice) - cost(p) : null);
const margin = p => { const pr = profit(p), c = cost(p); return pr === null || !c ? null : pr / c * 100; };
const pct = v => v === null || !isFinite(v) ? '' : '%' + v.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
const ageClass = d => d <= 30 ? 'a1' : d <= 60 ? 'a2' : d <= 90 ? 'a3' : 'a4';
const devName = p => [p.brand, p.model].filter(Boolean).join(' ');
const devSpec = p => [p.storage, p.ram ? p.ram + ' RAM' : '', p.color].filter(Boolean).join(' · ');
const badge = s => { const st = STATUSES[s] || STATUSES.stokta; return `<span class="badge" style="background:${st.color}">${esc(st.label)}</span>`; };
const money = (v, signed) => { const cls = signed ? (v >= 0 ? 'pos' : 'neg') : ''; return `<span class="${cls}">${tl0(v)}</span>`; };

function luhnOk(imei) {
  if (!/^\d{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) { let d = +imei[i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}

/* ---------- Oturum ---------- */
setupAuth(() => {
  show('list');
  unsubs.push(onSnapshot(phonesCol, { includeMetadataChanges: true }, snap => {
    phones = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    $('#netState').textContent = snap.metadata.hasPendingWrites ? '● Gönderiliyor…' : (snap.metadata.fromCache && !navigator.onLine ? '● Çevrimdışı' : '');
    refreshLists();
    if (!$('#view-list').classList.contains('hidden')) renderList();
    if (!$('#view-reports').classList.contains('hidden')) renderReports();
  }, fail));
  unsubs.push(onSnapshot(stockSettingsDoc, s => { settings = { ...DEFAULT_SETTINGS, ...(s.data() || {}) }; }, fail));
  unsubs.push(onSnapshot(shopSettingsDoc, s => {
    shop = { ...shop, ...(s.data() || {}) };
    $('#shopTitle').textContent = (shop.shopName || 'Telefon') + ' — Stok';
  }, fail));
}, () => {
  unsubs.forEach(u => u()); unsubs = [];
  phones = [];
  ['list', 'form', 'reports', 'settings'].forEach(v => $('#view-' + v).classList.add('hidden'));
});

/* ---------- Görünümler ---------- */
function show(view) {
  ['list', 'form', 'reports', 'settings'].forEach(v => $('#view-' + v).classList.toggle('hidden', v !== view));
  document.querySelectorAll('header nav button[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'list') renderList();
  if (view === 'reports') renderReports();
  if (view === 'settings') fillSettings();
  window.scrollTo(0, 0);
}
document.querySelectorAll('header nav button[data-view]').forEach(b => b.onclick = () => b.dataset.view === 'form' ? openForm() : show(b.dataset.view));
$('#btnNew').onclick = () => openForm();
$('#btnCancel').onclick = () => show('list');

/* ---------- Liste ---------- */
$('#fKind').innerHTML += Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
['#search', '#fStatus', '#fKind', '#fBrand', '#fAge', '#fSort'].forEach(s => $(s)[s === '#search' ? 'oninput' : 'onchange'] = renderList);

function refreshLists() {
  const brands = [...new Set(phones.map(p => p.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr'));
  const cur = $('#fBrand').value;
  $('#fBrand').innerHTML = '<option value="">Tüm markalar</option>' + brands.map(b => `<option${b === cur ? ' selected' : ''}>${esc(b)}</option>`).join('');
  const suppliers = [...new Set(phones.filter(p => p.sourceType === 'tedarikci').map(p => p.sourceName).filter(Boolean))];
  $('#supplierList').innerHTML = suppliers.map(s => `<option>${esc(s)}</option>`).join('');
  updateModelList();
}
function updateModelList() {
  const brand = ($('#phForm').brand.value || '').toLocaleLowerCase('tr');
  const models = [...new Set(phones.filter(p => !brand || (p.brand || '').toLocaleLowerCase('tr') === brand).map(p => p.model).filter(Boolean))];
  $('#modelList').innerHTML = models.map(m => `<option>${esc(m)}</option>`).join('');
}

function renderStats() {
  const hand = phones.filter(p => ON_HAND.includes(p.status));
  const month = today().slice(0, 7);
  const soldM = phones.filter(p => isSold(p) && (p.saleDate || '').slice(0, 7) === month);
  const priced = hand.filter(p => num(p.listPrice));
  const old = hand.filter(p => daysHeld(p) > num(settings.agingDays));
  const avgDays = hand.length ? Math.round(hand.reduce((a, p) => a + daysHeld(p), 0) / hand.length) : 0;
  const cards = [
    { n: hand.length, l: `Elimdeki cihaz (${hand.filter(p => p.kind === 'sifir').length} sıfır, ${hand.filter(p => p.kind !== 'sifir').length} 2. el)`, act: () => setFilter({ fStatus: 'elde' }) },
    { n: tl0(hand.reduce((a, p) => a + cost(p), 0)), l: 'Stoğa bağlı para (maliyet)' },
    { n: tl0(priced.reduce((a, p) => a + num(p.listPrice), 0)), l: 'Etiket fiyatı toplamı' },
    { n: tl0(priced.reduce((a, p) => a + profit(p), 0)), l: 'Hepsi satılırsa beklenen kâr', cls: 'good' },
    { n: avgDays + ' gün', l: 'Ortalama bekleme süresi' },
    { n: old.length, l: `${settings.agingDays} günden uzun bekleyen`, cls: old.length ? 'warn' : '', act: () => setFilter({ fStatus: 'elde', fAge: `${num(settings.agingDays) + 1}-99999`, fSort: 'old' }) },
    { n: soldM.length, l: 'Bu ay satılan', act: () => setFilter({ fStatus: 'satildi' }) },
    { n: tl0(soldM.reduce((a, p) => a + profit(p), 0)), l: 'Bu ay net kâr', cls: 'good' },
  ];
  $('#stats').innerHTML = cards.map((c, i) => `<div class="stat ${c.cls || ''}" data-i="${i}"><div class="n">${c.n}</div><div class="l">${c.l}</div></div>`).join('');
  document.querySelectorAll('#stats .stat').forEach(el => { const c = cards[el.dataset.i]; if (c.act) el.onclick = c.act; else el.style.cursor = 'default'; });
}
function setFilter(f) {
  const ageSel = $('#fAge');
  if (f.fAge && ![...ageSel.options].some(o => o.value === f.fAge))
    ageSel.insertAdjacentHTML('beforeend', `<option value="${f.fAge}">${num(settings.agingDays)}+ gün</option>`);
  $('#fStatus').value = f.fStatus ?? 'elde'; $('#fAge').value = f.fAge || ''; $('#fSort').value = f.fSort || 'new';
  $('#fKind').value = ''; $('#fBrand').value = ''; $('#search').value = '';
  renderList();
}

function filtered() {
  const q = $('#search').value.trim().toLocaleLowerCase('tr');
  const st = $('#fStatus').value, kind = $('#fKind').value, brand = $('#fBrand').value;
  const [amin, amax] = ($('#fAge').value || '0-999999').split('-').map(Number);
  const list = phones.filter(p => {
    if (st === 'elde' ? !ON_HAND.includes(p.status) : (st && p.status !== st)) return false;
    if (kind && p.kind !== kind) return false;
    if (brand && p.brand !== brand) return false;
    const d = daysHeld(p); if (d < amin || d > amax) return false;
    if (!q) return true;
    return [p.no, p.brand, p.model, p.storage, p.color, p.imei1, p.imei2, p.serial, p.sourceName, p.buyerName, p.reservedFor, p.location]
      .join(' ').toLocaleLowerCase('tr').includes(q);
  });
  const price = p => num(isSold(p) ? p.salePrice : p.listPrice);
  const sorters = {
    new: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    old: (a, b) => daysHeld(b) - daysHeld(a),
    profit: (a, b) => (profit(b) ?? -1e12) - (profit(a) ?? -1e12),
    margin: (a, b) => (margin(b) ?? -1e12) - (margin(a) ?? -1e12),
    priceDesc: (a, b) => price(b) - price(a),
    priceAsc: (a, b) => price(a) - price(b),
  };
  return list.sort(sorters[$('#fSort').value] || sorters.new);
}

function renderList() {
  renderStats();
  const list = filtered();
  const sumCost = list.reduce((a, p) => a + cost(p), 0);
  const sumPrice = list.reduce((a, p) => a + num(isSold(p) ? p.salePrice : p.listPrice), 0);
  $('#listSum').textContent = list.length ? `${list.length} cihaz · maliyet toplamı ${tl0(sumCost)} · ${$('#fStatus').value === 'satildi' ? 'satış' : 'fiyat'} toplamı ${tl0(sumPrice)}` : '';
  const aging = num(settings.agingDays);
  $('#rows').innerHTML = list.length ? list.map(p => {
    const pr = profit(p), d = daysHeld(p);
    const chips = [`<span class="chip ${p.kind}">${KINDS[p.kind] || ''}</span>`];
    if (p.grade) chips.push(`<span class="chip">${esc(p.grade)}</span>`);
    if (num(p.battery)) chips.push(`<span class="chip${num(p.battery) < 80 ? ' warn' : ''}">Pil %${num(p.battery)}</span>`);
    if (p.warranty && p.warranty !== 'yok') chips.push(`<span class="chip">Garantili</span>`);
    if (p.imeiReg === 'yurtdisi') chips.push(`<span class="chip warn">IMEI kayıtsız</span>`);
    return `<tr data-id="${esc(p.id)}">
      <td><b>${esc(p.no)}</b>${p.location ? `<div class="muted">${esc(p.location)}</div>` : ''}</td>
      <td><span class="dev-title">${esc(devName(p))}</span><div class="muted">${esc(devSpec(p))}</div>${p.imei1 ? `<div class="muted">${esc(p.imei1)}</div>` : ''}</td>
      <td>${chips.join('')}</td>
      <td class="r">${tl0(cost(p))}${expTotal(p) ? `<div class="muted">+${tl0(expTotal(p))} masraf</div>` : ''}</td>
      <td class="r">${isSold(p) ? tl0(p.salePrice) + `<div class="muted">${fmtDate(p.saleDate)}</div>` : (num(p.listPrice) ? tl0(p.listPrice) : '<span class="muted">fiyat yok</span>')}</td>
      <td class="r">${pr === null ? '' : money(pr, true) + `<div class="muted">${pct(margin(p))}${isSold(p) ? '' : ' beklenen'}</div>`}</td>
      <td class="r"><span class="age ${ageClass(d)}" title="${isSold(p) ? 'Kaç günde satıldı' : 'Kaç gündür stokta'}">${d}</span>${!isSold(p) && d > aging ? '<div class="muted" style="color:#c0392b">uzun bekliyor</div>' : ''}</td>
      <td>${badge(p.status)}${p.status === 'rezerve' && p.reservedFor ? `<div class="muted">${esc(p.reservedFor)}</div>` : ''}${isSold(p) && p.buyerName ? `<div class="muted">${esc(p.buyerName)}</div>` : ''}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="8" class="empty">${phones.length ? 'Bu filtreye uygun cihaz yok.' : 'Stokta henüz telefon yok. "+ Telefon Ekle" ile başlayın.'}</td></tr>`;
  document.querySelectorAll('#rows tr[data-id]').forEach(tr => tr.onclick = () => openForm(tr.dataset.id));
}

/* ---------- Form ---------- */
const form = $('#phForm');
form.kind.innerHTML = Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
form.storage.innerHTML = '<option value="">—</option>' + STORAGES.map(s => `<option>${s}</option>`).join('');
form.ram.innerHTML = '<option value="">—</option>' + RAMS.map(s => `<option>${s}</option>`).join('');
form.payment.innerHTML = Object.entries(PAYMENTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('#extrasChecks').innerHTML = EXTRAS.map(a => `<label><input type="checkbox" value="${a}"> ${a}</label>`).join('');

function statusOptions(sold) {
  form.status.innerHTML = Object.entries(STATUSES).filter(([k]) => sold ? k === 'satildi' : k !== 'satildi')
    .map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  form.status.disabled = sold;
}

function toggleSections() {
  $('#usedBox').classList.toggle('hidden', form.kind.value === 'sifir');
  $('#reserveBox').classList.toggle('hidden', form.status.value !== 'rezerve');
  $('#tcBox').classList.toggle('hidden', form.sourceType.value === 'tedarikci');
  $('#tradeBox').classList.toggle('hidden', !form.hasTrade.checked);
}
form.kind.onchange = form.status.onchange = form.sourceType.onchange = form.hasTrade.onchange = () => { toggleSections(); calc(); };
form.brand.oninput = updateModelList;

// Ödeme şekline göre komisyon oranını ve kartla ödenen tutarı otomatik doldur.
function autoCommission(from) {
  const pay = form.payment.value;
  if (from === 'payment') {
    form.commissionRate.value = pay === 'kart' ? settings.cardRate : pay === 'taksit' ? settings.installmentRate : pay === 'karma' ? settings.cardRate : '';
    const toPay = num(form.salePrice.value) - (form.hasTrade.checked ? num(form.tradeValue.value) : 0);
    form.cardAmount.value = ['kart', 'taksit'].includes(pay) ? Math.max(0, toPay) : '';
  } else if (from === 'price' && ['kart', 'taksit'].includes(pay)) {
    form.cardAmount.value = Math.max(0, num(form.salePrice.value) - (form.hasTrade.checked ? num(form.tradeValue.value) : 0));
  }
  const c = num(form.cardAmount.value) * num(form.commissionRate.value) / 100;
  form.commission.value = c ? Math.round(c * 100) / 100 : '';
}
form.payment.onchange = () => { autoCommission('payment'); calc(); };
form.salePrice.oninput = form.tradeValue.oninput = () => { autoCommission('price'); calc(); };
form.commissionRate.oninput = form.cardAmount.oninput = () => { autoCommission(); calc(); };
['buyPrice', 'listPrice', 'minPrice', 'buyDate', 'saleDate', 'commission'].forEach(n => form[n].addEventListener('input', calc));

function readForm() {
  const d = {};
  TEXT_FIELDS.forEach(f => d[f] = form[f].value.trim());
  NUM_FIELDS.forEach(f => d[f] = form[f].value === '' ? null : num(form[f].value));
  d.extras = [...document.querySelectorAll('#extrasChecks input:checked')].map(c => c.value);
  d.expenses = expenses;
  if (saleMode) {
    SALE_TEXT.forEach(f => d[f] = form[f].value.trim());
    SALE_NUM.forEach(f => d[f] = form[f].value === '' ? null : num(form[f].value));
    d.hasTrade = form.hasTrade.checked;
  }
  return d;
}

function calc() {
  const p = readForm();
  if (saleMode) p.status = 'satildi';
  const c = cost(p), d = daysHeld(p);
  const items = [
    ['Alış', tl0(p.buyPrice)],
    ['Masraflar', tl0(expTotal(p))],
    ['Toplam maliyet', `<b>${tl0(c)}</b>`],
  ];
  if (saleMode) {
    const pr = num(p.salePrice) ? netSale(p) - c : null;
    items.push(['Satış fiyatı', tl0(p.salePrice)], ['Komisyon', tl0(p.commission)],
      ['Net kâr', pr === null ? '—' : money(pr, true) + ` <small>${pct(c ? pr / c * 100 : null)}</small>`], ['Satış süresi', d + ' gün']);
  } else {
    const pr = num(p.listPrice) ? num(p.listPrice) - c : null;
    items.push(['Etiket fiyatı', num(p.listPrice) ? tl0(p.listPrice) : '—'],
      ['Beklenen kâr', pr === null ? '—' : money(pr, true) + ` <small>${pct(c ? pr / c * 100 : null)}</small>`],
      ['Stokta', `<span class="age ${ageClass(d)}">${d} gün</span>`]);
  }
  $('#calcBox').innerHTML = items.map(([l, n]) => `<div><div class="l">${l}</div><div class="n">${n}</div></div>`).join('');

  const hints = [];
  if (c && num(settings.targetMargin)) hints.push(`%${settings.targetMargin} hedef kâr için önerilen fiyat: <b>${tl0(Math.ceil(c * (1 + num(settings.targetMargin) / 100) / 50) * 50)}</b>`);
  if (num(p.listPrice) && num(p.listPrice) < c) hints.push('<span class="neg">Etiket fiyatı maliyetin altında!</span>');
  if (num(p.minPrice) && num(p.minPrice) < c) hints.push(`<span class="neg">En düşük fiyatta ${tl0(c - num(p.minPrice))} zarar edersiniz.</span>`);
  else if (num(p.minPrice)) hints.push(`En düşük fiyatta kâr: ${tl0(num(p.minPrice) - c)}`);
  $('#priceHint').innerHTML = hints.join(' &nbsp;·&nbsp; ');

  if (saleMode) {
    const trade = p.hasTrade ? num(p.tradeValue) : 0;
    const sh = [`Müşteriden alınacak: <b>${tl0(num(p.salePrice) - trade)}</b>${trade ? ` (takas ${tl0(trade)} düşüldü)` : ''}`];
    if (num(p.salePrice) && num(p.minPrice) && num(p.salePrice) < num(p.minPrice)) sh.push('<span class="neg">En düşük satış fiyatının altında!</span>');
    $('#saleHint').innerHTML = sh.join(' &nbsp;·&nbsp; ');
  }
}

function renderExpenses() {
  $('#expRows').innerHTML = expenses.length ? expenses.map((e, i) => `<tr>
      <td>${esc(e.desc)}</td><td class="r">${tl(e.amount)}</td><td class="muted">${fmtDate(e.date)}</td>
      <td class="r"><button type="button" class="btn secondary" data-del="${i}" style="padding:4px 10px">Sil</button></td></tr>`).join('')
    : '<tr><td class="muted" colspan="4">Masraf yok.</td></tr>';
  document.querySelectorAll('#expRows [data-del]').forEach(b => b.onclick = () => { expenses.splice(+b.dataset.del, 1); renderExpenses(); calc(); });
}
$('#btnAddExp').onclick = () => {
  const desc = $('#expDesc').value.trim(), amount = num($('#expAmount').value);
  if (!desc || !amount) return alert('Masraf için açıklama ve tutar girin.');
  expenses = [...expenses, { desc, amount, date: today() }];
  $('#expDesc').value = ''; $('#expAmount').value = '';
  renderExpenses(); calc();
};

function setSaleMode(on, p) {
  saleMode = on;
  $('#saleBox').classList.toggle('hidden', !on);
  const sold = p && isSold(p);
  $('#btnSell').classList.toggle('hidden', on || !p);
  $('#btnCompleteSale').classList.toggle('hidden', !on || sold);
  $('#btnSaleDoc').classList.toggle('hidden', !sold);
  $('#btnUndoSale').classList.toggle('hidden', !sold);
  $('#btnLabel').classList.toggle('hidden', sold);
}

function openForm(id, prefill) {
  editingId = id || null;
  form.reset();
  const p = id ? phones.find(x => x.id === id) : null;
  const src = p || prefill || {};
  statusOptions(p && isSold(p));
  $('#formTitle').textContent = p ? `${p.no} — ${devName(p)}` : (prefill ? 'Takas Cihazını Stoğa Ekle' : 'Yeni Telefon');
  form.no.value = p ? p.no : '(kaydedince verilecek)';
  TEXT_FIELDS.concat(NUM_FIELDS, SALE_TEXT, SALE_NUM).forEach(f => { if (src[f] !== undefined && src[f] !== null) form[f].value = src[f]; });
  form.hasTrade.checked = !!src.hasTrade;
  if (!p) {
    if (!src.kind) form.kind.value = 'ikinciel';
    form.status.value = 'stokta';
    if (!src.buyDate) form.buyDate.value = today();
    if (!src.imeiReg) form.imeiReg.value = 'kayitli';
  }
  const ex = src.extras || [];
  document.querySelectorAll('#extrasChecks input').forEach(c => c.checked = ex.includes(c.value));
  expenses = (src.expenses || []).slice();
  renderExpenses();
  setSaleMode(!!(p && isSold(p)), p);
  $('#btnDelete').classList.toggle('hidden', !p);
  $('#historyBox').classList.toggle('hidden', !p);
  $('#history').innerHTML = p ? (p.history || []).slice().reverse()
    .map(h => `<li>${esc(h.at)} — ${esc(h.text)}${h.by ? ` <span class="muted">(${esc(h.by)})</span>` : ''}</li>`).join('') : '';
  updateModelList();
  toggleSections();
  calc();
  show('form');
}

$('#btnSell').onclick = () => {
  const p = phones.find(x => x.id === editingId);
  if (!p) return;
  setSaleMode(true, p);
  form.saleDate.value = today();
  form.salePrice.value = num(form.listPrice.value) || '';
  form.payment.value = 'nakit';
  autoCommission('payment');
  if (p.status === 'rezerve') { form.buyerName.value = p.reservedFor || ''; form.buyerPhone.value = p.reservedPhone || ''; }
  if (form.kind.value !== 'sifir') form.saleWarranty.value = settings.defaultWarranty || '';
  toggleSections(); calc();
  $('#saleBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
  form.salePrice.focus();
};

async function checkImeis(d) {
  for (const k of ['imei1', 'imei2']) {
    const v = (d[k] || '').replace(/\s/g, '');
    if (!v) continue;
    if (!luhnOk(v) && !confirm(`${k === 'imei1' ? 'IMEI 1' : 'IMEI 2'} (${v}) geçerli bir IMEI'ye benzemiyor (15 hane olmalı). Yine de kaydedilsin mi?`)) return false;
    const dup = phones.find(x => x.id !== editingId && ON_HAND.includes(x.status) && [x.imei1, x.imei2].includes(v));
    if (dup && !confirm(`Bu IMEI zaten stokta kayıtlı: ${dup.no} — ${devName(dup)}. Yine de kaydedilsin mi?`)) return false;
  }
  return true;
}

function changes(old, d) {
  const out = [];
  if (old.status !== d.status && d.status) out.push(`Durum: ${STATUSES[old.status]?.label} → ${STATUSES[d.status]?.label}${d.status === 'rezerve' && d.reservedFor ? ' (' + d.reservedFor + ')' : ''}`);
  if (num(old.listPrice) !== num(d.listPrice)) out.push(`Satış fiyatı: ${tl0(old.listPrice)} → ${tl0(d.listPrice)}`);
  if (num(old.buyPrice) !== num(d.buyPrice)) out.push(`Alış fiyatı: ${tl0(old.buyPrice)} → ${tl0(d.buyPrice)}`);
  if (expTotal(old) !== expTotal(d)) out.push(`Masraflar: ${tl0(expTotal(old))} → ${tl0(expTotal(d))}`);
  return out;
}

// Kaydeder; yeni kayıtsa stok numarası sunucuda sırayla verilir (aynı anda iki kişi eklese de çakışmaz).
async function save(extra = {}, historyText) {
  if (!form.reportValidity()) return null;
  const d = { ...readForm(), ...extra, updatedAt: Date.now(), updatedBy: who() };
  if (!(await checkImeis(d))) return null;
  try {
    if (editingId) {
      const old = phones.find(x => x.id === editingId);
      if (old && isSold(old) && !extra.status) d.status = 'satildi';
      const notes = historyText ? [historyText] : changes(old || {}, d);
      if (notes.length) d.history = arrayUnion(...notes.map(text => ({ at: nowStr(), by: who(), text })));
      await updateDoc(doc(phonesCol, editingId), d);
      toast('Kaydedildi');
      return { ...old, ...d, history: old?.history, id: editingId };
    }
    const ref = doc(phonesCol);
    const rec = await runTransaction(fs, async tx => {
      const c = await tx.get(counterDoc);
      const n = (c.data()?.value || 0) + 1;
      const r = { ...d, no: settings.prefix + String(n).padStart(4, '0'), createdAt: Date.now(), createdBy: who(),
        history: [{ at: nowStr(), by: who(), text: historyText || `Stoğa eklendi — alış ${tl0(d.buyPrice)}` }] };
      tx.set(counterDoc, { value: n });
      tx.set(ref, r);
      return r;
    });
    editingId = ref.id;
    toast(`Kaydedildi: ${rec.no}`);
    return { ...rec, id: ref.id };
  } catch (e) {
    if (!editingId && (e.code === 'unavailable' || e.code === 'failed-precondition'))
      alert('Yeni kayıt için internet bağlantısı gerekiyor (stok numarası sunucudan alınır).');
    else fail(e);
    return null;
  }
}

let busy = false;
const guarded = fn => async (...a) => { if (busy) return; busy = true; try { await fn(...a); } finally { busy = false; } };

form.onsubmit = e => { e.preventDefault(); guarded(async () => { if (await save()) show('list'); })(); };

$('#btnCompleteSale').onclick = guarded(async () => {
  if (!num(form.salePrice.value) || !form.saleDate.value) return alert('Satış tarihi ve satış fiyatını girin.');
  if (form.hasTrade.checked && !num(form.tradeValue.value)) return alert('Takas değerini girin veya takas işaretini kaldırın.');
  const min = num(form.minPrice.value), sp = num(form.salePrice.value);
  if (min && sp < min && !confirm(`Satış fiyatı (${tl0(sp)}) en düşük fiyatın (${tl0(min)}) altında. Devam edilsin mi?`)) return;
  const p0 = readForm();
  const pr = netSale(p0) - cost(p0);
  const r = await save({ status: 'satildi' }, `Satıldı — ${tl0(sp)}${p0.buyerName ? ', ' + p0.buyerName : ''} (net kâr ${tl0(pr)})`);
  if (!r) return;
  if (r.hasTrade && num(r.tradeValue) && confirm('Takas alınan cihaz stoğa eklensin mi?')) {
    openForm(null, {
      kind: 'ikinciel', brand: r.tradeBrand, model: r.tradeModel, imei1: r.tradeImei, buyPrice: r.tradeValue, buyDate: r.saleDate,
      sourceType: 'takas', sourceName: r.buyerName, sourcePhone: r.buyerPhone, buyNote: `${r.no} (${devName(r)}) satışında takas alındı`,
    });
    return;
  }
  openForm(r.id);
  if (confirm('Satış belgesi yazdırılsın mı?')) printSaleDoc(phones.find(x => x.id === r.id) || r);
});

$('#btnUndoSale').onclick = guarded(async () => {
  const p = phones.find(x => x.id === editingId);
  if (!p || !confirm(`${p.no} satışı geri alınsın mı? Cihaz tekrar "Satışta" durumuna döner, satış bilgileri geçmişe yazılır.`)) return;
  const clear = {};
  SALE_TEXT.concat(SALE_NUM).forEach(f => clear[f] = null);
  clear.hasTrade = false;
  try {
    await updateDoc(doc(phonesCol, p.id), { ...clear, status: 'stokta', updatedAt: Date.now(), updatedBy: who(),
      history: arrayUnion({ at: nowStr(), by: who(), text: `Satış geri alındı (iade) — önceki satış: ${fmtDate(p.saleDate)}, ${tl0(p.salePrice)}${p.buyerName ? ', ' + p.buyerName : ''}` }) });
    toast('Satış geri alındı');
    setTimeout(() => openForm(p.id), 300);
  } catch (e) { fail(e); }
});

$('#btnDelete').onclick = () => {
  const p = phones.find(x => x.id === editingId);
  if (!p) return;
  const msg = isSold(p) ? `${p.no} SATILMIŞ bir cihaz. Silerseniz raporlardan da çıkar. Silmek istediğinize emin misiniz?` : `${p.no} — ${devName(p)} silinsin mi? Bu işlem geri alınamaz.`;
  if (confirm(msg)) deleteDoc(doc(phonesCol, p.id)).then(() => { toast('Silindi'); show('list'); }, fail);
};

$('#btnLabel').onclick = guarded(async () => { const r = await save(); if (r) { openForm(r.id); printLabels([r]); } });
$('#btnSaleDoc').onclick = guarded(async () => { const r = await save(); if (r) printSaleDoc(r); });

/* ---------- Yazdırma ---------- */
function labelHtml(p) {
  const spec = [p.storage, p.ram ? p.ram + ' RAM' : '', p.color].filter(Boolean).join(' · ');
  const cond = [KINDS[p.kind], p.grade ? 'Sınıf ' + p.grade : '', num(p.battery) ? 'Pil %' + num(p.battery) : ''].filter(Boolean).join(' · ');
  return `<div class="label">
    <div class="lb-brand" lang="en">${esc(p.brand)}</div>
    <div class="lb-model">${esc(p.model)}</div>
    <div class="lb-spec">${esc(spec)}</div>
    <div>${esc(cond)}</div>
    <div>${esc(WARRANTY[p.warranty] || '')}${p.warrantyEnd ? ' — ' + fmtDate(p.warrantyEnd) + "'e kadar" : ''}</div>
    <div class="lb-price">${num(p.listPrice) ? tl0(p.listPrice) : ''}</div>
    <div class="lb-foot"><span>${esc(shop.shopName || '')}</span><span>${esc(p.no)}</span></div>
  </div>`;
}
function printLabels(list) {
  $('#print-area').innerHTML = list.map(labelHtml).join('');
  window.print();
}

function printSaleDoc(p) {
  const trade = p.hasTrade ? num(p.tradeValue) : 0;
  const one = copy => `
    <div class="slip">
      <div class="top">
        <div><div class="shop">${esc(shop.shopName || '')}</div><div>${esc(shop.shopAddress || '')}</div><div>${esc(shop.shopPhone || '')}</div></div>
        <div class="no">SATIŞ BELGESİ<br>${esc(p.no)}<div class="copy">${copy}</div></div>
      </div>
      <table>
        <tr><td>Tarih</td><td>${fmtDate(p.saleDate)}</td></tr>
        <tr><td>Alıcı</td><td>${esc(p.buyerName || '-')}${p.buyerPhone ? ' — ' + esc(p.buyerPhone) : ''}</td></tr>
        <tr><td>Cihaz</td><td>${esc(devName(p))} ${esc(devSpec(p))} (${KINDS[p.kind] || ''}${p.grade ? ', sınıf ' + esc(p.grade) : ''})</td></tr>
        ${p.imei1 ? `<tr><td>IMEI</td><td>${esc(p.imei1)}${p.imei2 ? ' / ' + esc(p.imei2) : ''}</td></tr>` : ''}
        ${p.serial ? `<tr><td>Seri No</td><td>${esc(p.serial)}</td></tr>` : ''}
        ${num(p.battery) ? `<tr><td>Pil Sağlığı</td><td>%${num(p.battery)}</td></tr>` : ''}
        ${(p.extras || []).length ? `<tr><td>Yanında</td><td>${esc(p.extras.join(', '))}</td></tr>` : ''}
        <tr><td>Garanti</td><td>${esc(WARRANTY[p.warranty] || '')}${p.warrantyEnd ? ' (' + fmtDate(p.warrantyEnd) + "'e kadar)" : ''}${p.saleWarranty ? ' — Dükkan garantisi: ' + esc(p.saleWarranty) : ''}</td></tr>
        <tr><td>Satış Fiyatı</td><td><b>${tl(p.salePrice)}</b></td></tr>
        ${trade ? `<tr><td>Takas</td><td>${esc([p.tradeBrand, p.tradeModel].filter(Boolean).join(' '))}${p.tradeImei ? ' (IMEI ' + esc(p.tradeImei) + ')' : ''} — ${tl(trade)}</td></tr>
          <tr><td>Ödenen</td><td><b>${tl(num(p.salePrice) - trade)}</b></td></tr>` : ''}
        <tr><td>Ödeme</td><td>${esc(PAYMENTS[p.payment] || '')}</td></tr>
      </table>
      <div class="terms">${esc(settings.saleTerms)}</div>
      <div class="sign"><div>Satan</div><div>Alan</div></div>
    </div>`;
  $('#print-area').innerHTML = one('Müşteri Nüshası') + '<div class="cut">✂ - - - - - - - - - - - - - - - - - - - - - - -</div>' + one('Dükkan Nüshası');
  window.print();
}

/* ---------- Raporlar ---------- */
$('#rPeriod').onchange = () => {
  const custom = $('#rPeriod').value === 'custom';
  $('#rFrom').classList.toggle('hidden', !custom); $('#rTo').classList.toggle('hidden', !custom);
  if (custom && !$('#rFrom').value) { $('#rFrom').value = today().slice(0, 8) + '01'; $('#rTo').value = today(); }
  renderReports();
};
$('#rFrom').onchange = $('#rTo').onchange = renderReports;

function period() {
  const t = today(), y = +t.slice(0, 4), m = +t.slice(5, 7);
  const pad = n => String(n).padStart(2, '0');
  switch ($('#rPeriod').value) {
    case 'thisMonth': return [t.slice(0, 8) + '01', t];
    case 'lastMonth': { const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1; return [`${ly}-${pad(lm)}-01`, `${ly}-${pad(lm)}-${pad(new Date(ly, lm, 0).getDate())}`]; }
    case 'last30': { const d = new Date(Date.parse(t) - 29 * 86400000); return [d.toISOString().slice(0, 10), t]; }
    case 'thisYear': return [`${y}-01-01`, t];
    case 'custom': return [$('#rFrom').value || '0000', $('#rTo').value || '9999'];
    default: return ['0000', '9999'];
  }
}

function sumUp(list) {
  const revenue = list.reduce((a, p) => a + num(p.salePrice), 0);
  const c = list.reduce((a, p) => a + cost(p), 0);
  const comm = list.reduce((a, p) => a + num(p.commission), 0);
  const pr = revenue - comm - c;
  const avgDays = list.length ? Math.round(list.reduce((a, p) => a + daysHeld(p), 0) / list.length) : 0;
  return { n: list.length, revenue, cost: c, comm, profit: pr, avg: list.length ? pr / list.length : 0, margin: c ? pr / c * 100 : null, avgDays };
}

function groupTable(el, list, keyFn, labelFn) {
  const groups = {};
  list.forEach(p => (groups[keyFn(p)] = groups[keyFn(p)] || []).push(p));
  const rows = Object.entries(groups).map(([k, l]) => [labelFn(k), sumUp(l)]).sort((a, b) => b[1].profit - a[1].profit);
  const tot = sumUp(list);
  $(el).innerHTML = `<thead><tr><th></th><th class="r">Adet</th><th class="r">Ciro</th><th class="r">Net Kâr</th><th class="r">Kâr %</th><th class="r">Ort. Gün</th></tr></thead>
    <tbody>${rows.map(([l, s]) => `<tr><td>${esc(l)}</td><td class="r">${s.n}</td><td class="r">${tl0(s.revenue)}</td><td class="r">${money(s.profit, true)}</td><td class="r">${pct(s.margin)}</td><td class="r">${s.avgDays}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">Bu dönemde satış yok.</td></tr>'}</tbody>
    ${rows.length > 1 ? `<tfoot><tr><td>Toplam</td><td class="r">${tot.n}</td><td class="r">${tl0(tot.revenue)}</td><td class="r">${money(tot.profit, true)}</td><td class="r">${pct(tot.margin)}</td><td class="r">${tot.avgDays}</td></tr></tfoot>` : ''}`;
}

function soldIn([from, to]) { return phones.filter(p => isSold(p) && p.saleDate >= from && p.saleDate <= to); }

function renderReports() {
  const range = period();
  const sold = soldIn(range).sort((a, b) => (b.saleDate || '').localeCompare(a.saleDate || ''));
  const s = sumUp(sold);
  const bought = phones.filter(p => p.buyDate >= range[0] && p.buyDate <= range[1]);
  const cards = [
    { n: s.n, l: 'Satılan cihaz' },
    { n: tl0(s.revenue), l: 'Ciro (satış toplamı)' },
    { n: tl0(s.cost), l: 'Satılanların maliyeti' },
    { n: tl0(s.comm), l: 'POS komisyonu' },
    { n: tl0(s.profit), l: 'Net kâr', cls: s.profit >= 0 ? 'good' : 'warn' },
    { n: pct(s.margin) || '—', l: 'Kâr oranı (maliyete göre)' },
    { n: tl0(s.avg), l: 'Cihaz başına ort. kâr' },
    { n: s.avgDays + ' gün', l: 'Ortalama satış süresi' },
    { n: bought.length, l: `Alınan cihaz (${tl0(bought.reduce((a, p) => a + num(p.buyPrice), 0))})` },
  ];
  $('#rStats').innerHTML = cards.map(c => `<div class="stat ${c.cls || ''}" style="cursor:default"><div class="n">${c.n}</div><div class="l">${c.l}</div></div>`).join('');
  groupTable('#rByKind', sold, p => p.kind || '', k => KINDS[k] || '—');
  groupTable('#rByBrand', sold, p => p.brand || '—', k => k);

  // Yaşlandırma
  const hand = phones.filter(p => ON_HAND.includes(p.status));
  const buckets = [['0–30 gün', 0, 30], ['31–60 gün', 31, 60], ['61–90 gün', 61, 90], ['90+ gün', 91, 99999]];
  $('#rAging').innerHTML = `<thead><tr><th></th><th class="r">Adet</th><th class="r">Maliyet</th><th class="r">Etiket Değeri</th><th class="r">Beklenen Kâr</th></tr></thead><tbody>` +
    buckets.map(([l, a, b], i) => {
      const g = hand.filter(p => { const d = daysHeld(p); return d >= a && d <= b; });
      const pr = g.filter(p => num(p.listPrice)).reduce((x, p) => x + profit(p), 0);
      return `<tr class="click" data-age="${a}-${b}"><td><span class="age a${i + 1}">${l}</span></td><td class="r">${g.length}</td><td class="r">${tl0(g.reduce((x, p) => x + cost(p), 0))}</td>
        <td class="r">${tl0(g.reduce((x, p) => x + num(p.listPrice), 0))}</td><td class="r">${money(pr, true)}</td></tr>`;
    }).join('') + `</tbody><tfoot><tr><td>Toplam</td><td class="r">${hand.length}</td><td class="r">${tl0(hand.reduce((x, p) => x + cost(p), 0))}</td>
      <td class="r">${tl0(hand.reduce((x, p) => x + num(p.listPrice), 0))}</td><td class="r">${money(hand.filter(p => num(p.listPrice)).reduce((x, p) => x + profit(p), 0), true)}</td></tr></tfoot>`;
  document.querySelectorAll('#rAging tr[data-age]').forEach(tr => tr.onclick = () => { show('list'); setFilter({ fStatus: 'elde', fAge: tr.dataset.age, fSort: 'old' }); });

  // Son 12 ay
  const months = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
  const mName = k => new Date(+k.slice(0, 4), +k.slice(5) - 1, 1).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
  $('#rMonthly').innerHTML = `<thead><tr><th>Ay</th><th class="r">Satılan</th><th class="r">Ciro</th><th class="r">Net Kâr</th><th class="r">Kâr %</th><th class="r">Alınan</th><th class="r">Alış Tutarı</th></tr></thead><tbody>` +
    months.slice().reverse().map(k => {
      const ms = sumUp(phones.filter(p => isSold(p) && (p.saleDate || '').startsWith(k)));
      const mb = phones.filter(p => (p.buyDate || '').startsWith(k));
      return `<tr><td>${mName(k)}</td><td class="r">${ms.n}</td><td class="r">${tl0(ms.revenue)}</td><td class="r">${money(ms.profit, true)}</td><td class="r">${pct(ms.margin)}</td>
        <td class="r">${mb.length}</td><td class="r">${tl0(mb.reduce((a, p) => a + num(p.buyPrice), 0))}</td></tr>`;
    }).join('') + '</tbody>';

  // Satış listesi
  $('#rSales').innerHTML = `<thead><tr><th>Tarih</th><th>Stok No</th><th>Cihaz</th><th>Alıcı</th><th>Ödeme</th><th class="r">Satış</th><th class="r">Maliyet</th><th class="r">Net Kâr</th><th class="r">Gün</th></tr></thead><tbody>` +
    (sold.map(p => `<tr class="click" data-id="${esc(p.id)}"><td>${fmtDate(p.saleDate)}</td><td>${esc(p.no)}</td><td>${esc(devName(p))} <span class="muted">${esc(p.storage || '')}</span></td>
      <td>${esc(p.buyerName || '')}</td><td>${esc(PAYMENTS[p.payment] || '')}${p.hasTrade && num(p.tradeValue) ? ' + takas' : ''}</td><td class="r">${tl0(p.salePrice)}</td><td class="r">${tl0(cost(p))}</td>
      <td class="r">${money(profit(p), true)}</td><td class="r">${daysHeld(p)}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Bu dönemde satış yok.</td></tr>') + '</tbody>';
  document.querySelectorAll('#rSales tr[data-id]').forEach(tr => tr.onclick = () => openForm(tr.dataset.id));
}

const STOCK_COLS = [
  ['no', 'Stok No'], ['kind', 'Tür', p => KINDS[p.kind]], ['brand', 'Marka'], ['model', 'Model'], ['storage', 'Hafıza'], ['ram', 'RAM'], ['color', 'Renk'],
  ['imei1', 'IMEI 1'], ['imei2', 'IMEI 2'], ['grade', 'Sınıf'], ['battery', 'Pil %'], ['status', 'Durum', p => STATUSES[p.status]?.label],
  ['buyDate', 'Alış Tarihi'], ['sourceName', 'Kimden'], ['buyPrice', 'Alış'], ['exp', 'Masraf', expTotal], ['cost', 'Maliyet', cost],
  ['listPrice', 'Etiket Fiyatı'], ['days', 'Gün', daysHeld],
];
const SALE_COLS = STOCK_COLS.concat([
  ['saleDate', 'Satış Tarihi'], ['salePrice', 'Satış Fiyatı'], ['payment', 'Ödeme', p => PAYMENTS[p.payment]], ['commission', 'Komisyon'],
  ['tradeValue', 'Takas Değeri'], ['buyerName', 'Alıcı'], ['buyerPhone', 'Alıcı Tel'], ['profit', 'Net Kâr', profit],
]);
$('#btnCsvStock').onclick = () => download(`stok-${today()}.csv`, csv(phones.filter(p => ON_HAND.includes(p.status)), STOCK_COLS), 'text/csv;charset=utf-8');
$('#btnCsvSales').onclick = () => download(`satislar-${today()}.csv`, csv(soldIn(period()), SALE_COLS), 'text/csv;charset=utf-8');
$('#btnBackup').onclick = () => download(`stok-yedek-${today()}.json`, JSON.stringify({ phones, settings }, null, 2), 'application/json');

/* ---------- Ayarlar ---------- */
const setForm = $('#setForm');
function fillSettings() { Object.keys(DEFAULT_SETTINGS).forEach(k => setForm[k].value = settings[k] ?? ''); }
setForm.onsubmit = e => {
  e.preventDefault();
  const s = {};
  Object.keys(DEFAULT_SETTINGS).forEach(k => s[k] = typeof DEFAULT_SETTINGS[k] === 'number' ? num(setForm[k].value) : setForm[k].value);
  setDoc(stockSettingsDoc, s).then(() => toast('Ayarlar kaydedildi'), fail);
};

// Listedeki (satılmamış) cihazların fiyat etiketlerini toplu yazdır
$('#btnLabels').onclick = () => {
  const l = filtered().filter(p => !isSold(p));
  if (!l.length) return alert('Listede etiket basılacak cihaz yok.');
  if (confirm(`${l.length} cihazın fiyat etiketi yazdırılsın mı?`)) printLabels(l);
};
