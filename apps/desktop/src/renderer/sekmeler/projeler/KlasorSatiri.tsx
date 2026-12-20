// Proje klasörü satırı: yol (tek satır, title ile tam), durum rozeti, "Değiştir" ile yol ayarlama.
import { useState } from 'react';
import { ProjeYolAyarlaSonucuSemasi, type PanoKlasorDurumu } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { defterHataMetni } from './defterGorunum.js';
import './projeler.css';

export function KlasorSatiri({ projeId, ad, yol, durum, yenile }: {
  projeId: string;
  ad: string;
  yol: string | null | undefined;
  durum: PanoKlasorDurumu | undefined;
  yenile(): void;
}) {
  const { istemci, kayitModu } = useOfis();
  const [acik, setAcik] = useState(false);
  const [girdi, setGirdi] = useState(yol ?? '');
  const [olustur, setOlustur] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  if (kayitModu || yol === undefined || yol === null) return null;

  async function kaydet(e: React.FormEvent) {
    e.preventDefault();
    if (mesgul || girdi.trim() === '') return;
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('proje.yolAyarla',
      { projeId, yol: girdi.trim(), ...(olustur ? { olustur: true } : {}) }, ProjeYolAyarlaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) { setHata(defterHataMetni(s)); return; }
    setAcik(false);
    yenile();
  }

  const kimlik = `klasor-${projeId}`;
  return (
    <div className="klasor-satiri">
      <div className="klasor-ust">
        <code className="klasor-yol" title={yol}>{yol === '' ? 'Klasör ayarlı değil' : yol}</code>
        {durum === 'yok' && <DurumRozeti ton="uyari" etiket="Klasör yok" kucuk />}
        {durum === 'dizin_degil' && <DurumRozeti ton="hata" etiket="Klasör değil" kucuk />}
        {!acik && <button type="button" className="kucuk ikincil" aria-label={`${ad} · klasörü değiştir`}
          onClick={() => { setGirdi(yol); setAcik(true); }}>Değiştir</button>}
      </div>
      {acik && <form className="klasor-form" onSubmit={e => void kaydet(e)}>
        <label htmlFor={`${kimlik}-yol`}>Klasör yolu</label>
        <input id={`${kimlik}-yol`} value={girdi} onChange={e => setGirdi(e.target.value)} placeholder="~/Documents/Projelerim/proje" />
        <label className="klasor-onay" htmlFor={`${kimlik}-olustur`}>
          <input id={`${kimlik}-olustur`} type="checkbox" checked={olustur} onChange={e => setOlustur(e.target.checked)} />
          Yoksa oluştur (yalnız proje kökü altında)
        </label>
        {hata !== null && <p role="alert" className="hata">{hata}</p>}
        <div className="defter-form-eylem">
          <button type="submit" className="kucuk" disabled={mesgul}>{mesgul ? 'Kaydediliyor…' : 'Kaydet'}</button>
          <button type="button" className="kucuk ikincil" onClick={() => { setAcik(false); setHata(null); }}>Vazgeç</button>
        </div>
      </form>}
    </div>
  );
}
