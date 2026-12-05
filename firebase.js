// Ortak Firebase bağlantısı ve yardımcı fonksiyonlar (Teknik Servis ve Telefon Stok sayfaları birlikte kullanır).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, connectAuthEmulator }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
export * from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyCqn-xl8VDBgKyC2SfUEYvobR0ueUThNik',
  authDomain: 'pasam-servis.firebaseapp.com',
  projectId: 'pasam-servis',
  storageBucket: 'pasam-servis.firebasestorage.app',
  messagingSenderId: '96407017199',
  appId: '1:96407017199:web:b0d29d017488ee9e806d1a',
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// Yerel önbellek: internet kısa süre giderse kayıtlar görünmeye devam eder, değişiklikler bağlantı gelince gönderilir.
export const fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

// Sadece geliştirme sırasında yerel test ortamına bağlanmak için (localhost/?emu). Canlı sitede çalışmaz.
if (location.hostname === 'localhost' && location.search.includes('emu')) {
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  connectFirestoreEmulator(fs, 'localhost', 8080);
}

export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
export const tl = v => num(v).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺';
export const tl0 = v => Math.round(num(v)).toLocaleString('tr-TR') + ' ₺';
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const fmtDate = d => d ? d.split('-').reverse().join('.') : '';
export const nowStr = () => new Date().toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
export const who = () => auth.currentUser?.email || '';
export function toast(msg) { document.querySelectorAll('.toast').forEach(x => x.remove()); const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2500); }
export function fail(e) {
  console.error(e);
  alert(e?.code === 'permission-denied'
    ? 'Yetkiniz yok. Bu e-posta adresi veritabanı kurallarında izinli değil.'
    : 'İşlem yapılamadı: ' + (e?.message || e));
}
export function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function csv(rows, cols) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '﻿' + [cols.map(c => cell(c[1])).join(';')].concat(rows.map(r => cols.map(([k, , f]) => cell(f ? f(r) : r[k])).join(';'))).join('\r\n');
}

// Giriş ekranı ve oturum: girişte onLogin(user), çıkışta onLogout() çağrılır.
export function setupAuth(onLogin, onLogout) {
  $('#loginForm').onsubmit = async e => {
    e.preventDefault();
    $('#loginErr').textContent = '';
    const f = e.target;
    try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.password.value); f.reset(); }
    catch (err) {
      $('#loginErr').textContent = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(err.code)
        ? 'E-posta veya şifre hatalı.'
        : err.code === 'auth/too-many-requests' ? 'Çok fazla deneme yapıldı, biraz sonra tekrar deneyin.'
        : err.code === 'auth/network-request-failed' ? 'İnternet bağlantısı yok.'
        : 'Giriş yapılamadı: ' + err.code;
    }
  };
  $('#btnLogout').onclick = () => { if (confirm('Çıkış yapılsın mı?')) signOut(auth); };
  onAuthStateChanged(auth, user => {
    $('#topbar').classList.toggle('hidden', !user);
    $('#view-login').classList.toggle('hidden', !!user);
    if (user) { $('#userEmail').textContent = user.email; onLogin(user); }
    else onLogout();
  });
  addEventListener('offline', () => $('#netState').textContent = '● Çevrimdışı');
  addEventListener('online', () => $('#netState').textContent = '');
}
