// Kişisel finans görünümü (v4 §27.4): yerel defter + dönemsel toplam + yerel rapor ve hazır sorular.
// Finans verisi hiçbir AI sağlayıcısına gitmez (öneri 2). Yalnız kayıt modu dışı içerikte kurulur.
import { useRef, useState } from 'react';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { aramaAktifMi } from '../../ortak/arama.js';
import { AramaKutusu } from '../../ortak/AramaKutusu.js';
import { paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { FinansFormu } from './FinansFormu.js';
import { FinansRaporu } from './FinansRaporu.js';
import { donemSatirlari, finansSuz, paraBirimleriOf, SECIM_YOK, secimAktifMi, secimGecerli, secimToplami, type FinansSecimi } from './kisiselArama.js';
import { ayDonemi, finansZarfi, raporSemasi, satirListesi, simdikiAy, toplamListesi, type FinansSatiri } from './kfinansVeri.js';
import { FINANS_KAPALI_METNI, KASA_KILITLI, KASA_KILITLI_METNI } from './takvimGosterim.js';

// Ay kaydırma: geçersiz ya da 0001-01..9999-12 dışına çıkan sonuçta null.
export function ayKaydir(ay: string, yon: -1 | 1): string | null {
  if (ayDonemi(ay) === null) return null;
  const yil = Number(ay.slice(0, 4));
  const idx = yil * 12 + (Number(ay.slice(5, 7)) - 1) + yon;
  const y = Math.floor(idx / 12);
  if (y < 1 || y > 9999) return null;
  return `${String(y).padStart(4, '0')}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

export function KisiselFinans({ aktif }: { aktif: boolean }) {
  const { istemci } = useOfis();
  const [ay, setAy] = useState(simdikiAy());
  const [arama, setArama] = useState('');
  const [secim, setSecim] = useState<FinansSecimi>(SECIM_YOK);
  const [duzenlenen, setDuzenlenen] = useState<FinansSatiri | null>(null);
  // Silme iki adımlı: onay seçilen hareketin kimliğine bağlı; süren istekte ikinci gönderim kilitli.
  const [silOnay, setSilOnay] = useState<string | null>(null);
  const [siliniyor, setSiliniyor] = useState(false);
  const [silHata, setSilHata] = useState<string | null>(null);
  const silKilidi = useRef(false);
  // Silinen kimlikler liste yenilenmeden de gizlenir: geciken/hatalı yenilemede satır yeniden işlenemez.
  const [silinenler, setSilinenler] = useState<ReadonlySet<string>>(() => new Set());
  // Dönem değişince artar: geciken silme yanıtı yeni dönemin onay/hata durumunu yazmaz.
  const donemNesli = useRef(0);
  const donem = ayDonemi(ay);
  const anahtar = `kfinans-${ay}`;
  const liste = useVeri(() => (donem === null ? Promise.resolve(null) : istemci.cagir('kfinans.liste', donem, finansZarfi(satirListesi))), anahtar, aktif, ay);
  const toplam = useVeri(() => (donem === null ? Promise.resolve(null) : istemci.cagir('kfinans.toplam', donem, finansZarfi(toplamListesi))), `${anahtar}-t`, aktif, ay);
  const rapor = useVeri(() => istemci.cagir('kfinans.rapor', { ay }, finansZarfi(raporSemasi)), `${anahtar}-r`, aktif && donem !== null, ay);
  const tumSatirlar = donemSatirlari((liste.veri ?? []).filter((x) => !silinenler.has(x.id)), ay);
  const aramaAcik = aramaAktifMi(arama);
  const kategoriler = [...new Set(tumSatirlar.map((x) => x.kategori))].sort((a, b) => a.localeCompare(b, 'tr'));
  const paraBirimleri = paraBirimleriOf(tumSatirlar);
  const etkinSecim = secimGecerli(secim, kategoriler, paraBirimleri);
  // Listeden düşen seçim state'ten de silinir: aynı değer sonradan gelince süzgeç kendiliğinden dönmesin.
  if (liste.veri !== null && etkinSecim !== secim) setSecim(etkinSecim);
  const gorunen = finansSuz(tumSatirlar, arama, etkinSecim);
  const suzmeAcik = aramaAcik || secimAktifMi(etkinSecim);
  const secimToplamlari = suzmeAcik ? secimToplami(gorunen) : [];
  const yenile = () => { liste.yenile(); toplam.yenile(); rapor.yenile(); };
  const hata = liste.hata ?? toplam.hata ?? rapor.hata;
  const hataKodu = liste.hataKodu ?? toplam.hataKodu ?? rapor.hataKodu;
  const kapaliMetni = hataKodu === 'finans_kapali' ? FINANS_KAPALI_METNI : hataKodu === KASA_KILITLI ? KASA_KILITLI_METNI : null;

  function donemDegistir(yeni: string) { donemNesli.current += 1; setAy(yeni); setSecim(SECIM_YOK); setDuzenlenen(null); setSilOnay(null); setSilHata(null); }
  const onceki = ayKaydir(ay, -1);
  const sonraki = ayKaydir(ay, 1);

  function silIste(id: string) { if (!silKilidi.current) { setSilOnay(id); setSilHata(null); } }
  function silVazgec() { if (!silKilidi.current) { setSilOnay(null); setSilHata(null); } }
  async function silOnayla(id: string) {
    if (silKilidi.current || silOnay !== id) return;
    silKilidi.current = true;
    setSiliniyor(true);
    const nesil = donemNesli.current;
    try {
      const s = await istemci.cagirDaralt('kfinans.sil', { id });
      if (s === null) return;
      if (s.ok) setSilinenler((o) => new Set(o).add(id));
      if (nesil !== donemNesli.current) return;
      if (!s.ok) { setSilHata(hataMetni(s)); return; } // onay açık kalır: yeniden denenebilir
      setSilHata(null);
      setSilOnay(null);
      setDuzenlenen((d) => (d?.id === id ? null : d));
      yenile();
    } finally {
      silKilidi.current = false;
      setSiliniyor(false);
    }
  }

  return (
    <section aria-label="Kişisel finans">
      <div className="sekme-basligi">
        <h2>Finans</h2>
        <button type="button" className="ikincil kucuk" disabled={onceki === null} onClick={() => { if (onceki !== null) donemDegistir(onceki); }}>Önceki ay</button>
        <label>Dönem: <input type="month" value={ay} onChange={(e) => donemDegistir(e.target.value)} /></label>
        <button type="button" className="ikincil kucuk" disabled={sonraki === null} onClick={() => { if (sonraki !== null) donemDegistir(sonraki); }}>Sonraki ay</button>
        <AramaKutusu deger={arama} degisti={setArama} ad="Kişisel finansta ara" sonuc={aramaAcik ? gorunen.length : undefined} kisayol={aktif} />
      </div>
      <div className="sekme-basligi">
        <label>Yöne göre: <select value={etkinSecim.yon} onChange={(e) => { const y = e.target.value; setSecim((c) => ({ ...secimGecerli(c, kategoriler, paraBirimleri), yon: y === 'gelir' || y === 'gider' ? y : 'hepsi' })); }}>
          <option value="hepsi">Tümü</option><option value="gelir">Gelir</option><option value="gider">Gider</option>
        </select></label>
        <label>Kategoriye göre: <select value={etkinSecim.kategori} onChange={(e) => { const k = e.target.value; setSecim((c) => ({ ...secimGecerli(c, kategoriler, paraBirimleri), kategori: k })); }}>
          <option value="">Tümü</option>
          {kategoriler.map((k) => <option key={k} value={k}>{k}</option>)}
        </select></label>
        {paraBirimleri.length > 1 && (
          <label>Para birimine göre: <select value={etkinSecim.paraBirimi} onChange={(e) => { const p = e.target.value; setSecim((c) => ({ ...secimGecerli(c, kategoriler, paraBirimleri), paraBirimi: p })); }}>
            <option value="">Tümü</option>
            {paraBirimleri.map((p) => <option key={p} value={p}>{p}</option>)}
          </select></label>
        )}
      </div>
      {kapaliMetni !== null && <p role="status" className="ipucu">{kapaliMetni}</p>}
      {kapaliMetni === null && hata !== null && <p role="alert" className="hata">{hata}</p>}
      {silHata !== null && <p role="alert" className="hata">{silHata}</p>}
      <div className="kart" role="region" aria-label="Dönem toplamı">
        <h3>Toplam</h3>
        {donem !== null && toplam.veri === null ? (
          <p className="ipucu">{toplam.hata !== null ? 'Toplam alınamadı; nedeni yukarıda.' : 'Toplam yükleniyor…'}</p>
        ) : (toplam.veri ?? []).length === 0 ? <p className="ipucu">Bu dönemde hareket yok.</p> : (
          <ul>{(toplam.veri ?? []).map((t) => (
            <li key={t.paraBirimi}>{t.paraBirimi}: gelir {paraMetni(t.gelir, t.paraBirimi)} · gider {paraMetni(t.gider, t.paraBirimi)} · net {t.gelir >= t.gider ? '+' : '−'}{paraMetni(Math.abs(t.gelir - t.gider), t.paraBirimi)}</li>
          ))}</ul>
        )}
        <p className="ipucu">Para birimleri ayrı toplanır; kur uydurulmaz.</p>
      </div>
      {suzmeAcik && tumSatirlar.length > 0 && (
        <div className="ipucu" role="status">
          <p>{gorunen.length} kayıt gösteriliyor (toplam ve rapor tüm dönemi kapsar)</p>
          {secimToplamlari.length > 0 && (
            <ul aria-label="Süzülen kayıtların toplamı">{secimToplamlari.map((t) => (
              <li key={t.paraBirimi}>{t.paraBirimi}: gelir {paraMetni(t.gelirKurus, t.paraBirimi)} · gider {paraMetni(t.giderKurus, t.paraBirimi)} · net {t.netKurus >= 0 ? '+' : '−'}{paraMetni(Math.abs(t.netKurus), t.paraBirimi)}</li>
            ))}</ul>
          )}
        </div>
      )}
      {tumSatirlar.length > 0 && gorunen.length === 0 && <p className="ipucu">Eşleşen yok.</p>}
      {gorunen.length > 0 && (
        <table aria-label="Defter">
          <thead><tr><th>Tarih</th><th>Kategori</th><th>Karşı taraf</th><th>Ödeyen</th><th>Tutar</th><th /></tr></thead>
          <tbody>{gorunen.map((s) => (
            <tr key={s.id}>
              <td>{tarihMetni(s.tarih)}</td><td>{s.kategori}</td><td>{s.karsiTaraf ?? '—'}</td><td>{s.odeyenKurum ?? '—'}</td>
              <td>{s.yon === 'gelir' ? '+' : '−'}{paraMetni(s.tutarKurus, s.paraBirimi)}</td>
              <td>
                <button type="button" className="ikincil kucuk" aria-label={`${s.kategori} hareketini düzenle`} onClick={() => setDuzenlenen(s)}>Düzenle</button>{' '}
                {silOnay === s.id ? (
                  <>
                    <button type="button" className="kucuk" disabled={siliniyor} onClick={() => void silOnayla(s.id)}>Silmeyi onayla</button>{' '}
                    <button type="button" className="ikincil kucuk" disabled={siliniyor} onClick={silVazgec}>Vazgeç</button>
                  </>
                ) : <button type="button" className="ikincil kucuk" disabled={siliniyor} aria-label={`${s.kategori} hareketini sil`} onClick={() => silIste(s.id)}>Sil</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <FinansRaporu rapor={rapor.veri} alinamadi={rapor.hata !== null} />
      <FinansFormu key={duzenlenen?.id ?? 'yeni'} duzenlenen={duzenlenen} kategoriler={kategoriler} kaydedildi={(id) => { setDuzenlenen((d) => (id !== null && d?.id === id ? null : d)); yenile(); }} vazgec={() => setDuzenlenen(null)} />
    </section>
  );
}
