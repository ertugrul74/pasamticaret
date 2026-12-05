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
  stokta:  { label: 'Satışta',  color: '#18a865' },
  rezerve: { label: 'Rezerve',  color: '#f08c00' },
  tamirde: { label: 'Tamirde',  color: '#9b5cf6' },
  satildi: { label: 'Satıldı',  color: '#3b82f6' },
  iade:    { label: 'İade edildi', color: '#8a90a8' },
};
const ON_HAND = ['stokta', 'rezerve', 'tamirde'];
const PAYMENTS = { nakit: 'Nakit', kart: 'Kart (tek çekim)', taksit: 'Kart (taksitli)', havale: 'Havale / EFT', karma: 'Nakit + kart' };
const WARRANTY = { yok: 'Garantisiz', resmi: 'Resmi distribütör garantili', ithalatci: 'İthalatçı garantili', apple: 'Apple garantili', dukkan: 'Dükkan garantili' };
const EXTRAS = ['Kutu', 'Fatura', 'Şarj aleti', 'Kablo', 'Kulaklık', 'Kılıf'];
const STORAGES = ['32 GB', '64 GB', '128 GB', '256 GB', '512 GB', '1 TB', '2 TB'];
const RAMS = ['2 GB', '3 GB', '4 GB', '6 GB', '8 GB', '12 GB', '16 GB'];
const BRAND_COLORS = {
  apple: '#1d1d1f', samsung: '#1f4fd1', xiaomi: '#ff6a13', redmi: '#ff6a13', poco: '#f2b600', huawei: '#d7192c', honor: '#0aa3e8',
  oppo: '#11895a', realme: '#e6b400', vivo: '#4157ff', tecno: '#0066ff', infinix: '#2f3542', reeder: '#e2231a', 'general mobile': '#0d9488',
  google: '#4285f4', oneplus: '#eb0028', nothing: '#3a3a3a', motorola: '#5c6bc0', tcl: '#e4002b',
};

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
let fStatus = 'elde';
let fAge = null;
let rPeriod = 'thisMonth';

