// Sign-in with username and password. The role (admin or cashier) comes from the account.

import * as db from '../db.js';
import * as store from '../store.js';
import { html, $, fmtDay, isoDay, weekday } from '../ui.js';

export default {
  render(root, { onSignedIn }) {
    const s = db.settings();
    root.innerHTML = String(html`
      <div class="login">
        <div class="login-photo" style="background-image:url('img/storefront.jpg')">
          <div class="cap"><b>${s.store_name}</b><span>${s.store_address}</span></div>
          <span class="credit">Photo: Google Street View</span>
        </div>
        <div class="login-side">
          <img class="mark" src="img/mark.png" alt="">
          <h1>Sign in</h1>
          <p class="lead">${weekday(isoDay())}, ${fmtDay(isoDay())}</p>
          <form class="login-form" autocomplete="off" novalidate>
            <label class="field"><span>Username</span>
              <input class="input" id="username" name="username" autocapitalize="off" spellcheck="false" autocomplete="username"></label>
            <label class="field"><span>Password</span>
              <span class="pw">
                <input class="input" id="password" name="password" type="password" autocomplete="current-password">
                <button type="button" class="btn ghost sm" id="showpw" aria-label="Show password">Show</button>
              </span></label>
            <div class="login-msg" id="msg" role="alert"></div>
            <button class="btn primary lg" type="submit" id="go">Sign in</button>
          </form>
          <div class="foot"><span>${s.store_name} POS</span><span id="ver"></span></div>
        </div>
      </div>`);

    const user = $('#username', root), pw = $('#password', root), msg = $('#msg', root), go = $('#go', root);
    if (db.isDesktop()) window.pos.app.info().then(i => { const v = $('#ver', root); if (v) v.textContent = 'Version ' + i.version; });
    user.focus();

    $('#showpw', root).addEventListener('click', e => {
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      e.currentTarget.textContent = show ? 'Hide' : 'Show';
      pw.focus();
    });
    const caps = e => {
      if (!e.getModifierState) return;
      const on = e.getModifierState('CapsLock');
      if (on) msg.textContent = 'Caps Lock is on.';
      else if (msg.textContent === 'Caps Lock is on.') msg.textContent = '';
    };
    pw.addEventListener('keyup', caps);
    pw.addEventListener('keydown', caps);
    user.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); pw.focus(); } });
    user.addEventListener('input', () => { msg.textContent = ''; });

    $('form', root).addEventListener('submit', async e => {
      e.preventDefault();
      if (go.disabled) return;
      if (!user.value.trim()) { msg.textContent = 'Enter your username.'; user.focus(); return; }
      if (!pw.value) { msg.textContent = 'Enter your password.'; pw.focus(); return; }
      go.disabled = true;
      go.textContent = 'Signing in…';
      const r = await store.checkLogin(user.value, pw.value);
      go.disabled = false;
      go.textContent = 'Sign in';
      if (r.error) { msg.textContent = r.error; pw.value = ''; pw.focus(); return; }
      onSignedIn(r.user);
    });
  }
};
