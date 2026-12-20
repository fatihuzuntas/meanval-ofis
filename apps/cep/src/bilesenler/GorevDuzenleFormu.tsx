// Bugün: Google görevini düzenleme alanı (başlık, not, gün) ve iki adımlı silme. Yalnız değişen alanlar gider.
import { useId, useState, type FormEvent, type ReactElement } from 'react';
import { TEL_GOREV_NOTU_SINIRI } from '@ofis/mobil-protokol';
import type { GorevAlanlari } from './CepIstemcisi.js';
import { Ikon } from './Ikon.js';
import { GUN_BICIMI, type Yapilacak } from '../ekranlar/bugunYardimci.js';

/** Formdaki değerlerden yalnız değişenler; boş not ve boş gün temizler (null). */
export function degisenAlanlar(y: Yapilacak, f: { baslik: string; not: string; gun: string }, notDuzenlenir: boolean, baslikGorunur: boolean): GorevAlanlari {
  const a: GorevAlanlari = {};
  const baslik = f.baslik.trim();
  // Gizli başlık telefona gelmez: alan boşsa dokunulmaz.
  if (baslik !== '' && (!baslikGorunur || baslik !== (y.baslik ?? ''))) a.baslik = baslik;
  if (notDuzenlenir && f.not !== (y.not ?? '')) a.not = f.not === '' ? null : f.not;
  const eskiGun = y.vade === null ? '' : GUN_BICIMI.format(y.vade);
  if (f.gun !== eskiGun) a.vadeGun = f.gun === '' ? null : f.gun;
  return a;
}

export function GorevDuzenleFormu(p: {
  y: Yapilacak;
  baslikGorunur: boolean;
  devreDisi: boolean;
  kaydet: (alanlar: GorevAlanlari) => void;
  sil: () => void;
  kapat: () => void;
}): ReactElement {
  const kimlik = useId();
  // Fark açılıştaki görüntüye göre: form açıkken paket tazelense Mac'teki değişiklik geri çevrilmesin.
  const [y] = useState(p.y);
  // Hassas sınıfta not başlık gibi gizlidir: gösterilmez ve gönderilmez.
  const notDuzenlenir = y.notUzun === false && p.baslikGorunur;
  const [baslik, setBaslik] = useState(p.baslikGorunur ? (y.baslik ?? '') : '');
  const [not, setNot] = useState(y.not ?? '');
  const [gun, setGun] = useState(y.vade === null ? '' : GUN_BICIMI.format(y.vade));
  const [silOnayi, setSilOnayi] = useState(false);
  const alanlar = degisenAlanlar(y, { baslik, not, gun }, notDuzenlenir, p.baslikGorunur);
  const bos = Object.keys(alanlar).length === 0;
  const gonder = (e: FormEvent): void => {
    e.preventDefault();
    if (bos || p.devreDisi) return;
    p.kaydet(alanlar);
  };
  return (
    <form className="c-form c-satir-ek" onSubmit={gonder} aria-label="Görevi düzenle">
      <label htmlFor={`${kimlik}-baslik`}>Başlık</label>
      <input
        id={`${kimlik}-baslik`}
        type="text"
        maxLength={300}
        value={baslik}
        placeholder={p.baslikGorunur ? 'Görev başlığı' : 'Başlık gizli; yazarsan değişir'}
        onChange={(e) => setBaslik(e.target.value)}
      />
      {notDuzenlenir ? (
        <>
          <label htmlFor={`${kimlik}-not`}>Not</label>
          <textarea id={`${kimlik}-not`} maxLength={TEL_GOREV_NOTU_SINIRI} value={not} rows={3} onChange={(e) => setNot(e.target.value)} />
        </>
      ) : y.notUzun === true || (y.notUzun === false && !p.baslikGorunur) ? (
        <p className="t-meta">Not uzun ya da gizli; Mac’te düzenlenir.</p>
      ) : null}
      <label htmlFor={`${kimlik}-gun`}>Gün (boş: tarihsiz)</label>
      <input id={`${kimlik}-gun`} type="date" value={gun} onChange={(e) => setGun(e.target.value)} />
      <div className="c-eylemler">
        <button type="submit" className="c-dugme c-dugme-ana" disabled={bos || p.devreDisi}>
          <Ikon ad="onay" /> Kaydet
        </button>
        <button type="button" className="c-dugme" onClick={p.kapat}>
          Vazgeç
        </button>
        {silOnayi ? null : (
          <button type="button" className="c-dugme" disabled={p.devreDisi} onClick={() => setSilOnayi(true)}>
            Sil
          </button>
        )}
      </div>
      {silOnayi ? (
        <div className="c-eylemler" role="group" aria-label="Silme onayı">
          <span className="t-meta">Görev Google’dan silinsin mi?</span>
          <button type="button" className="c-dugme c-dugme-tehlike" disabled={p.devreDisi} onClick={p.sil}>
            Evet, sil
          </button>
          <button type="button" className="c-dugme" onClick={() => setSilOnayi(false)}>
            Hayır
          </button>
        </div>
      ) : null}
    </form>
  );
}
