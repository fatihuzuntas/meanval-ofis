// Kişisel finans hareket formu: yeni ekleme ve mevcut satırı aynı `id` ile düzenleme (tek `kfinans.kaydet`).
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { kurusaCevir } from '../../ortak/bicim.js';
import { finansZarfi, type FinansSatiri } from './kfinansVeri.js';
import { istanbulGunu } from './takvimGosterim.js';

const PARA_BIRIMLERI = ['TRY', 'USD', 'EUR'] as const;
const bugun = () => istanbulGunu(Date.now());

/** Kuruşu giriş alanı metnine çevirir (`kurusaCevir`in tersi): 12050 → "120,50", 12000 → "120". */
export function kurustanMetne(kurus: number): string {
  const tam = Math.floor(kurus / 100);
  const kalan = kurus % 100;
  return kalan === 0 ? String(tam) : `${tam},${String(kalan).padStart(2, '0')}`;
}

const bosDeger = { yon: 'gider', tutar: '', paraBirimi: 'TRY', kategori: '', karsiTaraf: '', odeyenKurum: '', not: '' };

function baslangic(s: FinansSatiri | null) {
  if (s === null) return bosDeger;
  return {
    yon: s.yon, tutar: kurustanMetne(s.tutarKurus), paraBirimi: s.paraBirimi, kategori: s.kategori,
    karsiTaraf: s.karsiTaraf ?? '', odeyenKurum: s.odeyenKurum ?? '', not: s.not ?? '',
  };
}

export function FinansFormu({ duzenlenen, kategoriler, kaydedildi, vazgec }: {
  /** `id`: kaydedilen satır (düzenlemede); yeni eklemede null. */
  duzenlenen: FinansSatiri | null; kategoriler: readonly string[]; kaydedildi(id: string | null): void; vazgec(): void;
}) {
  const { istemci } = useOfis();
  const listeKimligi = useId();
  const bolum = useRef<HTMLElement>(null);
  const tutarAlani = useRef<HTMLInputElement>(null);
  // Düzenleme açılınca form tablonun altında kalmasın: görünür alana gelir, odak tutara geçer.
  useEffect(() => {
    if (duzenlenen === null) return;
    bolum.current?.scrollIntoView?.({ block: 'nearest' });
    tutarAlani.current?.focus({ preventScroll: true });
  }, [duzenlenen]);
  // Elle seçilmeyen tarih her çizimde ve kayıtta bugüne tazelenir (uygulama gece yarısını açık geçebilir).
  const [elleTarih, setElleTarih] = useState<string | null>(duzenlenen?.tarih ?? null);
  const [f, setF] = useState(() => baslangic(duzenlenen));
  const [hata, setHata] = useState<string | null>(null);
  const [gonderiyor, setGonderiyor] = useState(false);
  const kurus = kurusaCevir(f.tutar);
  const tarih = elleTarih ?? bugun();
  const gecerli = kurus !== null && f.kategori.trim() !== '' && /^\d{4}-\d{2}-\d{2}$/.test(tarih);
  const birimler = PARA_BIRIMLERI.includes(f.paraBirimi as (typeof PARA_BIRIMLERI)[number]) ? PARA_BIRIMLERI : [...PARA_BIRIMLERI, f.paraBirimi];

  async function kaydet(e: FormEvent) {
    e.preventDefault();
    if (!gecerli || kurus === null || gonderiyor) return;
    setGonderiyor(true);
    try {
      const s = await istemci.cagir('kfinans.kaydet', {
        ...(duzenlenen !== null ? { id: duzenlenen.id } : {}),
        tarih: elleTarih ?? bugun(), yon: f.yon, tutarKurus: kurus, paraBirimi: f.paraBirimi, kategori: f.kategori.trim(),
        odeyenKurum: f.odeyenKurum.trim() === '' ? null : f.odeyenKurum.trim(),
        karsiTaraf: f.karsiTaraf.trim() === '' ? null : f.karsiTaraf.trim(),
        not: f.not.trim() === '' ? null : f.not.trim(), billId: duzenlenen?.billId ?? null,
      }, finansZarfi({ safeParse: (d) => ({ success: true as const, data: d }) }));
      if (s === null) return;
      if (!s.ok) { setHata(hataMetni(s)); return; }
      setHata(null);
      if (duzenlenen === null) setF({ ...f, tutar: '', kategori: '', karsiTaraf: '', not: '' });
      kaydedildi(duzenlenen?.id ?? null);
    } finally {
      setGonderiyor(false);
    }
  }

  const baslik = duzenlenen === null ? 'Hareket ekle' : 'Hareketi düzenle';
  return (
    <section ref={bolum} className="kart" aria-label={baslik}>
      <h3>{baslik}</h3>
      <form onSubmit={(e) => void kaydet(e)}>
        <div className="composer-satir">
          <label>Tarih: <input type="date" value={tarih} onChange={(e) => setElleTarih(e.target.value)} /></label>
          <label>Yön:
            <select value={f.yon} onChange={(e) => setF({ ...f, yon: e.target.value })}>
              <option value="gider">Gider</option><option value="gelir">Gelir</option>
            </select>
          </label>
          <label>Tutar: <input ref={tutarAlani} inputMode="decimal" value={f.tutar} onChange={(e) => setF({ ...f, tutar: e.target.value })} /></label>
          <label>Para birimi:
            <select value={f.paraBirimi} onChange={(e) => setF({ ...f, paraBirimi: e.target.value })}>
              {birimler.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
        </div>
        <div className="composer-satir">
          <label>Kategori: <input list={listeKimligi} value={f.kategori} maxLength={200} onChange={(e) => setF({ ...f, kategori: e.target.value })} /></label>
          <datalist id={listeKimligi}>{kategoriler.map((k) => <option key={k} value={k} />)}</datalist>
          <label>Karşı taraf: <input value={f.karsiTaraf} maxLength={200} onChange={(e) => setF({ ...f, karsiTaraf: e.target.value })} /></label>
          <label>Ödeyen kurum: <input value={f.odeyenKurum} maxLength={160} onChange={(e) => setF({ ...f, odeyenKurum: e.target.value })} /></label>
        </div>
        <label>Not: <input value={f.not} maxLength={2000} onChange={(e) => setF({ ...f, not: e.target.value })} /></label>
        {hata !== null && <p role="alert" className="hata">{hata}</p>}
        <div className="satir-dugmeler">
          <button type="submit" disabled={!gecerli || gonderiyor}>Kaydet</button>
          {duzenlenen !== null && <button type="button" className="ikincil" onClick={vazgec}>Vazgeç</button>}
        </div>
      </form>
    </section>
  );
}
