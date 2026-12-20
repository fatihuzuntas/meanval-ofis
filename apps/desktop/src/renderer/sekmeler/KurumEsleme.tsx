// Kurum eşleme kartı (v4 §26.3): öneri Meanval ya da host önerisi; "Diğer" ile mevcut/yeni kurum.
// Renderer yalnız proje kimliği, kart kimliği ve kurum kimliği gönderir; onaysız satır YAML'a yazılmaz.
import { useEffect, useState } from 'react';
import { KurumEslemeKartlariSonucuSemasi, KurumYazimSonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { sahneYenile } from '../durum/sahneGirdisi.js';
import { BosDurum } from '../tasarim/Durum.js';
import { kurumAdi } from '../ortak/kurumlar.js';

const YENI = '__yeni';
const KIMLIK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const AYRILMIS = new Set(['meanval', 'kisisel']);

interface YeniKurum {
  id: string;
  ad: string;
}

export function KurumEsleme({ aktif, onSayi }: { aktif: boolean; onSayi?: (n: number) => void }) {
  const { istemci, kurumlar, kurumBildir } = useOfis();
  const { veri, hata, yenile } = useVeri(
    () => istemci.cagir('kurum.eslemeKartlari', {}, KurumEslemeKartlariSonucuSemasi),
    'kurum-esleme',
    aktif,
  );
  const [secimler, setSecimler] = useState<Record<string, string>>({});
  const [yeniler, setYeniler] = useState<Record<string, YeniKurum>>({});
  const [mesgul, setMesgul] = useState(false);
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [islemHatasi, setIslemHatasi] = useState<string | null>(null);

  const kartlar = veri ?? [];
  useEffect(() => onSayi?.(kartlar.length), [kartlar.length, onSayi]);
  const secim = (kartId: string, onerilen: string) => secimler[kartId] ?? onerilen;

  function yeniGecerli(y: YeniKurum | undefined): y is YeniKurum {
    return y !== undefined && KIMLIK.test(y.id) && !AYRILMIS.has(y.id) && !kurumlar.some((k) => k.id === y.id) && y.ad.trim() !== '';
  }

  async function onayla(kartIdleri: readonly string[]) {
    if (mesgul) return;
    const secilen = kartlar.filter((k) => kartIdleri.includes(k.kartId));
    const yeniKart = secilen.find((k) => secim(k.kartId, k.onerilenKurumId) === YENI);
    const yeni = yeniKart === undefined ? undefined : yeniler[yeniKart.kartId];
    if (yeniKart !== undefined && !yeniGecerli(yeni)) {
      setIslemHatasi('Yeni kurum için geçerli bir kimlik (harf/rakam/-) ve ad girin; "meanval" ve "kisisel" ayrılmıştır.');
      return;
    }
    const eslemeler = secilen.map((k) => ({ projeId: k.projeId, kartId: k.kartId, kurumId: secim(k.kartId, k.onerilenKurumId) === YENI ? (yeni?.id ?? '') : secim(k.kartId, k.onerilenKurumId) }));
    setMesgul(true);
    setIslemHatasi(null);
    setMesaj(null);
    const s = await istemci.cagir('kurum.eslemeOnayla', {
      eslemeler,
      ...(yeni !== undefined && yeniGecerli(yeni) ? { yeniKurum: { id: yeni.id, kurum: { ad: yeni.ad.trim() } } } : {}),
    }, KurumYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setIslemHatasi(hataMetni(s));
      return;
    }
    if (yeni !== undefined && yeniGecerli(yeni)) kurumBildir(yeni.id, yeni.ad.trim());
    setMesaj(`${s.veri.adet} proje eşlendi.`);
    // YAML yazımı olay üretmez; açık sahne yeni kurum rengini host yeniden yükleyince alır (kusur 4).
    sahneYenile();
    yenile();
  }

  const toplu = kartlar.filter((k) => secim(k.kartId, k.onerilenKurumId) !== YENI);
  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi">
        <h2>Kurum eşleme</h2>
        {toplu.length > 1 && (
          <button type="button" disabled={mesgul} onClick={() => void onayla(toplu.map((k) => k.kartId))}>
            Seçili {toplu.length} projeyi onayla
          </button>
        )}
      </div>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {islemHatasi !== null && <p role="alert" className="hata">{islemHatasi}</p>}
      {mesaj !== null && <p role="status" className="basari">{mesaj}</p>}
      {veri !== null && kartlar.length === 0 && <BosDurum ikon="onay" metin="Kurumu belirsiz proje yok." />}
      <ul className="kart-listesi">
        {kartlar.map((k) => {
          const s = secim(k.kartId, k.onerilenKurumId);
          const y = yeniler[k.kartId] ?? { id: '', ad: '' };
          const selectId = `esleme-${k.kartId}`;
          return (
            <li key={k.kartId} className="kart">
              <h3>{k.projeId}</h3>
              {k.yol !== undefined && <p className="ipucu">{k.yol}</p>}
              {k.repoId !== undefined && <p className="ipucu">Repo: {k.repoId}</p>}
              <p>Öneri: <strong>{kurumAdi(kurumlar, k.onerilenKurumId)}</strong></p>
              <label htmlFor={selectId}>Kurum</label>{' '}
              <select id={selectId} value={s} onChange={(e) => setSecimler((m) => ({ ...m, [k.kartId]: e.target.value }))}>
                <option value="meanval">Meanval</option>
                {kurumlar.filter((o) => o.id !== 'meanval').map((o) => <option key={o.id} value={o.id}>Diğer: {o.ad}</option>)}
                <option value={YENI}>Diğer: yeni kurum oluştur…</option>
              </select>
              {s === YENI && (
                <div className="yeni-kurum">
                  <label>Kurum kimliği
                    <input value={y.id} onChange={(e) => setYeniler((m) => ({ ...m, [k.kartId]: { ...y, id: e.target.value.trim() } }))} />
                  </label>
                  <label>Kurum adı
                    <input value={y.ad} onChange={(e) => setYeniler((m) => ({ ...m, [k.kartId]: { ...y, ad: e.target.value } }))} />
                  </label>
                </div>
              )}
              <div className="satir-dugmeler">
                <button type="button" disabled={mesgul} onClick={() => void onayla([k.kartId])}>Onayla</button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
