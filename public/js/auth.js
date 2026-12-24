// Login per E-Mail-Code (6 oder 8 Ziffern) (kein Magic Link → klappt auch als iPhone-Home-App).
// Session bleibt in localStorage gespeichert und wird automatisch erneuert.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'ahv-tix-auth' },
});

// Zeigt das Login-Formular in `box`, bis eine Session da ist. Gibt die Session zurück.
export async function requireLogin(box) {
  const { data: { session } } = await sb.auth.getSession();
  if (session) return session;

  box.hidden = false;
  box.innerHTML = `
    <form id="f1"><h2>Anmelden</h2>
      <input type="email" name="email" placeholder="E-Mail" autocomplete="email" required>
      <button>Code senden</button></form>
    <form id="f2" hidden><h2>Code eingeben</h2>
      <p>Wir haben dir einen Code per E-Mail geschickt.</p>
      <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" maxlength="8" placeholder="123456" required>
      <button>Einloggen</button></form>
    <p class="msg" role="alert"></p>`;
  const msg = box.querySelector('.msg');
  let email;

  return new Promise((resolve) => {
    box.querySelector('#f1').onsubmit = async (e) => {
      e.preventDefault();
      email = e.target.email.value.trim().toLowerCase();
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (error) return (msg.textContent = 'Kein Zugang für diese E-Mail oder zu viele Versuche.');
      e.target.hidden = true; box.querySelector('#f2').hidden = false; msg.textContent = '';
      box.querySelector('[name=code]').focus();
    };
    box.querySelector('#f2').onsubmit = async (e) => {
      e.preventDefault();
      const { data, error } = await sb.auth.verifyOtp({ email, token: e.target.code.value.trim(), type: 'email' });
      if (error) return (msg.textContent = 'Code falsch oder abgelaufen.');
      box.hidden = true;
      resolve(data.session);
    };
  });
}

export const logout = async () => { await sb.auth.signOut(); location.reload(); };
