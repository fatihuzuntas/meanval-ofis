// ⌘K komut paleti (V1): yerel modal <dialog>, combobox + listbox (aria-activedescendant). Yalnız açıkken bağlanır;
// RPC yok, dizin Uygulama'nın elindeki veriden kurulur. Eylemler gezinme/ön doldurmadır; onay ya da yazma yok.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import type { LayoutGirdisi } from '@ofis/yerlesim';
import type { KurumBilgisi } from '../ortak/kurumlar.js';
import { useSahneDeposu } from '../sahne/depo.js';
import { dizinKur, duzListe, paletSuz, type PaletEylemi, type PaletOgesi, type SahneKomutu } from './paletDizini.js';

/** Uygulama'ya giden gezinme eylemleri; sahne komutları ve odalar palette depo üstünden işlenir. */
export type GezinmeEylemi = Exclude<PaletEylemi, { tur: 'komut' } | { tur: 'oda' }>;

export interface KomutPaletiOzellikleri {
  readonly sahne: Pick<LayoutGirdisi, 'odalar' | 'calisanlar' | 'projeler'> | null;
  readonly kurumlar: readonly KurumBilgisi[];
  /** Çalışan seçimi (Composer ön doldurma) bağlıysa çalışanlar listelenir. */
  readonly calisanlarDahil: boolean;
  readonly sec: (e: GezinmeEylemi) => void;
  readonly kapat: () => void;
}

function komutUygula(k: SahneKomutu): void {
  const d = useSahneDeposu.getState();
  switch (k) {
    case 'sahne-ac': d.ac(true); return;
    case 'sahne-kapat': d.sinemaDegistir(false); d.ac(false); return;
    case 'ana-ofis': d.ac(true); d.onAyarSec('ana'); return;
    case 'ortak-alanlar': d.ac(true); d.onAyarSec('ortak'); return;
    case 'gunduz': case 'aksam': d.aksamDegistir(); return;
    case 'sinema': d.ac(true); d.sinemaDegistir(true); return;
  }
}

export function KomutPaleti(p: KomutPaletiOzellikleri): ReactElement {
  const kimlik = useId();
  const pencere = useRef<HTMLDialogElement>(null);
  const girdi = useRef<HTMLInputElement>(null);
  /** Basış arka planda (dialog'un kendisinde) mı başladı: girdiden dışarı sürükleme kapatmasın. */
  const arkadaBasildi = useRef(false);
  const [sorgu, setSorgu] = useState('');
  const [etkin, setEtkin] = useState(0);
  const { sahne, kurumlar, calisanlarDahil } = p;

  // Sahne durumu açılış anında okunur; palet açıkken abonelik yok.
  const dizin = useMemo(() => {
    const d = useSahneDeposu.getState();
    return dizinKur({ sahne, kurumlar, sahneAcik: d.acik, aksam: d.aksam, calisanlar: calisanlarDahil });
  }, [sahne, kurumlar, calisanlarDahil]);
  const bolumler = useMemo(() => paletSuz(dizin, sorgu), [dizin, sorgu]);
  const duz = useMemo(() => duzListe(bolumler), [bolumler]);
  const secili = duz[Math.min(etkin, duz.length - 1)];
  const secenekId = (o: PaletOgesi): string => `${kimlik}-${o.id}`;

  // Kapanış söküm sırasında: close() odağı açan öğeye döndürür (düğüm DOM'dan çıkmadan önce).
  useLayoutEffect(() => {
    const d = pencere.current;
    if (d !== null && !d.open) d.showModal();
    girdi.current?.focus();
    return () => {
      if (d?.open === true) d.close();
    };
  }, []);

  useEffect(() => {
    if (secili === undefined) return;
    document.getElementById(secenekId(secili))?.scrollIntoView?.({ block: 'nearest' });
  });

  function uygula(o: PaletOgesi): void {
    const e = o.eylem;
    if (e.tur === 'komut') komutUygula(e.komut);
    else if (e.tur === 'oda') {
      useSahneDeposu.getState().ac(true);
      if (e.kurumId === null) useSahneDeposu.getState().onAyarSec('ortak');
      else p.sec({ tur: 'kurum', kurumId: e.kurumId });
    } else {
      // Sinemada kabuk gizli: sekme/proje/Kişisel/çalışan gezinmesi görünür olsun diye sinemadan çıkılır.
      if (e.tur !== 'kurum') useSahneDeposu.getState().sinemaDegistir(false);
      p.sec(e);
    }
    p.kapat();
  }

  function tus(e: KeyboardEvent<HTMLDialogElement>): void {
    if (e.key === 'Escape') {
      // Sahnenin pencere düzeyi Esc'i (sinemadan çık) tetiklenmez: önce yalnız palet kapanır.
      e.preventDefault();
      e.stopPropagation();
      p.kapat();
      return;
    }
    if (duz.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const adim = e.key === 'ArrowDown' ? 1 : -1;
      setEtkin((i) => (Math.min(i, duz.length - 1) + adim + duz.length) % duz.length);
    } else if (e.key === 'Enter' && secili !== undefined) {
      e.preventDefault();
      uygula(secili);
    }
  }

  return (
    <dialog
      ref={pencere}
      className="komut-paleti"
      aria-label="Komut paleti"
      onKeyDown={tus}
      onCancel={(e) => { e.preventDefault(); p.kapat(); }}
      onMouseDown={(e) => { arkadaBasildi.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && arkadaBasildi.current) p.kapat(); }}
      // Odaklanamayan alana (grup başlığı, boşluk) tıklanınca odak dialog'a düşer; yazma girdiye dönsün.
      onFocus={(e) => { if (e.target === e.currentTarget) girdi.current?.focus(); }}
    >
      <div className="palet-govde">
        <input
          ref={girdi}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${kimlik}-liste`}
          aria-autocomplete="list"
          aria-activedescendant={secili === undefined ? undefined : secenekId(secili)}
          aria-label="Ara: sekme, proje, kurum, çalışan, oda, komut"
          placeholder="Sekme, proje, kurum, çalışan ya da komut ara…"
          autoComplete="off"
          spellCheck={false}
          value={sorgu}
          onChange={(e) => { setSorgu(e.target.value); setEtkin(0); }}
        />
        <div id={`${kimlik}-liste`} role="listbox" aria-label="Sonuçlar" className="palet-liste">
          {bolumler.map((b) => (
            <div key={b.grup} role="group" aria-labelledby={`${kimlik}-g-${b.grup}`}>
              <div id={`${kimlik}-g-${b.grup}`} className="palet-grup" role="presentation">{b.ad}</div>
              {b.ogeler.map((o) => (
                <div
                  key={o.id}
                  id={secenekId(o)}
                  role="option"
                  aria-selected={o === secili}
                  className={o.soluk === true ? 'palet-satir soluk' : 'palet-satir'}
                  onMouseMove={() => { const i = duz.indexOf(o); if (i !== etkin) setEtkin(i); }}
                  onClick={() => uygula(o)}
                >
                  <span className="palet-etiket">{o.etiket}</span>
                  {o.ek !== undefined && <span className="t-meta">{o.ek}</span>}
                  {o.rozet !== undefined && <span className="t-cip palet-rozet">{o.rozet}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
        <p className="t-meta palet-durum" role="status">{duz.length === 0 ? 'Eşleşen yok' : ''}</p>
        <div className="palet-ipucu" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> seç</span><span><kbd>↵</kbd> aç</span><span><kbd>esc</kbd> kapat</span>
        </div>
      </div>
    </dialog>
  );
}
