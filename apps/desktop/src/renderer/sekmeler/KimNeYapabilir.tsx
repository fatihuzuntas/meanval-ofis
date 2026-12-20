// Kim ne yapabilir (plan §23.5): 17 yetenek + MCP satırları, sağlayıcı sütunları, filtre, sıfır token yoklama.
import { useState } from 'react';
import {
  YetenekYoklaSonucuSemasi, type YetenekDurumu, type YetenekSaglayici,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { BosDurum, Yukleniyor } from '../tasarim/Durum.js';
import { zamanMetni } from '../ortak/bicim.js';
import { SAGLAYICI_SIRASI, YetenekSatiriGorunumu } from './yetenek/YetenekSatiriGorunumu.js';
import { DURUM_ETIKETLERI, SAGLAYICI_ETIKETLERI, satirSuz, yoklamaNotlari } from './yetenek/yetenekGosterim.js';
import { yetenekListesiIste } from './yetenek/yetenekListesi.js';

export function KimNeYapabilir({ aktif, onGorevVer }: { aktif: boolean; onGorevVer: (yetenekId: string) => void }) {
  const { istemci } = useOfis();
  const [saglayici, setSaglayici] = useState<YetenekSaglayici | ''>('');
  const [durum, setDurum] = useState<YetenekDurumu | ''>('');
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [notlar, setNotlar] = useState<string[]>([]);
  // Ekran açılışı `tazele`: son yoklama 24 saatten eskiyse host önce sıfır token yoklama yapar.
  const liste = useVeri(() => yetenekListesiIste(istemci), 'yetenek.liste', aktif);

  async function yokla() {
    if (mesgul) return;
    setMesgul(true);
    setHata(null);
    setNotlar([]);
    const s = await istemci.cagir('yetenek.yokla', {}, YetenekYoklaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setHata(hataMetni(s));
      return;
    }
    setNotlar(yoklamaNotlari(s.veri));
    liste.yenile();
  }

  const veri = liste.veri;
  const satirlar = veri === null ? [] : satirSuz(veri.satirlar, saglayici, durum);
  const mcp = veri === null ? [] : satirSuz(veri.mcp, saglayici, durum);
  const baslik = (
    <thead>
      <tr>
        <th>Yetenek</th>{SAGLAYICI_SIRASI.map((s) => <th key={s}>{SAGLAYICI_ETIKETLERI[s]}</th>)}<th>Birincil rota</th><th />
      </tr>
    </thead>
  );

  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi">
        <h2>Kim ne yapabilir</h2>
        <label className="satir-etiketi">Sağlayıcı
          <select value={saglayici} onChange={(e) => setSaglayici(e.target.value as YetenekSaglayici | '')}>
            <option value="">Hepsi</option>
            {SAGLAYICI_SIRASI.map((s) => <option key={s} value={s}>{SAGLAYICI_ETIKETLERI[s]}</option>)}
          </select>
        </label>
        <label className="satir-etiketi">Durum
          <select value={durum} onChange={(e) => setDurum(e.target.value as YetenekDurumu | '')}>
            <option value="">Hepsi</option>
            {(Object.keys(DURUM_ETIKETLERI) as YetenekDurumu[]).map((d) => <option key={d} value={d}>{DURUM_ETIKETLERI[d]}</option>)}
          </select>
        </label>
        <button type="button" disabled={mesgul} onClick={() => void yokla()}>Yokla (sıfır token)</button>
      </div>
      <p className="ipucu">
        "Çalışır" yalnız taze ve kanıtlı yoklamayla görünür; ajanın "yapabilirim" demesi ya da matris iddiası kanıt değildir.
        {veri?.sonYoklama != null ? ` Son yoklama: ${zamanMetni(veri.sonYoklama)}.` : ' Henüz yoklama yapılmadı.'}
      </p>
      {(hata ?? liste.hata) !== null && <p role="alert" className="hata">{hata ?? liste.hata}</p>}
      {notlar.length > 0 && (
        <ul className="uyari-kutusu" role="status" aria-label="Yoklama notları">
          {notlar.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
      {veri === null ? (liste.yukleniyor ? <Yukleniyor metin="Yükleniyor…" satir={4} /> : <BosDurum metin="Veri yok." />) : (
        <>
          <div className="tablo-kaydirma yetenek-tablo" role="region" aria-label="Yetenekler tablosu" tabIndex={0}>
            <table aria-label="Yetenekler">{baslik}<tbody>
              {satirlar.map((s) => <YetenekSatiriGorunumu key={s.id} satir={s} onGorevVer={onGorevVer} />)}
            </tbody></table>
          </div>
          <h3>MCP bağlantıları</h3>
          <div className="tablo-kaydirma yetenek-tablo" role="region" aria-label="MCP yetenekleri tablosu" tabIndex={0}>
            <table aria-label="MCP yetenekleri">{baslik}<tbody>
              {mcp.map((s) => <YetenekSatiriGorunumu key={s.id} satir={s} onGorevVer={onGorevVer} />)}
            </tbody></table>
          </div>
          {satirlar.length + mcp.length === 0 && <BosDurum metin="Filtreye uyan yetenek yok." />}
        </>
      )}
    </div>
  );
}
