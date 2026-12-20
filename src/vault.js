// 公開用に暗号化した図面データ（data/house.enc）を、合言葉で開く。
// 方式: PBKDF2-SHA256（60万回）で鍵を作り、AES-GCM で復号。tools/encrypt.mjs と対。
const LKEY = 'house3d.vault.key.v1';
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64e = (u) => btoa(String.fromCharCode(...u));

export async function deriveKey(pass, salt, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, 256));
}
export async function open(env, raw) {
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(env.iv) }, key, b64d(env.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

// 合言葉の入力画面。正しく開けたら図面データを返す
function ask(env) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#eef0f2;display:grid;place-items:center;font:16px system-ui,sans-serif;';
    wrap.innerHTML = `<form style="background:#fff;padding:24px;border-radius:14px;border:1px solid #d5d9dd;display:grid;gap:12px;width:min(340px,86vw)">
      <b>合言葉を入れてください</b>
      <input type="password" autocomplete="current-password" style="font-size:18px;padding:10px;border:1px solid #b8bec4;border-radius:8px">
      <label style="display:flex;gap:8px;align-items:center;font-size:14px"><input type="checkbox" checked> この端末では次から聞かない</label>
      <button style="font-size:16px;padding:10px;border-radius:8px;border:0;background:#3f6f8f;color:#fff">開く</button>
      <span style="color:#b3261e;font-size:14px;min-height:1.2em"></span></form>`;
    document.body.append(wrap);
    const [inp, keep] = wrap.querySelectorAll('input'), msg = wrap.querySelector('span'), btn = wrap.querySelector('button');
    inp.focus();
    wrap.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault(); btn.disabled = true; msg.textContent = '確認しています…';
      try {
        const raw = await deriveKey(inp.value, b64d(env.salt), env.iter);
        const data = await open(env, raw);
        if (keep.checked) { try { localStorage.setItem(LKEY, b64e(raw)); } catch { /* 無視 */ } }
        wrap.remove(); resolve(data);
      } catch { msg.textContent = '合言葉が違います'; btn.disabled = false; inp.select(); }
    });
  });
}

export async function loadVault(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const env = await r.json();
  if (!crypto?.subtle) throw new Error('この接続では暗号化データを開けません（https が必要です）');
  // URL の # の後ろに合言葉を付けた場合（#pw=…。サーバには送られない）
  const m = /[#&]pw=([^&]+)/.exec(location.hash);
  if (m) { try { const raw = await deriveKey(decodeURIComponent(m[1]), b64d(env.salt), env.iter); const d = await open(env, raw); try { localStorage.setItem(LKEY, b64e(raw)); } catch { /* 無視 */ } history.replaceState(null, '', location.pathname + location.search); return d; } catch { /* 入力画面へ */ } }
  const saved = (() => { try { return localStorage.getItem(LKEY); } catch { return null; } })();
  if (saved) { try { return await open(env, b64d(saved)); } catch { try { localStorage.removeItem(LKEY); } catch { /* 無視 */ } } }
  return ask(env);
}
