// Eşleme: QR bağlantısıyla gelen yükle katılım → SAS gösterimi → masaüstü onayı beklenir → etkin.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { EslemeQr } from '@ofis/mobil-protokol';
import { kisaKimlik } from '@ofis/mobil-protokol';
import type { CepDepo } from '../cekirdek/depo.js';
import {
  ESLEME_HATA_METNI,
  eslemeBaslat,
  EslemeHatasi,
  eslemeYokla,
  kayitliSas,
  type EslemeHataKodu,
} from '../cekirdek/esleme.js';
import type { FetchFn } from '../cekirdek/roleIstemci.js';
import { kaliciDepolamaIste } from '../cekirdek/kaliciDepolama.js';
import { useIstemci, useTarayici } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { Serit } from '../bilesenler/Rozet.js';

export type EslemeOrtami = {
  depo: CepDepo;
  fetch: FetchFn;
  saat: () => number;
  kok: string;
  bekle?: (ms: number) => Promise<void>;
};

type Asama =
  | { tur: 'bilgi' }
  | { tur: 'hazirlaniyor' }
  | { tur: 'sas'; sas: string }
  | { tur: 'tamam' }
  | { tur: 'hata'; kod: EslemeHataKodu };

function hataKodu(h: unknown): EslemeHataKodu {
  return h instanceof EslemeHatasi ? h.kod : 'ag_hatasi';
}

export function Esleme(p: {
  qr: EslemeQr | null;
  ilkHata: EslemeHataKodu | null;
  bekleyenVar: boolean;
  ortam: EslemeOrtami;
  onBitti: () => void;
}): ReactElement {
  const [asama, setAsama] = useState<Asama>(() =>
    p.ilkHata !== null ? { tur: 'hata', kod: p.ilkHata } : p.qr !== null || p.bekleyenVar ? { tur: 'hazirlaniyor' } : { tur: 'bilgi' },
  );
  const { qr, bekleyenVar, ortam } = p;
  const istemci = useIstemci();
  const tarayici = useTarayici();
  const [bildirimMesgul, setBildirimMesgul] = useState(false);

  // Eşleme bitti: bildirim izni (kullanıcı hareketiyle) → push aboneliği (röle + E2E push.abone) → devam.
  async function bildirimleAc(): Promise<void> {
    setBildirimMesgul(true);
    try {
      if ((await tarayici.bildirimIzniIste()) === 'granted') {
        const kayit = await tarayici.swKaydi();
        if (kayit !== null) await istemci.pushAbone(kayit.pushManager);
      }
    } catch {
      // abonelik sonra Ayarlar'dan yenilenebilir
    }
    p.onBitti();
  }

  // Katılım tek kullanımlıktır: StrictMode'un çift effect çağrısında yeniden gönderilmesin diye bir kez başlar;
  // ekran kapanınca yalnız durum güncellemesi durur.
  const baslatildi = useRef(false);
  const bagli = useRef(true);
  useEffect(() => {
    bagli.current = true;
    if (!baslatildi.current && p.ilkHata === null && (qr !== null || bekleyenVar)) {
      baslatildi.current = true;
      const ata = (a: Asama) => {
        if (bagli.current) setAsama(a);
      };
      void (async () => {
        try {
          const sas = qr !== null ? (await eslemeBaslat(qr, ortam)).sas : await kayitliSas(ortam.depo);
          if (sas === null) throw new EslemeHatasi('esleme_yok');
          ata({ tur: 'sas', sas });
          await eslemeYokla(ortam, ortam.bekle === undefined ? {} : { bekle: ortam.bekle });
          void kaliciDepolamaIste(ortam.depo, navigator.storage).catch(() => undefined);
          ata({ tur: 'tamam' });
        } catch (h) {
          ata({ tur: 'hata', kod: hataKodu(h) });
        }
      })();
    }
    return () => {
      bagli.current = false;
    };
  }, [p.ilkHata, qr, bekleyenVar, ortam]);

  return (
    <div className="c-ekran c-esleme">
      <div className="c-esleme-ust">
        <span className="c-marka c-marka-buyuk" aria-hidden="true" />
        <h1 className="c-ekran-baslik">Meanval</h1>
      </div>
      {asama.tur === 'bilgi' ? (
        <>
          <p className="c-govde">Bu telefon henüz Mac’e eşlenmedi.</p>
          <ol className="c-adim-listesi">
            <li>Mac’te Meanval Ofis → Bağlantılar → Telefon kartını aç.</li>
            <li>“Telefonu eşle” de; ekranda QR çıkar (5 dk geçerli).</li>
            <li>QR’ı telefon kamerasıyla tara ve bağlantıyı Chrome’da aç.</li>
            <li>İki ekranda aynı 6 haneli kodu gördüğünde Mac’te “Eşleşiyor, onayla” de.</li>
          </ol>
        </>
      ) : null}
      {asama.tur === 'hazirlaniyor' ? (
        <Serit ton="surec" ikon="dongu" rol="status">
          Anahtarlar üretiliyor ve eşleme isteği gönderiliyor…
          {qr === null ? null : ` Mac anahtarı ${kisaKimlik(qr.s)}.`}
        </Serit>
      ) : null}
      {asama.tur === 'sas' ? (
        <>
          <p className="c-govde">Masaüstünde aynı kodu görüyor musun?</p>
          <p className="c-sas" aria-label={`Doğrulama kodu ${asama.sas.split('').join(' ')}`}>
            {asama.sas.slice(0, 3)} {asama.sas.slice(3)}
          </p>
          <Serit ton="uyari" ikon="kalkan">
            Kodlar aynıysa Mac’te “Eşleşiyor, onayla” de. Farklıysa onaylama: biri araya girmiş olabilir.
          </Serit>
          <p className="t-meta" role="status">
            <Ikon ad="saat" /> Masaüstü onayı bekleniyor…
          </p>
        </>
      ) : null}
      {asama.tur === 'tamam' ? (
        <>
          <Serit ton="iyi" rol="status">
            Eşleme tamam. Telefon Mac’e uçtan uca şifreli bağlı.
          </Serit>
          <button type="button" className="c-dugme c-dugme-ana c-dugme-genis" disabled={bildirimMesgul} onClick={() => void bildirimleAc()}>
            <Ikon ad="zil" /> Bildirimleri aç ve devam et
          </button>
          <button type="button" className="c-dugme c-dugme-genis" onClick={p.onBitti}>
            Şimdilik geç <Ikon ad="ok" />
          </button>
        </>
      ) : null}
      {asama.tur === 'hata' ? (
        <>
          <Serit ton="hata" rol="alert">
            {ESLEME_HATA_METNI[asama.kod]}
          </Serit>
          <button type="button" className="c-dugme c-dugme-genis" onClick={p.onBitti}>
            Tamam
          </button>
        </>
      ) : null}
    </div>
  );
}
