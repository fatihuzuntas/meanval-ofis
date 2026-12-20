// Görev satırı: tamamla/geri al kutusu; yazılabilirse (Takvim ekranında) satır içi düzenle ve onaylı sil.
import { GOREV_NOTU_SINIRI } from '@ofis/contracts';
import { useId, useRef, useState } from 'react';
import { tarihMetni } from '../../ortak/bicim.js';
import type { GorevYazimi } from './useGorevYazim.js';
import { GOREV_ROZET_METINLERI, gorevDegisimi, gorevGunu, MAC_SALT_OKUNUR_IPUCU, type TakvimGorevi } from './takvimGosterim.js';

const NOT_KIRPIK_IPUCU = 'Not Google’da daha uzun; burada düzenlenemez.';

interface Ozellikler {
  readonly g: TakvimGorevi;
  readonly yazilabilir: boolean;
  readonly yazim: GorevYazimi;
  /** Düzenle ve sil düğmeleri (Takvim ekranı); Bugün özetinde yalnız kutu. */
  readonly duzenlenebilir?: boolean;
  /** Vadesi geçmiş açık görev için "Gecikti" rozeti. */
  readonly gecikti?: boolean;
  readonly rozet?: boolean;
}

function DuzenleFormu({ g, yazim, kapat }: { g: TakvimGorevi; yazim: GorevYazimi; kapat(): void }) {
  const [baslik, setBaslik] = useState(g.baslik.deger);
  const [not, setNot] = useState(g.not?.deger ?? '');
  const [gun, setGun] = useState(gorevGunu(g) ?? '');
  async function kaydet(e: React.FormEvent) {
    e.preventDefault();
    const d = gorevDegisimi(g, { baslik, not, vadeGun: gun });
    if (d === null) return;
    if (Object.keys(d).length === 0 || await yazim.guncelle(g, d)) kapat();
  }
  return (
    <form className="satir-dugmeler" aria-label={`Görevi düzenle: ${g.baslik.deger}`} onSubmit={(e) => void kaydet(e)}>
      <input type="text" value={baslik} maxLength={1024} aria-label="Görev başlığı" onChange={(e) => setBaslik(e.target.value)} />
      <input type="text" value={not} maxLength={GOREV_NOTU_SINIRI} aria-label="Görev notu" placeholder="Not"
        readOnly={g.notKirpildi === true} title={g.notKirpildi === true ? NOT_KIRPIK_IPUCU : undefined}
        onChange={(e) => setNot(e.target.value)} />
      {g.notKirpildi === true && <span className="ipucu">{NOT_KIRPIK_IPUCU}</span>}
      <input type="date" value={gun} aria-label="Görev günü" onChange={(e) => setGun(e.target.value)} />
      <button type="submit" className="kucuk" disabled={yazim.mesgul || baslik.trim() === ''}>Kaydet</button>
      <button type="button" className="ikincil kucuk" onClick={kapat}>Vazgeç</button>
    </form>
  );
}

export function GorevSatiri({ g, yazilabilir, yazim, duzenlenebilir = false, gecikti = false, rozet = false }: Ozellikler) {
  const [duzenle, setDuzenle] = useState(false);
  const pencere = useRef<HTMLDialogElement>(null);
  const baslikId = useId();
  const baslik = g.baslik.deger;
  const ipucu = yazilabilir ? undefined : g.rozet === 'mac' ? MAC_SALT_OKUNUR_IPUCU : 'Bu görev salt okunur';
  async function sil() {
    const ok = await yazim.sil(g);
    if (ok) pencere.current?.close();
  }
  return (
    <li>
      <label className="satir-etiketi" title={ipucu}>
        <input type="checkbox" checked={g.tamamlandi} disabled={!yazilabilir}
          aria-label={`${g.tamamlandi ? 'Geri al' : 'Tamamla'}: ${baslik}`}
          onChange={(e) => void yazim.tamamla(g, e.target.checked)} />
        {g.tamamlandi ? <s>{baslik}</s> : <span>{baslik}</span>}
      </label>
      {!g.tamamlandi && gecikti && <> <span className="rozet sari">Gecikti</span></>}
      {rozet && <> <span className="rozet gri">{GOREV_ROZET_METINLERI[g.rozet]}</span></>}
      {!yazilabilir && g.rozet === 'mac' && <span className="ipucu"> · {MAC_SALT_OKUNUR_IPUCU}</span>}
      {g.not !== null && g.not.deger !== '' && !duzenle && <span className="ipucu"> · {g.not.deger}</span>}
      {duzenlenebilir && yazilabilir && !duzenle && (
        <span className="satir-dugmeler">
          {' '}<button type="button" className="ikincil kucuk" aria-label={`Düzenle: ${baslik}`} onClick={() => setDuzenle(true)}>Düzenle</button>
          <button type="button" className="ikincil kucuk" aria-label={`Sil: ${baslik}`} onClick={() => pencere.current?.showModal()}>Sil</button>
        </span>
      )}
      {duzenle && <DuzenleFormu g={g} yazim={yazim} kapat={() => setDuzenle(false)} />}
      {duzenlenebilir && yazilabilir && (
        <dialog ref={pencere} aria-labelledby={baslikId}>
          <h1 id={baslikId}>Görev silinsin mi?</h1>
          <p>“{baslik}”{gorevGunu(g) !== null && <> ({tarihMetni(gorevGunu(g)!)})</>} Google Görevler'den silinecek.</p>
          <div className="satir-dugmeler">
            <button type="button" className="ikincil" onClick={() => pencere.current?.close()}>Vazgeç</button>
            <button type="button" disabled={yazim.mesgul} onClick={() => void sil()}>Sil</button>
          </div>
        </dialog>
      )}
    </li>
  );
}

/** Görev yazım hatası; izin eksikse Google bağlantısına yönlendirir. */
export function GorevHataKutusu({ yazim, git, gitMetni }: { yazim: GorevYazimi; git(): void; gitMetni: string }) {
  const h = yazim.hata;
  if (h === null) return null;
  return (
    <p role="alert" className="hata">
      {h.metin}{' '}
      {h.yenidenBaglan && <button type="button" className="kucuk" onClick={git}>{gitMetni}</button>}{' '}
      <button type="button" className="ikincil kucuk" onClick={yazim.hatayiKapat}>Kapat</button>
    </p>
  );
}
