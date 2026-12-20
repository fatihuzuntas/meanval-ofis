// Üst bar: Meanval logosu ve başlık, kurum çipleri (⌘1–⌘6), kota, arama yeri, Sahne anahtarı ve bağlantı durumu.
import { useEffect, type KeyboardEvent, type ReactElement } from 'react';
import type { BaglantiDurumu } from '../../ortak/kopru.js';
import { KotaCubugu } from '../ortak/KotaCubugu.js';
import type { KurumBilgisi } from '../ortak/kurumlar.js';
import { SahneAnahtari } from '../sahne/SahneKatmani.js';
import { MeanvalLogosu } from '../tasarim/MeanvalLogosu.js';
import { DurumRozeti } from '../tasarim/Rozet.js';
import type { Ton } from '../tasarim/ton.js';
import './kabuk.css';

export function baglantiMetni(b: BaglantiDurumu | null): string {
  if (b === null) return 'Bilinmiyor';
  switch (b.durum) {
    case 'baglaniyor':
      return `Bağlanıyor (deneme ${b.deneme})`;
    case 'bagli':
      return 'Bağlı';
    case 'kopuk':
      return `Bağlantı yok: ${b.neden}; ${Math.round(b.sonrakiDenemeMs / 100) / 10} sn sonra yeniden denenecek`;
    case 'hata':
      return `Hata (${b.kod}): ${b.mesaj}`;
    case 'kapali':
      return 'Kapalı';
  }
}

/** Rozette kısa etiket ve ton; ayrıntı title/aria-label'da. */
export function baglantiRozeti(b: BaglantiDurumu | null): { ton: Ton; etiket: string } {
  if (b === null) return { ton: 'bilinmiyor', etiket: 'Bilinmiyor' };
  switch (b.durum) {
    case 'baglaniyor': return { ton: 'surec', etiket: 'Bağlanıyor' };
    case 'bagli': return { ton: 'iyi', etiket: 'Bağlı' };
    case 'kopuk': return { ton: 'uyari', etiket: 'Bağlantı yok' };
    case 'hata': return { ton: 'hata', etiket: 'Hata' };
    case 'kapali': return { ton: 'durgun', etiket: 'Kapalı' };
  }
}

export interface UstBarProps {
  readonly baslik: string;
  readonly kayitModu: boolean | null;
  readonly baglanti: BaglantiDurumu | null;
  readonly bagli: boolean;
  readonly kurum: string;
  readonly kurumlar: readonly KurumBilgisi[];
  readonly kurumSecimi: readonly string[];
  readonly kurumSec: (id: string) => void;
  /** ⌘K paleti (dalga 2); verilmezse düğme çizilmez. */
  readonly aramaAc?: (() => void) | undefined;
  /** Terminal görünümünü açıp kapatır; verilmezse düğme çizilmez. */
  readonly terminalAc?: (() => void) | undefined;
  readonly terminalAcik?: boolean | undefined;
}

export function UstBar(p: UstBarProps): ReactElement {
  const r = baglantiRozeti(p.baglanti);
  const metin = baglantiMetni(p.baglanti);
  // Seçili kurum çipi taşan şeritte görünür alana gelsin.
  useEffect(() => {
    document.querySelector('.kurum-secici [role="radio"][aria-checked="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [p.kurum]);
  // Ok/Home/End ile çipler arası gezinti; seçim odakla birlikte taşınır.
  function oklaGez(e: KeyboardEvent<HTMLDivElement>) {
    const ids = p.kurumSecimi;
    if (ids.length === 0) return;
    const su = Math.max(0, ids.indexOf(p.kurum));
    let yeni: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') yeni = (su + 1) % ids.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') yeni = (su - 1 + ids.length) % ids.length;
    else if (e.key === 'Home') yeni = 0;
    else if (e.key === 'End') yeni = ids.length - 1;
    else return;
    e.preventDefault();
    const id = ids[yeni];
    if (id === undefined) return;
    p.kurumSec(id);
    const dugmeler = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    dugmeler[yeni]?.focus();
  }
  return (
    <header className="ust-bar">
      <h1><MeanvalLogosu boyut={26} />{p.baslik}</h1>
      {p.kayitModu === false && <div className="kurum-secici" role="radiogroup" aria-label="Kurum" onKeyDown={oklaGez}>
        {p.kurumSecimi.map((id, i) => {
          const bilgi = p.kurumlar.find((k) => k.id === id);
          // Roving tabindex: seçili çip (hiçbiri seçili değilse ilki) sekme durağı.
          const durak = p.kurumSecimi.includes(p.kurum) ? p.kurum === id : i === 0;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={p.kurum === id}
              tabIndex={durak ? 0 : -1}
              className={p.kurum === id ? 't-cip secili' : 't-cip'}
              title={`${bilgi?.ad ?? 'Tümü'}${i < 6 ? ` (⌘${i + 1})` : ''}`}
              onClick={() => p.kurumSec(id)}
            >
              {bilgi !== undefined && <span className="nokta" ref={(el) => { if (el) el.style.background = bilgi.renk; }} aria-hidden="true" />}
              <span className="cip-ad">{bilgi?.ad ?? 'Tümü'}</span>
            </button>
          );
        })}
      </div>}
      {p.kayitModu !== null && <KotaCubugu bagli={p.bagli} />}
      <div className="ust-sag">
        {p.aramaAc !== undefined && (
          <button type="button" className="ikincil kucuk arama-dugmesi" aria-keyshortcuts="Meta+K" onClick={p.aramaAc}>Ara <kbd>⌘K</kbd></button>
        )}
        {p.terminalAc !== undefined && (
          <button type="button" className="ikincil kucuk terminal-anahtari" aria-pressed={p.terminalAcik === true} title="Tam genişlik terminal görünümünü aç ya da kapat" onClick={p.terminalAc}>Terminal</button>
        )}
        <SahneAnahtari />
        <span className="baglanti-durumu" role="status" title={metin} aria-label={`Bağlantı: ${metin}`}>
          <DurumRozeti ton={r.ton} etiket={r.etiket} />
        </span>
        {!p.bagli && <button type="button" className="ikincil" onClick={() => void window.ofis.yenidenBaglan()}>Yeniden bağlan</button>}
      </div>
    </header>
  );
}
