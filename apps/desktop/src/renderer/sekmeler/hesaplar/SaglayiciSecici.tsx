import './kart.css';
import { SaglayiciLogosu, SAGLAYICI_ADLARI } from '../../ortak/SaglayiciLogosu.js';
import { SAGLAYICI_SIRASI, type SaglayiciSuzgeci } from './gruplar.js';
import type { SaglayiciOzeti } from './kotaMantik.js';
import type { HesapSaglayicisi } from '../../ortak/SaglayiciLogosu.js';

const SECENEKLER: readonly SaglayiciSuzgeci[] = ['tumu', ...SAGLAYICI_SIRASI];

/** Logolu süzgeç düğmeleri; seçili olan aria-pressed ile bildirilir. */
export function SaglayiciSecici({ secili, sayilar, ozetler, onSec }: {
  secili: SaglayiciSuzgeci;
  sayilar: Readonly<Record<SaglayiciSuzgeci, number>>;
  /** Sağlayıcı başına en yüksek kota kullanımı rozeti. */
  ozetler?: Partial<Record<HesapSaglayicisi, SaglayiciOzeti>>;
  onSec: (s: SaglayiciSuzgeci) => void;
}) {
  return (
    <div className="saglayici-secici" role="group" aria-label="Sağlayıcı süzgeci">
      {SECENEKLER.map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={secili === s}
          aria-label={s === 'tumu' ? `Tüm hesaplar (${sayilar[s]})` : `${SAGLAYICI_ADLARI[s]} hesapları (${sayilar[s]})${ozetler?.[s] === undefined ? '' : `, en yüksek kota kullanımı %${ozetler[s].yuzde}`}`}
          onClick={() => onSec(s)}
        >
          <SaglayiciLogosu saglayici={s} />
          {s === 'tumu' ? 'Tümü' : SAGLAYICI_ADLARI[s]}
          <span className="rozet" aria-hidden="true">{sayilar[s]}</span>
          {s !== 'tumu' && ozetler?.[s] !== undefined && (
            <span className="t-rozet saglayici-ozet" data-ton={ozetler[s].ton} title="En yüksek kota kullanımı">%{ozetler[s].yuzde}</span>
          )}
        </button>
      ))}
    </div>
  );
}
