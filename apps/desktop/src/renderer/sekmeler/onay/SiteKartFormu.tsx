// Yeni site fiyat kartı formu: müşteri varsa Showcase ana teklif taslağı, yoksa yalnız yerel onay. Müşterili kartta da
// yerel onay ikinci düğmedir (Showcase v6 öncesi ya da yansıma bayatken ana teklif yazılamaz; kart kilitlenmesin).
import { useId, useState } from 'react';
import { MusteriListeSonucuSemasi, type OneriGirdisi, type SiteFiyatVerisi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { FaturaliKutusu } from './FaturaliKutusu.js';
import { kurusMetni, tutarKurusu } from './onayMantik.js';
import { bugunGunu } from '../../ortak/kurGosterim.js';

const YEREL = "Yalnız yerel onay (Showcase'e yazılmaz)";

export function SiteKartFormu({ veri: v, mesgul, gonder, musteriId, musteriAdi }: {
  veri: SiteFiyatVerisi; mesgul: boolean; gonder: (g: OneriGirdisi) => void; musteriId: string | null; musteriAdi: string | null;
}) {
  const { istemci, kayitModu } = useOfis();
  const kimlik = useId();
  const [tutar, setTutar] = useState('');
  const [faturali, setFaturali] = useState(false);
  const [baslik, setBaslik] = useState(v.etiket);
  const [gecerlilik, setGecerlilik] = useState('');
  const [secilen, setSecilen] = useState('');
  const [hata, setHata] = useState('');
  // Kart müşteriliyse seçim kilitli ve liste istenmez; müşterisizde yalnız etkin müşteriler seçilebilir.
  const liste = useVeri(() => istemci.cagir('musteri.liste', { kapsam: 'etkin' }, MusteriListeSonucuSemasi), 'onay-site-musteriler', !kayitModu && musteriId === null);
  const hedef = musteriId ?? (secilen === '' ? null : secilen);
  // Kart varlığı "<müşteri> · <iş adı>"; müşteri satırında yalnız müşteri adı görünür.
  const kartMusterisi = musteriAdi?.endsWith(` · ${v.etiket}`) === true ? musteriAdi.slice(0, -` · ${v.etiket}`.length) : musteriAdi;
  function hazirla(yerel = false) {
    setHata('');
    const miktar = tutarKurusu(tutar);
    if (miktar === null) return setHata('Bedeli gir; öneriyi kullanabilirsin.');
    if (hedef === null || yerel) return gonder({ eylem: 'site_fiyat_onayi', tutar: miktar, faturali });
    if (baslik.trim() === '') return setHata('Teklif başlığı gerekli.');
    gonder({ eylem: 'showcase_ana_teklif', tutar: miktar, faturali, baslik: baslik.trim(), gecerlilik: gecerlilik === '' ? null : gecerlilik, ...(musteriId === null ? { musteriId: hedef } : {}) });
  }
  const alan = (ad: string) => `${kimlik}-${ad}`;
  return <div>
    <label htmlFor={alan('bedel')}>Bedel (KDV hariç)<input id={alan('bedel')} inputMode="decimal" autoComplete="off" value={tutar} onChange={(e) => setTutar(e.target.value)} /></label>
    <button type="button" className="ikincil" onClick={() => setTutar(kurusMetni(v.onerilenKurus))}>Öneriyi kullan</button>
    <FaturaliKutusu faturali={faturali} setFaturali={setFaturali} net={tutarKurusu(tutar)} bp={v.kdvOraniBp} para={v.paraBirimi} />
    {musteriId !== null
      ? <p>Müşteri: <strong>{kartMusterisi ?? 'Kartın müşterisi'}</strong></p>
      : <label htmlFor={alan('musteri')}>Müşteri (Showcase'te kayıtlı olmalı)
        <select id={alan('musteri')} value={secilen} onChange={(e) => setSecilen(e.target.value)}>
          <option value="">Müşteri seçme (yalnız yerel)</option>
          {liste.veri?.musteriler.map((m) => <option key={m.id} value={m.id}>{m.sirket === null ? m.ad : `${m.ad} · ${m.sirket}`}</option>)}</select></label>}
    {musteriId === null && liste.hata !== null && <p role="alert">{liste.hata}</p>}
    {hedef !== null && <>
      <label htmlFor={alan('baslik')}>Teklif başlığı<input id={alan('baslik')} maxLength={300} value={baslik} onChange={(e) => setBaslik(e.target.value)} /></label>
      <label htmlFor={alan('gecerlilik')}>Geçerlilik (isteğe bağlı)<input id={alan('gecerlilik')} type="date" min={bugunGunu()} value={gecerlilik} onChange={(e) => setGecerlilik(e.target.value)} /></label></>}
    {hata !== '' && <p role="alert">{hata}</p>}
    <button type="button" disabled={mesgul} onClick={() => hazirla()}>{hedef === null ? YEREL : 'Showcase\'e ana teklif yaz'}</button>
    {musteriId !== null && <> <button type="button" className="ikincil" disabled={mesgul} onClick={() => hazirla(true)}>{YEREL}</button></>}
  </div>;
}
