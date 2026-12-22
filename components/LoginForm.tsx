'use client';

import { useState } from 'react';

/** The one sign-in: live show and settings. */
export default function LoginForm({ next }: { next: string }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin) return setError('Type the PIN first.');
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/buzzer/api/login/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (r.ok && j.ok) {
        location.href = next;
        return;
      }
      setError(j.message || 'Could not sign in. Try again.');
    } catch {
      setError('No connection to the server. Check the internet and try again.');
    }
    setBusy(false);
  };
  const feats = [
    ['Only you see the answers', 'The projector and the phones get an answer only when you show it.', '#ffc940'],
    ['Fair buzz, to the millisecond', 'Every phone’s clock is synced. The earliest press wins, not the fastest network.', '#22e1ff'],
    ['Songs, videos and pictures', 'They are stored on this laptop before the show, so nothing has to load live.', '#3ddc84'],
  ];
  return (
    <main className="app" style={{ display: 'flex', flexWrap: 'wrap', background: 'radial-gradient(900px 600px at 20% 10%, #2a1660 0%, #0e0a22 60%)' }}>
      <div style={{ flex: '999 1 520px', padding: 'clamp(28px, 6vw, 72px) clamp(24px, 6vw, 80px)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 36 }}>
        <div style={{ fontWeight: 800, fontSize: 22, lineHeight: 1, letterSpacing: '.04em' }}>BUZZER <span style={{ color: 'var(--gold)' }}>ROUND</span></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
          <div style={{ display: 'flex', gap: 10 }} aria-hidden="true">
            {[...'HOST'].map((ch, i) => (ch === 'O' ? <span key={i} className="buzzO" style={{ width: 56, height: 56, margin: '5px 8px' }} /> : <span key={i} className="miniTile" style={{ transform: `rotate(${[-6, 4, -3, 7][i]}deg)` }}>{ch}</span>))}
          </div>
          <h1 style={{ fontWeight: 800, fontSize: 'clamp(34px, 4.6vw, 56px)', lineHeight: 1.05, maxWidth: 620 }}>The control room for tonight’s show</h1>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 560 }}>
            {feats.map(([b, s, c]) => (
              <div key={b} style={{ display: 'flex', gap: 14 }}>
                <span style={{ width: 10, height: 10, marginTop: 7, borderRadius: '50%', background: c, flex: 'none' }} />
                <div><b style={{ display: 'block', fontWeight: 700, fontSize: 18, lineHeight: 1.2 }}>{b}</b><span style={{ display: 'block', fontSize: 16, lineHeight: 1.45, color: 'var(--mute)', marginTop: 4 }}>{s}</span></div>
              </div>
            ))}
          </div>
        </div>
        <div className="mono" style={{ fontSize: 14, color: 'var(--faint)' }}>mpanchal.com/buzzer/host</div>
      </div>
      <div style={{ flex: '1 1 420px', display: 'grid', placeItems: 'center', padding: 32, background: 'rgba(10,7,24,.55)', borderLeft: '1px solid rgba(255,255,255,.1)' }}>
        <form onSubmit={(e) => void submit(e)} noValidate style={{ width: 'min(400px, 100%)', display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div>
            <h2 style={{ fontWeight: 800, fontSize: 32, lineHeight: 1.1 }}>Sign in</h2>
            <p style={{ fontSize: 16, lineHeight: 1.45, color: 'var(--mute)', marginTop: 8 }}>One PIN opens the live show and the settings. It stays signed in for 7 days.</p>
          </div>
          <label className="field">PIN
            <input className="inp" type="password" autoComplete="current-password" autoFocus value={pin} onChange={(e) => { setPin(e.target.value); setError(''); }} aria-invalid={!!error} aria-describedby={error ? 'pin-error' : undefined} style={{ minHeight: 54, fontSize: 20, letterSpacing: '.15em' }} />
          </label>
          {error && <p id="pin-error" role="alert" className="err" style={{ padding: '12px 14px', borderRadius: 12, background: 'rgba(255,77,94,.1)', border: '1px solid rgba(255,77,94,.4)' }}>{error}</p>}
          <button type="submit" className="btn gold" disabled={busy} style={{ minHeight: 54, fontSize: 18 }}>{busy ? 'Opening…' : 'Open the control room'}</button>
        </form>
      </div>
    </main>
  );
}
