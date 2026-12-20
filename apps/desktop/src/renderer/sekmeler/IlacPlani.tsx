// İlaç planı formu ve kanal denemesi (v4 §27.1): plan `hatirlatma.kaydet`, deneme `hatirlatma.dene` ile gider.
// Yalnız Kişisel sekmesinin kayıt modu dışı içeriğinde kurulur; ad/doz/not form durumunda kayıt modu açılınca söküldüğü için kalmaz.
import { useState, type FormEvent } from 'react';
import {
  HatirlatmaDeneSonucuSemasi, HatirlatmaYazimSonucuSemasi, type HatirlatmaKanali,
} from '@ofis/contracts';
import { useOfis } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { HATIRLATMA_DILIM_ETIKETLERI, type HatirlatmaDilimi } from '../ortak/hatirlatma.js';
import { telegramAcik } from '../ozellikler.js';
import { PolitikaKabulu } from './PolitikaKarti.js';

const KANAL_ETIKETLERI: Readonly<Record<HatirlatmaKanali, string>> = { mac: 'Mac bildirimi', telegram: 'Telegram' };
const DILIMLER = Object.keys(HATIRLATMA_DILIM_ETIKETLERI) as HatirlatmaDilimi[];

interface Form {
  ad: string;
  doz: string;
  not: string;
  dilim: HatirlatmaDilimi;
  saat: string;
  kanallar: readonly HatirlatmaKanali[];
}
const BOS: Form = { ad: '', doz: '', not: '', dilim: 'sabah', saat: '08:00', kanallar: ['mac'] };

/** Form → `hatirlatma.kaydet` parametresi; boş doz/not hiç gönderilmez. */
export function planParametresi(f: Form) {
  const doz = f.doz.trim();
  const not = f.not.trim();
  return {
    dilim: f.dilim,
    zamanlama: { saat: f.saat, ...(f.kanallar.length > 0 ? { kanallar: [...f.kanallar] } : {}) },
    saglik: { ad: f.ad.trim(), ...(doz !== '' ? { doz } : {}), ...(not !== '' ? { not } : {}) },
    etkin: true,
  };
}

export function IlacPlani({ kaydedildi }: { kaydedildi(): void }) {
  const { istemci } = useOfis();
  const [f, setF] = useState<Form>(BOS);
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const gecerli = f.ad.trim() !== '' && /^([01]\d|2[0-3]):[0-5]\d$/.test(f.saat) && f.kanallar.length > 0;

  function kanalDegis(k: HatirlatmaKanali, acik: boolean) {
    setF((o) => ({ ...o, kanallar: acik ? [...o.kanallar.filter((x) => x !== k), k] : o.kanallar.filter((x) => x !== k) }));
  }

  async function kaydet(e: FormEvent) {
    e.preventDefault();
    if (!gecerli || mesgul) return;
    setMesgul(true);
    setHata(null);
    setBilgi(null);
    const s = await istemci.cagir('hatirlatma.kaydet', planParametresi(f), HatirlatmaYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setHata(hataMetni(s));
      return;
    }
    setF(BOS);
    setBilgi('Plan kaydedildi.');
    kaydedildi();
  }

  async function dene() {
    setMesgul(true);
    setHata(null);
    setBilgi(null);
    const s = await istemci.cagir('hatirlatma.dene', {}, HatirlatmaDeneSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setHata(hataMetni(s));
      return;
    }
    const dogrulanmis = s.veri.kanallar.filter((k) => k.dogrulandi).map((k) => KANAL_ETIKETLERI[k.kanal]);
    const eksik = s.veri.kanallar.filter((k) => !k.dogrulandi).map((k) => KANAL_ETIKETLERI[k.kanal]);
    setBilgi(
      s.veri.denemeler.length === 0
        ? 'Doğrulanmış kanal yok; deneme bildirimi gönderilmedi.'
        : `Deneme bildirimi ${s.veri.denemeler.length} kanala kuyruğa alındı (${dogrulanmis.join(', ')}).`,
    );
    if (eksik.length > 0) setHata(`Doğrulanmamış kanal: ${eksik.join(', ')}. Kanal ayarını ve alıcı kabulünü tamamla.`);
  }

  return (
    <section className="kart" aria-label="İlaç planı">
      <h3>Plan ekle</h3>
      <PolitikaKabulu kanal="mac" onKabulEdildi={() => void dene()} />
      <form onSubmit={(e) => void kaydet(e)}>
        <div className="composer-satir">
          <label>İlaç adı: <input value={f.ad} maxLength={120} onChange={(e) => setF({ ...f, ad: e.target.value })} /></label>
          <label>Doz: <input value={f.doz} maxLength={300} onChange={(e) => setF({ ...f, doz: e.target.value })} /></label>
          <label>Dilim:
            <select value={f.dilim} onChange={(e) => setF({ ...f, dilim: e.target.value as HatirlatmaDilimi })}>
              {DILIMLER.map((d) => <option key={d} value={d}>{HATIRLATMA_DILIM_ETIKETLERI[d]}</option>)}
            </select>
          </label>
          <label>Saat: <input type="time" value={f.saat} onChange={(e) => setF({ ...f, saat: e.target.value })} /></label>
        </div>
        <label>Not: <input value={f.not} maxLength={1000} onChange={(e) => setF({ ...f, not: e.target.value })} /></label>
        <fieldset>
          <legend>Kanallar</legend>
          {(Object.keys(KANAL_ETIKETLERI) as HatirlatmaKanali[]).filter((k) => k !== 'telegram' || telegramAcik()).map((k) => (
            <label key={k}>
              <input type="checkbox" checked={f.kanallar.includes(k)} onChange={(e) => kanalDegis(k, e.target.checked)} /> {KANAL_ETIKETLERI[k]}
            </label>
          ))}
        </fieldset>
        {hata !== null && <p role="alert" className="hata">{hata}</p>}
        {bilgi !== null && <p role="status" className="basari">{bilgi}</p>}
        <div className="satir-dugmeler">
          <button type="submit" disabled={!gecerli || mesgul}>Planı kaydet</button>
          <button type="button" className="ikincil" disabled={mesgul} onClick={() => void dene()}>Deneme bildirimi</button>
        </div>
      </form>
    </section>
  );
}
