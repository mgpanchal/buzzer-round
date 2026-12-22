/** The start page: what each person opens. */
export default function Home() {
  const links = [
    ['/buzzer/host/', 'Control room', 'For the host: run the show and write the questions', '#ffc940'],
    ['/buzzer/join/', 'Team buzzer', 'For one phone in each team: scan the QR code on the big screen, or type the team code', '#ff3d9a'],
  ];
  const rot = [-7, 4, -3, 8, 5, -6, 3, -5, 6, -4, 7];
  return (
    <main className="app" style={{ display: 'grid', placeItems: 'center', padding: 24, background: 'radial-gradient(900px 600px at 50% 0%, #2a1660 0%, #0e0a22 62%)' }}>
      <div style={{ width: '100%', maxWidth: 520, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
        <h1 aria-label="Buzzer Round" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, marginBottom: 12 }}>
          {['BUZZER', 'ROUND'].map((w, wi) => (
            <span key={w} aria-hidden="true" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {[...w].map((ch, i) => (ch === 'O' ? <span key={i} className="buzzO" style={{ width: 46, height: 46, margin: '0 9px' }} /> : <span key={i} className="miniTile" style={{ width: 46, height: 54, fontSize: 34, transform: `rotate(${rot[wi * 6 + i]}deg)` }}>{ch}</span>))}
            </span>
          ))}
        </h1>
        {links.map(([href, t, s, c]) => (
          <a key={href} href={href} className="card" style={{ width: '100%', padding: '18px 22px', borderLeft: `5px solid ${c}`, textDecoration: 'none', color: 'var(--text)' }}>
            <b style={{ display: 'block', fontSize: 23, fontWeight: 800 }}>{t}</b>
            <span style={{ fontSize: 16, color: 'var(--mute)' }}>{s}</span>
          </a>
        ))}
      </div>
    </main>
  );
}
