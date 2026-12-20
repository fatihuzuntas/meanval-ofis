// Durum rozeti, nokta ve sayaç şeridi: renk tek başına anlam taşımaz (ikon + metin).
import type { ReactElement } from 'react';
import { Ikon, TON_IKONU, type IkonAdi } from './Ikon.js';
import type { Ton } from './ton.js';

export function DurumRozeti(p: { ton: Ton; etiket: string; ikon?: IkonAdi; kucuk?: boolean }): ReactElement {
  return (
    <span className={p.kucuk === true ? 't-rozet t-rozet-kucuk' : 't-rozet'} data-ton={p.ton}>
      <Ikon ad={p.ikon ?? TON_IKONU[p.ton]} boyut={14} />
      {p.etiket}
    </span>
  );
}

/** Süs amaçlı ton ikonu; anlam yanındaki metinde. */
export function DurumNoktasi(p: { ton: Ton }): ReactElement {
  return (
    <span className="t-nokta" data-ton={p.ton}>
      <Ikon ad={TON_IKONU[p.ton]} boyut={14} />
    </span>
  );
}

export interface SayacKalemi {
  ton: Ton;
  sayi: number;
  etiket: string;
  ikon?: IkonAdi;
}

export function SayacSeridi(p: { kalemler: readonly SayacKalemi[]; etiket: string }): ReactElement {
  return (
    <ul className="t-sayaclar" aria-label={p.etiket}>
      {p.kalemler.map((k) => (
        <li key={`${k.ton}-${k.etiket}`} className="t-sayac" data-ton={k.ton} data-sifir={String(k.sayi === 0)}>
          <Ikon ad={k.ikon ?? TON_IKONU[k.ton]} boyut={16} />
          <strong className="t-sayac-sayi">{k.sayi}</strong>
          <span className="t-sayac-etiket">{k.etiket}</span>
        </li>
      ))}
    </ul>
  );
}
