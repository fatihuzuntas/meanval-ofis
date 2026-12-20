// Ajanın seçenekli sorusu: her soru için seçenek düğmeleri (tek ya da çok seçim); telefon ve masaüstü işlerinde ortak.
import type { ReactElement } from 'react';
import type { IsSorusu } from '@ofis/mobil-protokol';

/** Bir seçeneği açıp kapatır; tek seçimli soruda öncekini değiştirir. */
export function secimDegistir(soru: IsSorusu, eski: readonly (readonly string[])[], i: number, etiket: string): string[][] {
  const yeni = soru.sorular.map((_, j) => [...(eski[j] ?? [])]);
  const liste = yeni[i] ?? [];
  const var_ = liste.includes(etiket);
  yeni[i] = soru.sorular[i]?.coklu === true ? (var_ ? liste.filter((x) => x !== etiket) : [...liste, etiket]) : var_ ? [] : [etiket];
  return yeni;
}

export function SoruSecimi(p: { soru: IsSorusu; secimler: readonly string[][]; sec: (i: number, etiket: string) => void }): ReactElement {
  return (
    <div className="c-soru">
      {p.soru.sorular.map((q, i) => (
        <fieldset key={`${i}-${q.soru}`} className="c-soru-grup">
          <legend>
            {q.baslik === undefined ? null : <strong>{q.baslik} · </strong>}
            {q.soru}
            {q.coklu ? <span className="t-meta"> (birden çok seçilebilir)</span> : null}
          </legend>
          {q.secenekler.map((s, j) => (
            <button
              key={`${j}-${s.etiket}`}
              type="button"
              className="c-secenek"
              aria-pressed={p.secimler[i]?.includes(s.etiket) ?? false}
              onClick={() => p.sec(i, s.etiket)}
            >
              <span>{s.etiket}</span>
              {s.aciklama === undefined ? null : <span className="t-meta">{s.aciklama}</span>}
            </button>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