/* ================= Hesaplamalar ================= */
const days = (a, b) => (a && b) ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86400000)) : 0;
const expTotal = p => (p.expenses || []).reduce((a, e) => a + num(e.amount), 0);
const cost = p => num(p.buyPrice) + expTotal(p);
const isSold = p => p.status === 'satildi';
const daysHeld = p => days(p.buyDate, isSold(p) ? p.saleDate : today());
const netSale = p => num(p.salePrice) - num(p.commission);
const profit = p => isSold(p) ? netSale(p) - cost(p) : (num(p.listPrice) ? num(p.listPrice) - cost(p) : null);
const margin = p => { const pr = profit(p), c = cost(p); return pr === null || !c ? null : pr / c * 100; };
const pct = v => v === null || v === undefined || !isFinite(v) ? '' : '%' + v.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
const ageClass = d => d <= 30 ? 'a1' : d <= 60 ? 'a2' : d <= 90 ? 'a3' : 'a4';
const devName = p => [p.brand, p.model].filter(Boolean).join(' ');
const devSpec = p => [p.storage, p.ram ? p.ram + ' RAM' : '', p.color].filter(Boolean).join(' · ');
const stDot = s => { const st = STATUSES[s] || STATUSES.stokta; return `<span class="st" style="--c:${st.color}">${esc(st.label)}</span>`; };
const signed = v => `<span class="${v >= 0 ? 'pos' : 'neg'}">${v > 0 ? '+' : ''}${tl0(v)}</span>`;
function brandColor(b) {
  const k = (b || '').toLocaleLowerCase('tr').trim();
  if (BRAND_COLORS[k]) return BRAND_COLORS[k];
  let h = 0; for (const c of k) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 48%)`;
}
const avatar = p => `<div class="dev-av" style="background:${brandColor(p.brand)}">${esc((p.brand || '?').trim()[0]?.toLocaleUpperCase('tr') || '?')}</div>`;

function luhnOk(imei) {
  if (!/^\d{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) { let d = +imei[i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}

/* ================= Tema ================= */
function applyThemeIcon() { $('#btnTheme use').setAttribute('href', document.documentElement.dataset.theme === 'dark' ? '#i-sun' : '#i-moon'); }
$('#btnTheme').onclick = () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t; localStorage.setItem('theme', t); applyThemeIcon();
};
applyThemeIcon();

/* ================= Oturum ================= */
setupAuth(user => {
  $('#userInitial').textContent = (user.email || '?')[0];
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
    $('#shopTitle').textContent = shop.shopName || 'Telefon Stok';
  }, fail));
}, () => {
  unsubs.forEach(u => u()); unsubs = [];
  phones = [];
  ['list', 'form', 'reports', 'settings'].forEach(v => $('#view-' + v).classList.add('hidden'));
});

/* ================= Görünümler ================= */
function show(view) {
  ['list', 'form', 'reports', 'settings'].forEach(v => $('#view-' + v).classList.toggle('hidden', v !== view));
  document.querySelectorAll('.nav button[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view || (view === 'form' && b.dataset.view === 'list')));
  if (view === 'list') renderList();
  if (view === 'reports') renderReports();
  if (view === 'settings') fillSettings();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.nav button[data-view]').forEach(b => b.onclick = () => show(b.dataset.view));
$('#btnNew').onclick = () => openForm();
$('#btnCancel').onclick = () => show('list');

function segBind(el, onPick) {
  el.querySelectorAll('button').forEach(b => b.onclick = () => { setSeg(el, b.dataset.v); onPick(b.dataset.v); });
}
function setSeg(el, v) { el.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); }

/* ================= Stok listesi ================= */
$('#fKind').innerHTML += Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('#search').oninput = renderList;
$('#fKind').onchange = $('#fSort').onchange = renderList;
segBind($('#fStatusSeg'), v => { fStatus = v; fAge = null; renderList(); });

function refreshLists() {
  const suppliers = [...new Set(phones.filter(p => p.sourceType === 'tedarikci').map(p => p.sourceName).filter(Boolean))];
  $('#supplierList').innerHTML = suppliers.map(s => `<option>${esc(s)}</option>`).join('');
  updateModelList();
}
function updateModelList() {
  const brand = ($('#phForm').brand.value || '').toLocaleLowerCase('tr');
  const models = [...new Set(phones.filter(p => !brand || (p.brand || '').toLocaleLowerCase('tr') === brand).map(p => p.model).filter(Boolean))];
  $('#modelList').innerHTML = models.map(m => `<option>${esc(m)}</option>`).join('');
}

function kpi(c) {
  return `<div class="kpi ${c.hero ? 'hero' : ''}"><div class="ic ${c.ic}"><svg><use href="#${c.icon}"/></svg></div>
    <div class="v">${c.v}</div><div class="l">${c.l}</div>${c.s ? `<div class="s">${c.s}</div>` : ''}</div>`;
}

function renderStats() {
  const hand = phones.filter(p => ON_HAND.includes(p.status));
  const month = today().slice(0, 7);
  const soldM = phones.filter(p => isSold(p) && (p.saleDate || '').slice(0, 7) === month);
  const priced = hand.filter(p => num(p.listPrice));
  const sifir = hand.filter(p => p.kind === 'sifir').length;
  $('#stats').innerHTML = [
    { icon: 'i-phone', ic: 'c1', v: hand.length, l: 'Elimdeki cihaz', s: `${sifir} sıfır · ${hand.length - sifir} 2. el` },
    { icon: 'i-cash', ic: 'c2', v: tl0(hand.reduce((a, p) => a + cost(p), 0)), l: 'Stoğa bağlı para', s: `Etiket toplamı ${tl0(priced.reduce((a, p) => a + num(p.listPrice), 0))}` },
    { icon: 'i-trend', ic: 'c3', v: tl0(priced.reduce((a, p) => a + profit(p), 0)), l: 'Beklenen kâr', s: 'Hepsi etiket fiyatından satılırsa' },
    { icon: 'i-chart', ic: '', v: tl0(soldM.reduce((a, p) => a + profit(p), 0)), l: 'Bu ay net kâr', s: `${soldM.length} satış · ciro ${tl0(soldM.reduce((a, p) => a + num(p.salePrice), 0))}`, hero: true },
  ].map(kpi).join('');

  const lim = num(settings.agingDays);
  const old = hand.filter(p => daysHeld(p) > lim);
  $('#agingAlert').innerHTML = old.length && !fAge
    ? `<div class="alert"><svg><use href="#i-alert"/></svg>${old.length} cihaz ${lim} günden uzun süredir bekliyor (${tl0(old.reduce((a, p) => a + cost(p), 0))} bağlı)<button id="btnShowOld">Göster</button></div>` : '';
  if (old.length && !fAge) $('#btnShowOld').onclick = () => applyAgeFilter(lim + 1, 99999);
}
function applyAgeFilter(a, b) {
  fStatus = 'elde'; fAge = [a, b]; setSeg($('#fStatusSeg'), 'elde');
  $('#fSort').value = 'old'; $('#search').value = ''; $('#fKind').value = '';
  show('list');
}

function filtered() {
  const q = $('#search').value.trim().toLocaleLowerCase('tr');
  const kind = $('#fKind').value;
  const list = phones.filter(p => {
    if (fStatus === 'elde' ? !ON_HAND.includes(p.status) : (fStatus && p.status !== fStatus)) return false;
    if (kind && p.kind !== kind) return false;
    if (fAge) { const d = daysHeld(p); if (d < fAge[0] || d > fAge[1]) return false; }
    if (!q) return true;
    return [p.no, p.brand, p.model, p.storage, p.color, p.imei1, p.imei2, p.serial, p.sourceName, p.buyerName, p.reservedFor, p.location]
      .join(' ').toLocaleLowerCase('tr').includes(q);
  });
  const price = p => num(isSold(p) ? p.salePrice : p.listPrice);
  const sorters = {
    new: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    old: (a, b) => daysHeld(b) - daysHeld(a),
    profit: (a, b) => (profit(b) ?? -1e12) - (profit(a) ?? -1e12),
    priceDesc: (a, b) => price(b) - price(a),
    priceAsc: (a, b) => price(a) - price(b),
  };
  return list.sort(sorters[$('#fSort').value] || sorters.new);
}

function renderList() {
  renderStats();
  const list = filtered();
  const label = { elde: 'elinizde', rezerve: 'rezerve', satildi: 'satıldı', '': 'toplam' }[fStatus] || '';
  $('#listSub').innerHTML = `${list.length} cihaz ${label}` + (fAge ? ` · <b>${fAge[0]}+ gün bekleyenler</b> <a href="#" id="clrAge">filtreyi kaldır</a>` : '');
  if (fAge) $('#clrAge').onclick = e => { e.preventDefault(); fAge = null; renderList(); };

  $('#rows').innerHTML = list.length ? list.map(p => {
    const pr = profit(p), d = daysHeld(p), sold = isSold(p);
    const chips = [`<span class="chip ${p.kind}">${KINDS[p.kind] || ''}</span>`];
    if (p.grade) chips.push(`<span class="chip">${esc(p.grade)}</span>`);
    if (num(p.battery)) chips.push(`<span class="chip${num(p.battery) < 80 ? ' warn' : ''}">Pil %${num(p.battery)}</span>`);
    if (p.warranty && p.warranty !== 'yok') chips.push(`<span class="chip">Garantili</span>`);
    if (p.imeiReg === 'yurtdisi') chips.push(`<span class="chip warn">IMEI kayıtsız</span>`);
    const sub = p.status === 'rezerve' ? p.reservedFor : sold ? p.buyerName : p.location;
    return `<div class="item" data-id="${esc(p.id)}">
      ${avatar(p)}
      <div style="min-width:0">
        <div class="dev-name">${esc(devName(p))}</div>
        <div class="dev-meta">${esc([p.no, devSpec(p)].filter(Boolean).join(' · '))}</div>
        <div class="chips">${chips.join('')}</div>
      </div>
      <div>
        <div class="num-l">${sold ? 'Satış' : 'Fiyat'}</div>
        <div class="num-v">${sold ? tl0(p.salePrice) : (num(p.listPrice) ? tl0(p.listPrice) : '<span class="muted">—</span>')}</div>
        <div class="num-l" style="margin-top:2px">Maliyet ${tl0(cost(p))}</div>
      </div>
      <div>${pr === null ? '<span class="muted small">Fiyat girilmedi</span>'
        : `<span class="profit-pill ${pr >= 0 ? 'pos' : 'neg'}">${pr > 0 ? '+' : ''}${tl0(pr)}</span><div class="profit-sub">${pct(margin(p))} ${sold ? 'kâr' : 'beklenen'}</div>`}</div>
      <div class="days ${ageClass(d)}" title="${sold ? 'Kaç günde satıldı' : 'Kaç gündür stokta'}"><b>${d}</b><span>gün</span></div>
      <div style="min-width:0">${stDot(p.status)}${sub ? `<div class="st-sub">${esc(sub)}</div>` : ''}</div>
    </div>`;
  }).join('') : `<div class="empty"><div class="logo"><svg><use href="#i-phone"/></svg></div>${phones.length ? 'Bu filtreye uygun cihaz yok.' : 'Stokta henüz telefon yok.<br>Sağ üstteki <b>Telefon Ekle</b> ile başlayın.'}</div>`;
  document.querySelectorAll('#rows .item').forEach(el => el.onclick = () => openForm(el.dataset.id));
}

$('#btnLabels').onclick = () => {
  const l = filtered().filter(p => !isSold(p));
  if (!l.length) return alert('Listede etiket basılacak cihaz yok.');
  if (confirm(`${l.length} cihazın fiyat etiketi yazdırılsın mı?`)) printLabels(l);
};

/* ================= Telefon formu ================= */
const form = $('#phForm');
const dlg = $('#saleDlg');
form.storage.innerHTML = '<option value="">—</option>' + STORAGES.map(s => `<option>${s}</option>`).join('');
form.ram.innerHTML = '<option value="">—</option>' + RAMS.map(s => `<option>${s}</option>`).join('');
form.payment.innerHTML = Object.entries(PAYMENTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('#extrasChecks').innerHTML = EXTRAS.map(a => `<label><input type="checkbox" value="${a}"><span>${a}</span></label>`).join('');

segBind($('#kindSeg'), v => { form.kind.value = v; toggleSections(); calc(); });
segBind($('#statusSeg'), v => { form.status.value = v; toggleSections(); });

function toggleSections() {
  setSeg($('#kindSeg'), form.kind.value);
  setSeg($('#statusSeg'), form.status.value);
  $('#usedBox').classList.toggle('hidden', form.kind.value === 'sifir');
  $('#warrantyEndBox').classList.toggle('hidden', form.warranty.value === 'yok');
  $('#reservePanel').classList.toggle('hidden', form.status.value !== 'rezerve');
  $('#tcBox').classList.toggle('hidden', form.sourceType.value === 'tedarikci');
  $('#tradeBox').classList.toggle('hidden', !form.hasTrade.checked);
  $('#cardBox').classList.toggle('hidden', !['kart', 'taksit', 'karma'].includes(form.payment.value));
}
form.warranty.onchange = form.sourceType.onchange = toggleSections;
form.hasTrade.onchange = () => { toggleSections(); autoCommission('price'); calc(); };
form.brand.oninput = updateModelList;

// Ödeme şekline göre komisyon oranını ve kartla ödenen tutarı otomatik doldurur.
function autoCommission(from) {
  const pay = form.payment.value;
  const toPay = Math.max(0, num(form.salePrice.value) - (form.hasTrade.checked ? num(form.tradeValue.value) : 0));
  if (from === 'payment') {
    form.commissionRate.value = pay === 'kart' || pay === 'karma' ? settings.cardRate : pay === 'taksit' ? settings.installmentRate : '';
    form.cardAmount.value = ['kart', 'taksit'].includes(pay) ? toPay : '';
  } else if (from === 'price' && ['kart', 'taksit'].includes(pay)) {
    form.cardAmount.value = toPay;
  }
  if (!['kart', 'taksit', 'karma'].includes(pay)) { form.cardAmount.value = ''; form.commission.value = ''; return; }
  const c = num(form.cardAmount.value) * num(form.commissionRate.value) / 100;
  form.commission.value = c ? Math.round(c * 100) / 100 : '';
}
form.payment.onchange = () => { autoCommission('payment'); toggleSections(); calc(); };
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
  const editing = phones.find(x => x.id === editingId);
  const soldView = editing && isSold(editing);
  if (soldView || dlg.open) p.status = 'satildi';
  const c = cost(p), d = daysHeld(p);
  const pr = p.status === 'satildi' ? (num(p.salePrice) ? netSale(p) - c : null) : (num(p.listPrice) ? num(p.listPrice) - c : null);

  $('#sumTop').innerHTML = `<div class="l">${p.status === 'satildi' ? 'Net kâr' : 'Beklenen kâr'}</div>
    <div class="v ${pr === null ? '' : pr >= 0 ? 'pos' : 'neg'}">${pr === null ? '—' : (pr > 0 ? '+' : '') + tl0(pr)}</div>
    <div class="s">${pr === null ? 'Satış fiyatı girin' : pct(c ? pr / c * 100 : null) + ' kâr oranı'}</div>`;
  const rows = [['Alış', tl0(p.buyPrice)], ['Masraflar', tl0(expTotal(p))]];
  if (p.status === 'satildi') rows.push(['Satış fiyatı', tl0(p.salePrice)], ['POS komisyonu', '−' + tl0(p.commission)]);
  $('#calcBox').innerHTML = rows.map(([l, v]) => `<div class="sum-row"><span>${l}</span><b>${v}</b></div>`).join('') +
    `<div class="sum-row total"><span>Toplam maliyet</span><b>${tl0(c)}</b></div>` +
    `<div class="sum-row"><span>${p.status === 'satildi' ? 'Satış süresi' : 'Stokta'}</span><span class="days ${ageClass(d)}"><b style="display:inline;font-size:14px">${d} gün</b></span></div>`;

  const hints = [];
  if (c && num(settings.targetMargin)) {
    const sug = Math.ceil(c * (1 + num(settings.targetMargin) / 100) / 50) * 50;
    hints.push(`<span>%${settings.targetMargin} kâr için öneri: <span class="sug" data-sug="${sug}" title="Fiyata yaz">${tl0(sug)}</span></span>`);
  }
  if (num(p.listPrice) && num(p.listPrice) < c) hints.push('<span class="neg">Fiyat maliyetin altında!</span>');
  if (num(p.minPrice)) hints.push(num(p.minPrice) < c ? `<span class="neg">En düşük fiyatta ${tl0(c - num(p.minPrice))} zarar</span>` : `<span>En düşük fiyatta kâr: ${tl0(num(p.minPrice) - c)}</span>`);
  $('#priceHint').innerHTML = hints.join('');
  const s = $('#priceHint .sug'); if (s) s.onclick = () => { form.listPrice.value = s.dataset.sug; calc(); };

  if (dlg.open) {
    const trade = p.hasTrade ? num(p.tradeValue) : 0;
    const spr = num(p.salePrice) ? netSale(p) - c : null;
    const warn = num(p.salePrice) && num(p.minPrice) && num(p.salePrice) < num(p.minPrice) ? `<div class="w">En düşük satış fiyatının (${tl0(p.minPrice)}) altında!</div>` : '';
    $('#saleHint').innerHTML = `
      <div><div class="l">Müşteriden alınacak</div><div class="v">${tl0(num(p.salePrice) - trade)}</div></div>
      <div><div class="l">Komisyon</div><div class="v">${tl0(p.commission)}</div></div>
      <div><div class="l">Net kâr</div><div class="v ${spr === null ? '' : spr >= 0 ? 'pos' : 'neg'}">${spr === null ? '—' : tl0(spr)}</div></div>${warn}`;
  }
}

function renderExpenses() {
  $('#expRows').innerHTML = expenses.map((e, i) => `<div class="exp"><span class="d">${esc(e.desc)}</span><span class="muted small">${fmtDate(e.date)}</span>
    <span class="a">${tl0(e.amount)}</span><button type="button" data-del="${i}" title="Sil"><svg><use href="#i-x"/></svg></button></div>`).join('');
  document.querySelectorAll('#expRows [data-del]').forEach(b => b.onclick = () => { expenses.splice(+b.dataset.del, 1); renderExpenses(); calc(); });
}
$('#btnAddExp').onclick = () => {
  const desc = $('#expDesc').value.trim(), amount = num($('#expAmount').value);
  if (!desc || !amount) return alert('Masraf için açıklama ve tutar girin.');
  expenses = [...expenses, { desc, amount, date: today() }];
  $('#expDesc').value = ''; $('#expAmount').value = '';
  renderExpenses(); calc();
};
[$('#expDesc'), $('#expAmount')].forEach(i => i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#btnAddExp').click(); } });

function openForm(id, prefill) {
  editingId = id || null;
  form.reset();
  const p = id ? phones.find(x => x.id === id) : null;
  const src = p || prefill || {};
  const sold = !!(p && isSold(p));
  saleMode = sold;
  $('#formTitle').textContent = p ? devName(p) : (prefill ? 'Takas cihazını stoğa ekle' : 'Yeni telefon');
  $('#formSub').innerHTML = p ? `${esc(p.no)} · ${stDot(p.status)}` : 'Kaydedince stok numarası verilir';
  TEXT_FIELDS.concat(NUM_FIELDS, SALE_TEXT, SALE_NUM).forEach(f => { if (src[f] !== undefined && src[f] !== null) form[f].value = src[f]; });
  form.hasTrade.checked = !!src.hasTrade;
  if (!p) {
    form.kind.value = src.kind || 'ikinciel';
    form.status.value = 'stokta';
    if (!src.buyDate) form.buyDate.value = today();
    if (!src.imeiReg) form.imeiReg.value = 'kayitli';
    if (!src.sourceType) form.sourceType.value = 'tedarikci';
  }
  const ex = src.extras || [];
  document.querySelectorAll('#extrasChecks input').forEach(c => c.checked = ex.includes(c.value));
  expenses = (src.expenses || []).slice();
  renderExpenses();
  $('#statusBox').classList.toggle('hidden', sold);
  $('#btnSell').classList.toggle('hidden', sold || !p);
  $('#soldActions').classList.toggle('hidden', !sold);
  $('#btnLabel').classList.toggle('hidden', sold);
  $('#btnDelete').classList.toggle('hidden', !p);
  $('#historyBox').classList.toggle('hidden', !p);
  $('#history').innerHTML = p ? (p.history || []).slice().reverse()
    .map(h => `<li>${esc(h.text)}<div class="t">${esc(h.at)}${h.by ? ' · ' + esc(h.by) : ''}</div></li>`).join('') : '';
  document.querySelectorAll('details.more').forEach(d => d.open = false);
  updateModelList();
  toggleSections();
  calc();
  show('form');
}

/* ----- Satış penceresi ----- */
function openSale(edit) {
  const p = phones.find(x => x.id === editingId);
  if (!p) return;
  saleMode = true;
  $('#saleDev').textContent = `${p.no} · ${devName(p)} ${p.storage || ''}`;
  $('#btnCompleteSale').classList.toggle('hidden', edit);
  $('#btnSaveSale').classList.toggle('hidden', !edit);
  if (!edit) {
    form.saleDate.value = today();
    form.salePrice.value = num(form.listPrice.value) || '';
    form.payment.value = 'nakit';
    form.hasTrade.checked = false;
    ['buyerName', 'buyerPhone', 'tradeBrand', 'tradeModel', 'tradeImei', 'tradeValue', 'saleNote'].forEach(f => form[f].value = '');
    if (p.status === 'rezerve') { form.buyerName.value = p.reservedFor || ''; form.buyerPhone.value = p.reservedPhone || ''; }
    form.saleWarranty.value = form.kind.value !== 'sifir' ? (settings.defaultWarranty || '') : '';
    autoCommission('payment');
  }
  toggleSections();
  dlg.showModal();
  calc();
  form.salePrice.focus();
}
function closeSale() {
  dlg.close();
  const p = phones.find(x => x.id === editingId);
  saleMode = !!(p && isSold(p));
  calc();
}
$('#btnSell').onclick = () => openSale(false);
$('#btnEditSale').onclick = () => openSale(true);
$('#btnSaleClose').onclick = $('#btnSaleCancel').onclick = closeSale;
dlg.addEventListener('cancel', e => { e.preventDefault(); closeSale(); });

async function checkImeis(d) {
  for (const k of ['imei1', 'imei2']) {
    const v = (d[k] || '').replace(/\s/g, '');
    if (!v) continue;
    if (!luhnOk(v) && !confirm(`${k === 'imei1' ? 'IMEI' : 'IMEI 2'} (${v}) geçerli bir IMEI'ye benzemiyor (15 hane olmalı). Yine de kaydedilsin mi?`)) return false;
    const dup = phones.find(x => x.id !== editingId && ON_HAND.includes(x.status) && [x.imei1, x.imei2].includes(v));
    if (dup && !confirm(`Bu IMEI zaten stokta kayıtlı: ${dup.no} — ${devName(dup)}. Yine de kaydedilsin mi?`)) return false;
  }
  return true;
}

