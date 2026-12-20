// Bekleyen ofis.yaml kalkan onayı bandı/kartı (plan §5.4, d7 yapilandirma.ts:103-110).
// `config.yenidenYukle` bekleyen değişiklikleri (yol, kategori, açıklama, hedef) ve ayraçlı özeti döndürür;
// kullanıcı onaylarsa `config.kalkanOnayla` özetle `kabul`, reddederse `ret` gönderir.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useModRev, useOfis } from '../durum/baglam.js';
import { hataMetni, type Sema } from '../durum/istemci.js';
import './serit.css';
import { Ikon } from '../tasarim/Ikon.js';
import { YapilandirmaUyarisi, type YapilandirmaDosyaHatasi } from './YapilandirmaUyarisi.js';

const OZET_DESENI = /^[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/;

export interface YapilandirmaDegisikligi {
  yol: string;
  kategori: string;
  aciklama: string;
  hedef: string | null;
}

export interface YapilandirmaDurumu {
  durum: string;
  ozet: string | null;
  bekleyenOzet: string | null;
  /** Diskte reddedilmiş değişikliğin özeti; yeniden incelemeye açılabilir. */
  reddedilenOzet?: string | null;
  degisiklikler: YapilandirmaDegisikligi[];
  toplam?: number;
  /** Diskteki ofis.yaml geçersizse satır/alan/mesaj; eski host göndermezse boş. */
  hatalar: YapilandirmaDosyaHatasi[];
}

const GECERSIZ_DURUMLAR = new Set(['gecersiz', 'gecersiz_son_korundu']);

function hatalariOku(ham: unknown): YapilandirmaDosyaHatasi[] {
  if (!Array.isArray(ham)) return [];
  const sonuc: YapilandirmaDosyaHatasi[] = [];
  for (const kalem of ham) {
    const k = nesne(kalem);
    if (k === null || typeof k['yol'] !== 'string' || typeof k['mesaj'] !== 'string') continue;
    const satir = typeof k['satir'] === 'number' && Number.isSafeInteger(k['satir']) && k['satir'] > 0 ? k['satir'] : null;
    sonuc.push({ satir, yol: k['yol'], mesaj: k['mesaj'] });
  }
  return sonuc;
}

// Host `DegisiklikKategorisi` (config/onayBandi.ts) → Türkçe etiket; bilinmeyen tür ham gösterilmez.
const KATEGORI_ETIKETLERI: Readonly<Record<string, string>> = {
  sir_hedefi: 'Sır hedefi',
  kanal_degisikligi: 'Bildirim kanalı',
  kisisel_modul: 'Kişisel modül',
  gizlilik_gevsetme: 'Gizlilik gevşetme',
  kalkan_gevsetme: 'Kalkan gevşetme',
  yetki_genisletme: 'Yetki genişletme',
  kurum_siniri: 'Kurum sınırı',
  genel: 'Genel',
  ag: 'Ağ hedefi',
  komut: 'Komut / çalıştır',
  kalkan: 'Kalkan ayarı',
  kisisel: 'Kişisel modül',
  bildirim: 'Bildirim',
  crm: 'CRM',
  hesap: 'Hesap',
};

function nesne(d: unknown): Record<string, unknown> | null {
  return typeof d === 'object' && d !== null && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}

function ozetOku(d: unknown): string | null | undefined {
  if (d === null) return null;
  return typeof d === 'string' && OZET_DESENI.test(d) ? d : undefined;
}

export const YenidenYukleSonucuSemasi: Sema<YapilandirmaDurumu> = {
  safeParse(d) {
    const o = nesne(d);
    if (o === null || typeof o['durum'] !== 'string') return { success: false };
    const ozet = ozetOku(o['ozet']);
    const bekleyenOzet = ozetOku(o['bekleyenOzet']);
    if (ozet === undefined || bekleyenOzet === undefined || !Array.isArray(o['degisiklikler'])) return { success: false };
    const degisiklikler: YapilandirmaDegisikligi[] = [];
    for (const kalem of o['degisiklikler']) {
      const k = nesne(kalem);
      if (k === null || typeof k['yol'] !== 'string' || typeof k['kategori'] !== 'string' || typeof k['aciklama'] !== 'string') {
        return { success: false };
      }
      const hedef = k['hedef'] === null ? null : typeof k['hedef'] === 'string' ? k['hedef'] : undefined;
      if (hedef === undefined) return { success: false };
      degisiklikler.push({ yol: k['yol'], kategori: k['kategori'], aciklama: k['aciklama'], hedef });
    }
    const toplamHam = o['toplam'] ?? o['toplamDegisiklik'];
    const toplam = typeof toplamHam === 'number' && Number.isSafeInteger(toplamHam) && toplamHam >= degisiklikler.length
      ? toplamHam
      : undefined;
    return {
      success: true,
      data: {
        durum: o['durum'],
        ozet,
        bekleyenOzet,
        degisiklikler,
        hatalar: hatalariOku(o['hatalar']),
        reddedilenOzet: ozetOku(o['reddedilenOzet']) ?? null,
        ...(toplam === undefined ? {} : { toplam }),
      },
    };
  },
};

const KalkanSonucuSemasi: Sema<{ uygulandi: boolean }> = {
  safeParse(d) {
    const o = nesne(d);
    return o !== null && typeof o['uygulandi'] === 'boolean' ? { success: true, data: { uygulandi: o['uygulandi'] } } : { success: false };
  },
};

const ACIK_SINIR = 5; // az değişiklikte liste açık başlar

export function YapilandirmaOnayi({ bagli, onOnaylandi }: { bagli: boolean; onOnaylandi?: () => void }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  const [bekleyen, setBekleyen] = useState<YapilandirmaDurumu | null>(null);
  const [mesgul, setMesgul] = useState(false);
  // Hangi bekleyen özetin listesi açılıp incelendi (özet değişince onay yeniden kilitlenir).
  const [incelenenOzet, setIncelenenOzet] = useState<string | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const [reddedilen, setReddedilen] = useState<string | null>(null);
  const [dosya, setDosya] = useState<Pick<YapilandirmaDurumu, 'durum' | 'hatalar'> | null>(null);
  const etkinRef = useRef(true);
  const yukleniyorRef = useRef(false);

  const yukle = useCallback(async () => {
    if (yukleniyorRef.current) return;
    yukleniyorRef.current = true;
    try {
      const s = await istemci.cagir('config.yenidenYukle', {}, YenidenYukleSonucuSemasi);
      if (!etkinRef.current || s === null) return;
      if (!s.ok) {
        // Test veya yükleyicisiz host (`bilinmeyen_metod` / `config_yok`) sessizce gizlenir.
        setBekleyen(null);
        setDosya(null);
        setReddedilen(null);
        return;
      }
      setReddedilen(s.veri.bekleyenOzet === null ? s.veri.reddedilenOzet ?? null : null);
      setDosya(GECERSIZ_DURUMLAR.has(s.veri.durum) ? { durum: s.veri.durum, hatalar: s.veri.hatalar } : null);
      if (s.veri.bekleyenOzet !== null) {
        setBilgi(null);
        setBekleyen(s.veri);
      } else {
        setBekleyen(null);
      }
    } finally {
      yukleniyorRef.current = false;
    }
  }, [istemci]);

  useEffect(() => {
    etkinRef.current = true;
    return () => {
      etkinRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!bagli) {
      setBekleyen(null);
      setDosya(null);
      return;
    }
    void yukle();
    // Açık pencerede yeni bekleyen onay taleplerini olay akışı ve pencere odağıyla izle (d8 YapilandirmaOnayi.tsx:107).
    const olayCik = olaylar.dinle((o) => {
      if (o.type.startsWith('config.')) void yukle();
    });
    const odakla = () => {
      if (document.visibilityState === 'visible') void yukle();
    };
    window.addEventListener('focus', odakla);
    document.addEventListener('visibilitychange', odakla);
    return () => {
      olayCik();
      window.removeEventListener('focus', odakla);
      document.removeEventListener('visibilitychange', odakla);
    };
  }, [bagli, modRev, olaylar, yukle]);

  async function yenidenIncele() {
    if (reddedilen === null || mesgul) return;
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('config.kalkanOnayla', { ozet: reddedilen, karar: 'yeniden' }, KalkanSonucuSemasi);
    setMesgul(false);
    if (s !== null && !s.ok) setHata(hataMetni(s));
    else if (s !== null && !s.veri.uygulandi) setHata('Reddedilen değişiklik artık geçerli değil; durum yenilendi.');
    await yukle();
  }

  async function kararVer(karar: 'kabul' | 'ret') {
    if (bekleyen === null || bekleyen.bekleyenOzet === null || mesgul) return;
    setMesgul(true);
    setHata(null);
    setBilgi(null);
    const s = await istemci.cagir(
      'config.kalkanOnayla',
      { ozet: bekleyen.bekleyenOzet, karar },
      KalkanSonucuSemasi,
    );
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setHata(hataMetni(s));
      await yukle();
      return;
    }
    if (s.veri.uygulandi) {
      setBekleyen(null);
      setBilgi(karar === 'kabul' ? 'Yapılandırma değişiklikleri onaylandı.' : 'Bekleyen yapılandırma değişiklikleri reddedildi.');
      if (karar === 'kabul') onOnaylandi?.();
      return;
    }
    setHata('Bekleyen yapılandırma değişti; güncel liste yenilendi.');
    await yukle();
  }

  const uyari = dosya === null ? null
    : <YapilandirmaUyarisi durum={dosya.durum} hatalar={dosya.hatalar} kayitModu={kayitModu} />;
  const redNotu = bekleyen !== null || reddedilen === null ? null : (
    <div className="kserit" role="status" aria-label="Reddedilmiş yapılandırma değişikliği">
      <div className="kserit-satir">
        <Ikon ad="ucgen" />
        <span className="kserit-metin">
          ofis.yaml içindeki değişikliği reddettiniz; önceki onaylı yapılandırma sürüyor. Dosyayı düzeltebilir ya da
          değişikliği yeniden inceleyebilirsiniz.
        </span>
        <span className="kserit-eylem">
          <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => void yenidenIncele()}>Yeniden incele</button>
        </span>
      </div>
      {hata !== null && <span role="alert" className="hata"> {hata}</span>}
    </div>
  );
  if (bekleyen === null && bilgi === null) return <>{uyari}{redNotu}</>;
  if (bekleyen === null) {
    return (
      <>
        {uyari}
        {redNotu}
        <div className="kserit" role="status" data-ton="iyi">
          <div className="kserit-satir">
            <Ikon ad="onay" />
            <span className="kserit-metin">{bilgi}</span>
            <span className="kserit-eylem"><button type="button" className="ikincil kucuk" onClick={() => setBilgi(null)}>Kapat</button></span>
          </div>
        </div>
      </>
    );
  }

  const toplamDegisiklik = bekleyen.toplam ?? bekleyen.degisiklikler.length;
  const eksikGosterim = toplamDegisiklik > bekleyen.degisiklikler.length;
  const kisaListe = bekleyen.degisiklikler.length <= ACIK_SINIR;
  const listeGorulmedi = !kisaListe && incelenenOzet !== bekleyen.bekleyenOzet; // uzun listede onay için önce liste açılır

  const kategoriSayilari = new Map<string, number>();
  for (const d of bekleyen.degisiklikler) {
    const e = (Object.hasOwn(KATEGORI_ETIKETLERI, d.kategori) ? KATEGORI_ETIKETLERI[d.kategori] : undefined) ?? 'Diğer';
    kategoriSayilari.set(e, (kategoriSayilari.get(e) ?? 0) + 1);
  }

  return (
    <>
    {uyari}
    <section className="kserit" role="region" aria-label="Yapılandırma onayı">
      <div className="kserit-satir">
        <Ikon ad="ucgen" />
        <h3>Yapılandırma onayı bekliyor</h3>
        <span className="rozet sari">{toplamDegisiklik} değişiklik</span>
        <span className="kserit-eylem">
          <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => void yukle()}>Yeniden denetle</button>
          <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => void kararVer('ret')}>Reddet</button>
          <button type="button" className="kucuk birincil" disabled={mesgul || kayitModu || eksikGosterim || listeGorulmedi}
            aria-describedby={listeGorulmedi ? 'yapilandirma-onay-ipucu' : undefined} onClick={() => void kararVer('kabul')}>
            Değişiklikleri onayla
          </button>
        </span>
      </div>
      {listeGorulmedi && <span className="ipucu" id="yapilandirma-onay-ipucu">Onaylamak için önce değişiklik listesini açın</span>}
      {eksikGosterim && (
        <p role="alert" className="hata">
          Değişikliklerin tamamı seritte gösterilemiyor ({bekleyen.degisiklikler.length}/{toplamDegisiklik}); ofis.yaml düzenlemesini bölün.
        </p>
      )}
      {kayitModu && <p className="ipucu">Kayıt modu açıkken yapılandırma onayı kapalıdır.</p>}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      <details className="kserit-ayrinti" open={kisaListe || incelenenOzet === bekleyen.bekleyenOzet}
        onToggle={(e) => { if (e.currentTarget.open) setIncelenenOzet(bekleyen.bekleyenOzet); }}>
        <summary>Değişiklikleri göster</summary>
        <div className="kserit-satir">
          {[...kategoriSayilari].map(([ad, n]) => <span key={ad} className="rozet">{ad} {n}</span>)}
        </div>
        <p className="ipucu">
          ofis.yaml içinde onay gerektiren alanlar değişti. Onaylanana dek önceki güvenli yapılandırma sürer.
        </p>
        {bekleyen.degisiklikler.length > 0 && (
          <ul aria-label="Onay bekleyen yapılandırma değişiklikleri">
            {bekleyen.degisiklikler.map((d, i) => (
              <li key={`${d.yol}-${i}`}>
                <code>{d.yol}</code>{' '}
                <span className="rozet sari">{(Object.hasOwn(KATEGORI_ETIKETLERI, d.kategori) ? KATEGORI_ETIKETLERI[d.kategori] : undefined) ?? 'Diğer'}</span>{' '}
                {d.aciklama}
                {d.hedef !== null && (
                  <> · Hedef: <code>{kayitModu ? 'Kayıt modunda gizli' : d.hedef}</code></>
                )}
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
    </>
  );
}
