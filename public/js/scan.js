import { sb, requireLogin, logout } from './auth.js';

const $ = (id) => document.getElementById(id);
const time = (d) => new Date(d).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
let busy = false, lastCode = '', lastAt = 0;

$('logout').onclick = logout;
await requireLogin($('login'));

const { data: events } = await sb.from('tix_events').select('id, name, starts_at').order('starts_at');
if (!events?.length) {
  $('login').hidden = false;
  $('login').textContent = 'Kein Zugriff: Dein Account ist noch keinem Veranstalter zugeordnet.';
} else {
  $('event').replaceChildren(...events.map((e) => new Option(e.name, e.id)));
  // nächstes anstehendes Event vorauswählen
  const next = events.find((e) => new Date(e.starts_at) > Date.now() - 24 * 3600e3);
  if (next) $('event').value = next.id;
  $('event').onchange = stats;
  $('app').hidden = false;
  stats(); setInterval(stats, 15000);
}

async function stats() {
  const { data } = await sb.rpc('tix_checkin_stats', { p_event: $('event').value });
  if (data) $('stats').textContent = `${data.checked_in} / ${data.total} drin`;
}

const MSG = {
  ok: ['ok', '✓ EINLASS'],
  already: ['bad', '✗ SCHON EINGECHECKT'],
  invalid: ['bad', '✗ UNGÜLTIG'],
  void: ['bad', '✗ STORNIERT'],
  wrong_event: ['warn', '⚠ FALSCHES EVENT'],
};

async function check(code) {
  code = code.trim().toLowerCase();
  if (!code || busy || (code === lastCode && Date.now() - lastAt < 4000)) return;
  busy = true; lastCode = code; lastAt = Date.now();
  const { data, error } = await sb.rpc('tix_check_in', { p_token: code, p_event: $('event').value });
  const r = error ? { result: 'invalid' } : data;
  const [cls, title] = MSG[r.result] || MSG.invalid;
  const sub = [r.type, r.name, r.checked_in_at && `um ${time(r.checked_in_at)} Uhr`, error && 'Keine Verbindung?'].filter(Boolean).join(' · ');
  $('result').className = cls;
  $('result').replaceChildren(title, Object.assign(document.createElement('small'), { textContent: sub }));
  $('result').hidden = false;
  navigator.vibrate?.(cls === 'ok' ? 80 : [200, 100, 200]);
  setTimeout(() => { $('result').hidden = true; busy = false; }, cls === 'ok' ? 1200 : 2500);
  stats();
}

$('manual').onsubmit = (e) => { e.preventDefault(); check(e.target.code.value); e.target.reset(); };

$('start').onclick = async () => {
  const video = $('video');
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    return alert('Kamera nicht verfügbar – bitte Kamerazugriff erlauben.');
  }
  await video.play();
  $('start').hidden = true; $('cam').hidden = false;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const loop = () => {
    if (!busy && video.readyState === video.HAVE_ENOUGH_DATA) {
      const scale = Math.min(1, 640 / video.videoWidth); // klein rechnen = schneller
      canvas.width = video.videoWidth * scale; canvas.height = video.videoHeight * scale;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const qr = window.jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
      if (qr?.data) check(qr.data);
    }
    requestAnimationFrame(loop);
  };
  loop();
};
