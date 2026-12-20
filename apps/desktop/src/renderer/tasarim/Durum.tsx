// Ortak boş, yükleniyor ve hata durumları: ekranlar aynı görsel dili kullanır (bilesenler.css .t-bos, .t-iskelet, .t-hata-seridi).
import type { ReactElement, ReactNode } from 'react';
import { Ikon, type IkonAdi } from './Ikon.js';

/** Boş durum: metin birebir korunur; ikon süs, başlık ve eylem isteğe bağlı. */
export function BosDurum(p: { metin: ReactNode; baslik?: string | undefined; ikon?: IkonAdi | undefined; eylem?: ReactNode }): ReactElement {
  return (
    <div className="t-bos">
      {p.ikon !== undefined && <Ikon ad={p.ikon} boyut={20} />}
      {p.baslik !== undefined && <p className="t-bos-baslik">{p.baslik}</p>}
      <p>{p.metin}</p>
      {p.eylem}
    </div>
  );
}

/** Yükleniyor: görünür metin canlı bölgede kalır (testler metni arar), altında iskelet satırları. */
export function Yukleniyor(p: { metin: string; satir?: number | undefined }): ReactElement {
  const satir = Math.max(1, Math.min(p.satir ?? 2, 6));
  return (
    <div className="t-yukleniyor">
      <p role="status" className="ipucu">{p.metin}</p>
      {Array.from({ length: satir }, (_, i) => <div key={i} className="t-iskelet" aria-hidden="true" />)}
    </div>
  );
}

/** Hata şeridi: ikon + metin + isteğe bağlı "Yeniden dene" ve "Kapat". */
export function HataSeridi(p: { metin: ReactNode; yenidenDene?: (() => void) | undefined; kapat?: (() => void) | undefined; mesgul?: boolean | undefined }): ReactElement {
  return (
    <div className="t-hata-seridi" role="alert">
      <Ikon ad="carpi" boyut={16} />
      <span className="t-hata-seridi-metin">{p.metin}</span>
      {(p.yenidenDene !== undefined || p.kapat !== undefined) && (
        <span className="t-hata-seridi-eylem">
          {p.yenidenDene !== undefined && <button type="button" className="kucuk" disabled={p.mesgul === true} onClick={p.yenidenDene}>Yeniden dene</button>}
          {p.kapat !== undefined && <button type="button" className="kucuk ikincil" onClick={p.kapat}>Kapat</button>}
        </span>
      )}
    </div>
  );
}
