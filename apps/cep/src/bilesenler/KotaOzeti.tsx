// Kota özeti (Mac'ten): hesap başına sıra, sağlık, pencere kullanımı, sıfırlanma ve limit bitişi. Etiket/e-posta gelmez.
import type { ReactElement } from 'react';
import { useAnlik } from './CepBaglami.js';
import { saatMetni, tarihSaatMetni } from './Rozet.js';

const SAGLAYICI_AD: Readonly<Record<string, string>> = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };

/** `claude-2` → `Claude 2`. */
function hesapAdi(id: string, saglayici: string): string {
  const sira = id.startsWith(`${saglayici}-`) ? id.slice(saglayici.length + 1) : '';
  return `${SAGLAYICI_AD[saglayici] ?? saglayici}${sira === '' ? '' : ` ${sira}`}`;
}

export function KotaOzeti(): ReactElement | null {
  const kota = useAnlik().kota;
  if (kota === null) return null;
  return (
    <details className="t-acilir c-kota">
      <summary>Kota</summary>
      {kota.hesaplar.length === 0 ? (
        <p className="t-meta">Kota bilgisi yok.</p>
      ) : (
        <ul className="c-kartlar c-kota-liste">
          {kota.hesaplar.map((h) => {
            const ad = hesapAdi(h.id, h.saglayici);
            return (
              <li key={h.id} className="c-kota-hesap">
                <p>
                  <strong>{ad}</strong> <span className="t-meta">· {h.saglik}</span>
                </p>
                {h.limitBitis === null ? null : <p className="t-meta">Limit bitişi: {tarihSaatMetni(h.limitBitis)}</p>}
                {h.bayat ? <p className="t-meta">Eski veri; Mac yenileyince güncellenir.</p> : null}
                {h.pencereler.length === 0 ? null : (
                  <ul className="c-kota-pencereler">
                    {h.pencereler.map((p) => {
                      const yuzde = p.kullanim === null ? null : Math.min(100, Math.round(p.kullanim * 100));
                      const etiket = `${ad} ${p.ad} kullanımı`;
                      return (
                        <li key={`${p.grup ?? ''}|${p.ad}`}>
                          <span className="t-kesik">
                            {p.grup === undefined ? '' : `${p.grup} · `}
                            {p.ad}
                          </span>
                          {yuzde === null ? (
                            <span className="t-meta">Bilinmiyor</span>
                          ) : (
                            <>
                              <progress className="c-kota-cubuk" max={100} value={yuzde} aria-label={etiket} />
                              <span className="c-kota-yuzde">%{yuzde}</span>
                            </>
                          )}
                          {p.sifirlanma === null ? null : <span className="t-meta">Sıfırlanma {saatMetni(p.sifirlanma)}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}