function changes(old, d) {
  const out = [];
  if (d.status && old.status !== d.status) out.push(`Durum: ${STATUSES[old.status]?.label} → ${STATUSES[d.status]?.label}${d.status === 'rezerve' && d.reservedFor ? ' (' + d.reservedFor + ')' : ''}`);
  if (num(old.listPrice) !== num(d.listPrice)) out.push(`Satış fiyatı: ${tl0(old.listPrice)} → ${tl0(d.listPrice)}`);
  if (num(old.buyPrice) !== num(d.buyPrice)) out.push(`Alış fiyatı: ${tl0(old.buyPrice)} → ${tl0(d.buyPrice)}`);
  if (expTotal(old) !== expTotal(d)) out.push(`Masraflar: ${tl0(expTotal(old))} → ${tl0(expTotal(d))}`);
  if (isSold(old) && d.salePrice !== undefined && num(old.salePrice) !== num(d.salePrice)) out.push(`Satış tutarı düzeltildi: ${tl0(old.salePrice)} → ${tl0(d.salePrice)}`);
  return out;
}

// Kaydeder; yeni kayıtsa stok numarası sunucuda sırayla verilir (aynı anda iki kişi eklese de çakışmaz).
async function save(extra = {}, historyText) {
  if (!form.checkValidity()) {
    if (dlg.open) dlg.close();
    form.reportValidity();
    return null;
  }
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
    toast(`Kaydedildi · ${rec.no}`);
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

form.onsubmit = e => {
  e.preventDefault();
  if (dlg.open) return; // satış penceresinde Enter'a basılırsa formu kaydetme
  guarded(async () => { if (await save()) show('list'); })();
};

$('#btnCompleteSale').onclick = guarded(async () => {
  if (!num(form.salePrice.value) || !form.saleDate.value) return alert('Satış tarihi ve satış fiyatını girin.');
  if (form.hasTrade.checked && !num(form.tradeValue.value)) return alert('Takas değerini girin veya takası kapatın.');
  const min = num(form.minPrice.value), sp = num(form.salePrice.value);
  if (min && sp < min && !confirm(`Satış fiyatı (${tl0(sp)}) en düşük fiyatın (${tl0(min)}) altında. Devam edilsin mi?`)) return;
  const p0 = readForm();
  const r = await save({ status: 'satildi' }, `Satıldı — ${tl0(sp)}${p0.buyerName ? ', ' + p0.buyerName : ''} (net kâr ${tl0(netSale(p0) - cost(p0))})`);
  if (!r) return;
  dlg.close();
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
$('#btnSaveSale').onclick = guarded(async () => { const r = await save(); if (r) { dlg.close(); openForm(r.id); } });

$('#btnUndoSale').onclick = guarded(async () => {
  const p = phones.find(x => x.id === editingId);
  if (!p || !confirm(`${p.no} satışı geri alınsın mı? Cihaz tekrar "Satışta" olur, satış bilgileri geçmişe yazılır.`)) return;
  const clear = {};
  SALE_TEXT.concat(SALE_NUM).forEach(f => clear[f] = null);
  clear.hasTrade = false;
  try {
    await updateDoc(doc(phonesCol, p.id), { ...clear, status: 'stokta', updatedAt: Date.now(), updatedBy: who(),
      history: arrayUnion({ at: nowStr(), by: who(), text: `Satış geri alındı (iade) — önceki satış ${fmtDate(p.saleDate)}, ${tl0(p.salePrice)}${p.buyerName ? ', ' + p.buyerName : ''}` }) });
    toast('Satış geri alındı');
    setTimeout(() => openForm(p.id), 300);
  } catch (e) { fail(e); }
});

$('#btnDelete').onclick = () => {
  const p = phones.find(x => x.id === editingId);
  if (!p) return;
  const msg = isSold(p) ? `${p.no} SATILMIŞ bir cihaz. Silerseniz raporlardan da çıkar. Emin misiniz?` : `${p.no} — ${devName(p)} silinsin mi? Bu işlem geri alınamaz.`;
  if (confirm(msg)) deleteDoc(doc(phonesCol, p.id)).then(() => { toast('Silindi'); show('list'); }, fail);
};

$('#btnLabel').onclick = guarded(async () => { const r = await save(); if (r) { openForm(r.id); printLabels([r]); } });
$('#btnSaleDoc').onclick = guarded(async () => { const r = await save(); if (r) printSaleDoc(r); });

/* ================= Yazdırma ================= */
function labelHtml(p) {
  const spec = [p.storage, p.ram ? p.ram + ' RAM' : '', p.color].filter(Boolean).join(' · ');
  const cond = [KINDS[p.kind], p.grade ? 'Sınıf ' + p.grade : '', num(p.battery) ? 'Pil %' + num(p.battery) : ''].filter(Boolean).join(' · ');
  return `<div class="label">
    <div class="lb-brand" lang="en">${esc(p.brand)}</div>
    <div class="lb-model">${esc(p.model)}</div>
    <div class="lb-spec">${esc(spec)}</div>
    <div>${esc(cond)}</div>
    <div>${esc(WARRANTY[p.warranty] || '')}${p.warrantyEnd && p.warranty !== 'yok' ? ' — ' + fmtDate(p.warrantyEnd) + "'e kadar" : ''}</div>
    <div class="lb-price">${num(p.listPrice) ? tl0(p.listPrice) : ''}</div>
    <div class="lb-foot"><span>${esc(shop.shopName || '')}</span><span>${esc(p.no)}</span></div>
  </div>`;
}
function printLabels(list) { $('#print-area').innerHTML = list.map(labelHtml).join(''); window.print(); }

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
        <tr><td>Garanti</td><td>${esc(WARRANTY[p.warranty] || '')}${p.warrantyEnd && p.warranty !== 'yok' ? ' (' + fmtDate(p.warrantyEnd) + "'e kadar)" : ''}${p.saleWarranty ? ' — Dükkan garantisi: ' + esc(p.saleWarranty) : ''}</td></tr>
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

/* ================= Raporlar ================= */
segBind($('#rPeriodSeg'), v => {
  rPeriod = v;
  $('#rRange').classList.toggle('hidden', v !== 'custom');
  if (v === 'custom' && !$('#rFrom').value) { $('#rFrom').value = today().slice(0, 8) + '01'; $('#rTo').value = today(); }
  renderReports();
});
$('#rFrom').onchange = $('#rTo').onchange = renderReports;

function period() {
  const t = today(), y = +t.slice(0, 4), m = +t.slice(5, 7);
  const pad = n => String(n).padStart(2, '0');
  switch (rPeriod) {
    case 'thisMonth': return [t.slice(0, 8) + '01', t];
    case 'lastMonth': { const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1; return [`${ly}-${pad(lm)}-01`, `${ly}-${pad(lm)}-${pad(new Date(ly, lm, 0).getDate())}`]; }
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
const soldIn = ([from, to]) => phones.filter(p => isSold(p) && p.saleDate >= from && p.saleDate <= to);

const tip = $('#tip');
function showTip(e, html) { tip.innerHTML = html; tip.classList.remove('hidden'); moveTip(e); }
function moveTip(e) {
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.min(innerWidth - r.width - 8, e.clientX + 14) + 'px';
  tip.style.top = Math.max(8, e.clientY - r.height - 12) + 'px';
}
const hideTip = () => tip.classList.add('hidden');

function renderReports() {
  const range = period();
  const sold = soldIn(range).sort((a, b) => (b.saleDate || '').localeCompare(a.saleDate || ''));
  const s = sumUp(sold);
  const bought = phones.filter(p => p.buyDate >= range[0] && p.buyDate <= range[1]);
  $('#rSub').textContent = range[0] === '0000' ? 'Tüm zamanlar' : `${fmtDate(range[0])} – ${fmtDate(range[1])}`;
  $('#rStats').innerHTML = [
    { icon: 'i-phone', ic: 'c1', v: s.n, l: 'Satılan cihaz', s: `Ortalama ${s.avgDays} günde satıldı` },
    { icon: 'i-cash', ic: 'c2', v: tl0(s.revenue), l: 'Ciro', s: `POS komisyonu ${tl0(s.comm)}` },
    { icon: 'i-trend', ic: 'c3', v: tl0(s.avg), l: 'Cihaz başına kâr', s: `${bought.length} cihaz alındı (${tl0(bought.reduce((a, p) => a + num(p.buyPrice), 0))})` },
    { icon: 'i-chart', ic: '', v: tl0(s.profit), l: 'Net kâr', s: s.margin === null ? 'Bu dönemde satış yok' : `${pct(s.margin)} kâr oranı`, hero: true },
  ].map(kpi).join('');

  // Aylık net kâr grafiği (son 12 ay)
  const now = new Date(), months = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
  const mStats = months.map(k => ({ k, ...sumUp(phones.filter(p => isSold(p) && (p.saleDate || '').startsWith(k))) }));
  const maxPos = Math.max(0, ...mStats.map(m => m.profit)), maxNeg = Math.max(0, ...mStats.map(m => -m.profit));
  const scale = maxPos + maxNeg || 1;
  const short = k => new Date(+k.slice(0, 4), +k.slice(5) - 1, 1).toLocaleDateString('tr-TR', { month: 'short' });
  const long = k => new Date(+k.slice(0, 4), +k.slice(5) - 1, 1).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
  const kfmt = v => Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + 'B' : Math.round(v).toLocaleString('tr-TR');
  $('#rChart').innerHTML = mStats.map((m, i) => {
    const upH = m.profit > 0 && maxPos ? m.profit / maxPos * 100 : 0;
    const dnH = m.profit < 0 && maxNeg ? -m.profit / maxNeg * 100 : 0;
    return `<div class="bar-col" data-i="${i}">
      <div class="bar-area">
        <div class="up" style="flex:${maxPos / scale || (maxNeg ? 0 : 1)}">${upH ? `<div class="bar" style="height:${upH}%"></div><div class="bar-v" style="bottom:calc(${upH}% + 4px)">${kfmt(m.profit)}</div>` : ''}</div>
        <div class="down" style="flex:${maxNeg / scale}">${dnH ? `<div class="bar neg" style="height:${dnH}%"></div>` : ''}</div>
      </div>
      <div class="bar-x">${short(m.k)}</div>
    </div>`;
  }).join('');
  document.querySelectorAll('#rChart .bar-col').forEach(el => {
    const m = mStats[el.dataset.i];
    el.onmouseenter = e => showTip(e, `<b>${long(m.k)}</b><br>Net kâr: ${tl0(m.profit)}<br>${m.n} satış · ciro ${tl0(m.revenue)}`);
    el.onmousemove = moveTip; el.onmouseleave = hideTip;
  });

  // Markaya göre
  const groups = {};
  sold.forEach(p => (groups[p.brand || '—'] = groups[p.brand || '—'] || []).push(p));
  const rows = Object.entries(groups).map(([b, l]) => [b, sumUp(l)]).sort((a, b) => b[1].profit - a[1].profit);
  $('#rByBrand').innerHTML = `<thead><tr><th>Marka</th><th class="r">Adet</th><th class="r">Ciro</th><th class="r">Net kâr</th><th class="r">Ort. gün</th></tr></thead><tbody>` +
    (rows.map(([b, x]) => `<tr><td><span style="display:inline-flex;align-items:center;gap:8px"><span style="width:10px;height:10px;border-radius:3px;background:${brandColor(b)}"></span>${esc(b)}</span></td>
      <td class="r">${x.n}</td><td class="r">${tl0(x.revenue)}</td><td class="r">${signed(x.profit)}</td><td class="r">${x.avgDays}</td></tr>`).join('')
      || '<tr><td colspan="5" class="muted">Bu dönemde satış yok.</td></tr>') + '</tbody>';

  // Stok yaşı
  const hand = phones.filter(p => ON_HAND.includes(p.status));
  const buckets = [['0–30 gün', 0, 30, 'var(--success)'], ['31–60 gün', 31, 60, 'var(--accent)'], ['61–90 gün', 61, 90, 'var(--warn)'], ['90 günden fazla', 91, 99999, 'var(--danger)']];
  const totalCost = hand.reduce((x, p) => x + cost(p), 0) || 1;
  $('#rAging').innerHTML = `<div class="aging">${buckets.map(([l, a, b, col]) => {
    const g = hand.filter(p => { const d = daysHeld(p); return d >= a && d <= b; });
    const c = g.reduce((x, p) => x + cost(p), 0);
    return `<div class="ag-row" data-a="${a}" data-b="${b}"><div class="ag-top"><b>${l}</b><span class="muted">${g.length} cihaz · ${tl0(c)}</span></div>
      <div class="ag-track"><div class="ag-fill" style="width:${c / totalCost * 100}%;background:${col}"></div></div></div>`;
  }).join('')}</div>`;
  document.querySelectorAll('#rAging .ag-row').forEach(el => el.onclick = () => applyAgeFilter(+el.dataset.a, +el.dataset.b));

  // Satış listesi
  $('#rSales').innerHTML = `<thead><tr><th>Tarih</th><th>Cihaz</th><th>Alıcı</th><th>Ödeme</th><th class="r">Satış</th><th class="r">Maliyet</th><th class="r">Net kâr</th><th class="r">Gün</th></tr></thead><tbody>` +
    (sold.map(p => `<tr class="click" data-id="${esc(p.id)}"><td>${fmtDate(p.saleDate)}</td><td><b>${esc(devName(p))}</b> <span class="muted">${esc(p.storage || '')} · ${esc(p.no)}</span></td>
      <td>${esc(p.buyerName || '')}</td><td>${esc(PAYMENTS[p.payment] || '')}${p.hasTrade && num(p.tradeValue) ? ' + takas' : ''}</td><td class="r">${tl0(p.salePrice)}</td><td class="r">${tl0(cost(p))}</td>
      <td class="r">${signed(profit(p))}</td><td class="r">${daysHeld(p)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Bu dönemde satış yok.</td></tr>') + '</tbody>';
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

/* ================= Ayarlar ================= */
const setForm = $('#setForm');
function fillSettings() { Object.keys(DEFAULT_SETTINGS).forEach(k => setForm[k].value = settings[k] ?? ''); }
setForm.onsubmit = e => {
  e.preventDefault();
  const s = {};
  Object.keys(DEFAULT_SETTINGS).forEach(k => s[k] = typeof DEFAULT_SETTINGS[k] === 'number' ? num(setForm[k].value) : setForm[k].value);
  setDoc(stockSettingsDoc, s).then(() => toast('Ayarlar kaydedildi'), fail);
};
