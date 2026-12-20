// Fotoğraf ekleyici: galeri (çoklu) + kamera, data: önizleme, kaldır. Yeniden kodlama cekirdek/foto.ts'te.
import { useId, useRef, useState, type ChangeEvent, type ReactElement } from 'react';
import { EK_TEL_ADET, EK_TEL_DOSYA_BAYT } from '@ofis/mobil-protokol';
import { FOTO_HATA_METNI, FotoHatasi, fotoHazirla, type HazirFoto } from '../cekirdek/foto.js';
import { Ikon } from './Ikon.js';

export interface FotoEkleyiciOzellikleri {
  fotolar: HazirFoto[];
  degistir(f: HazirFoto[]): void;
  devreDisi?: boolean;
  mesgul?(m: boolean): void;
  /** Bu gönderimde eklenebilecek en çok fotoğraf (yanıtta görevdeki fotoğraflar düşülür; Mac sınırı 6). */
  enCok?: number;
}

function boyutMetni(bayt: number): string {
  return bayt >= 1024 * 1024 ? `${(bayt / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bayt / 1024))} KB`;
}

export function FotoEkleyici(p: FotoEkleyiciOzellikleri): ReactElement {
  const kimlik = useId();
  const galeri = useRef<HTMLInputElement>(null);
  const kamera = useRef<HTMLInputElement>(null);
  const guncel = useRef(p.fotolar);
  guncel.current = p.fotolar;
  const [hazirlaniyor, setHazirlaniyor] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [uyari, setUyari] = useState<string | null>(null);
  const pasif = p.devreDisi === true || hazirlaniyor;
  const sinir = Math.max(0, Math.min(EK_TEL_ADET, p.enCok ?? EK_TEL_ADET));

  async function sec(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const girdi = e.currentTarget;
    const dosyalar = Array.from(girdi.files ?? []);
    girdi.value = '';
    if (dosyalar.length === 0) return;
    setHata(null);
    setUyari(null);
    const yer = Math.max(0, sinir - guncel.current.length);
    if (dosyalar.length > yer) setUyari(`En çok ${sinir} fotoğraf`);
    const alinacak = dosyalar.slice(0, yer);
    if (alinacak.length === 0) return;
    setHazirlaniyor(true);
    p.mesgul?.(true);
    try {
      for (const d of alinacak) {
        try {
          const f = await fotoHazirla(d, EK_TEL_DOSYA_BAYT);
          p.degistir([...guncel.current, f]);
          guncel.current = [...guncel.current, f];
        } catch (err) {
          setHata(err instanceof FotoHatasi ? FOTO_HATA_METNI[err.kod] : FOTO_HATA_METNI.bicim);
        }
      }
    } finally {
      setHazirlaniyor(false);
      p.mesgul?.(false);
    }
  }

  const adet = p.fotolar.length;
  return (
    <div className="c-foto">
      <input ref={galeri} id={`${kimlik}-galeri`} className="c-foto-girdi" type="file" accept="image/*" multiple tabIndex={-1} aria-hidden="true" onChange={(e) => void sec(e)} />
      <input ref={kamera} id={`${kimlik}-kamera`} className="c-foto-girdi" type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden="true" onChange={(e) => void sec(e)} />
      <div className="c-foto-dugmeler">
        <button type="button" className="c-dugme" disabled={pasif || adet >= sinir} onClick={() => galeri.current?.click()}>
          <Ikon ad="klasor" /> Fotoğraf seç
        </button>
        <button type="button" className="c-dugme" disabled={pasif || adet >= sinir} onClick={() => kamera.current?.click()}>
          <Ikon ad="telefon" /> Kamera
        </button>
      </div>
      <p className="t-meta" aria-live="polite">
        {hazirlaniyor ? 'Hazırlanıyor…' : adet > 0 ? `${adet} fotoğraf eklendi` : sinir === 0 ? `Bu işte en çok ${EK_TEL_ADET} fotoğraf olabilir` : ''}
        {uyari === null ? null : <span> {uyari}</span>}
      </p>
      {hata === null ? null : <p role="alert">{hata}</p>}
      {adet === 0 ? null : (
        <ul className="c-foto-liste" aria-label="Eklenen fotoğraflar">
          {p.fotolar.map((f, i) => (
            <li key={f.kimlik} className="c-foto-oge">
              <img src={f.onizleme} alt={`Fotoğraf ${i + 1}, ${boyutMetni(f.bayt)}`} width={64} height={64} />
              <button
                type="button"
                className="c-foto-kaldir"
                aria-label={`Fotoğraf ${i + 1}'i kaldır`}
                disabled={pasif}
                onClick={() => p.degistir(p.fotolar.filter((x) => x.kimlik !== f.kimlik))}
              >
                <Ikon ad="carpi" /> <span>Kaldır</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
