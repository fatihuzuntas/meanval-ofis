import { SAGLAYICILAR } from '@ofis/contracts';

export type HesapSaglayicisi = (typeof SAGLAYICILAR)[number];

export const SAGLAYICI_ADLARI: Readonly<Record<HesapSaglayicisi, string>> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Antigravity',
};

const CLAUDE_ACILARI = [0, 30, 60, 90, 120, 150] as const;
const CODEX_ACILARI = [0, 60, 120] as const;

function Sekil({ saglayici }: { saglayici: HesapSaglayicisi | 'tumu' }) {
  switch (saglayici) {
    case 'claude':
      return (
        <g fill="#D97757">
          {CLAUDE_ACILARI.map((a) => (
            <rect key={a} x="11" y="2" width="2" height="20" rx="1" transform={`rotate(${a} 12 12)`} />
          ))}
        </g>
      );
    case 'codex':
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.8">
          {CODEX_ACILARI.map((a) => (
            <ellipse key={a} cx="12" cy="12" rx="4.2" ry="9" transform={`rotate(${a} 12 12)`} />
          ))}
        </g>
      );
    case 'agy':
      return (
        <path
          fill="#4C8DF6"
          d="M12 2C12.6 7.5 16.5 11.4 22 12C16.5 12.6 12.6 16.5 12 22C11.4 16.5 7.5 12.6 2 12C7.5 11.4 11.4 7.5 12 2Z"
        />
      );
    case 'tumu':
      return (
        <g fill="currentColor">
          <rect x="3" y="3" width="8" height="8" rx="2" />
          <rect x="13" y="3" width="8" height="8" rx="2" />
          <rect x="3" y="13" width="8" height="8" rx="2" />
          <rect x="13" y="13" width="8" height="8" rx="2" />
        </g>
      );
  }
}

/** Satır içi SVG sağlayıcı logosu; etiket yoksa süstür. */
export function SaglayiciLogosu(p: { saglayici: HesapSaglayicisi | 'tumu'; boyut?: number; etiket?: string }) {
  const boyut = p.boyut ?? 18;
  const erisim = p.etiket === undefined
    ? { 'aria-hidden': true as const, focusable: 'false' as const }
    : { role: 'img' as const, 'aria-label': p.etiket };
  return (
    <svg
      viewBox="0 0 24 24"
      width={boyut}
      height={boyut}
      className="saglayici-logo"
      data-saglayici={p.saglayici}
      {...erisim}
    >
      <Sekil saglayici={p.saglayici} />
    </svg>
  );
}
