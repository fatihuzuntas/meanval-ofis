// Takvim bağlantı durumu (Mac Takvim, Anımsatıcılar, Google). Yalnız önbelleği okur; izin istemez.
// Google onay akışı Kişisel sekmesindedir; burada yalnız oraya yönlendirilir.
import type { GoogleDurumu, TakvimKaynakDurumu, TakvimListeSonucu } from '@ofis/contracts';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import type { Ton } from '../../tasarim/ton.js';
import {
  GOOGLE_ISTEMCI_YOK_METNI, IZIN_METINLERI, KASA_KILITLI_METNI, TAKVIM_KAPALI_METNI, izinGerekliMi,
} from '../Kisisel/takvimGosterim.js';
import { HAL_ETIKETI, HAL_TONU, takvimKalemi, type TakvimOzeti } from './baglantiDurumu.js';
import { GoogleIstemciFormu } from './GoogleIstemciFormu.js';
import { adimaGit } from './HazirlikOzeti.js';
import { ADIM, TAKVIM_DENENMEDI, TAKVIM_OKUNAMADI } from './metinler.js';

interface SatirVerisi { ton: Ton; etiket: string; not?: string | undefined }

function Satir({ ad, s }: { ad: string; s: SatirVerisi }) {
  return (
    <li className="t-adim" data-ton={s.ton}>
      <div className="t-adim-ust">
        <span className="t-adim-baslik">{ad}</span>
        <DurumRozeti ton={s.ton} etiket={s.etiket} kucuk />
      </div>
      {s.not !== undefined && <p className="t-adim-govde">{s.not}</p>}
    </li>
  );
}

function macSatiri(d: TakvimKaynakDurumu | null | undefined): SatirVerisi {
  if (d === undefined || d === null) return { ton: 'bilinmiyor', etiket: TAKVIM_DENENMEDI };
  if (d === 'tamam') return { ton: 'iyi', etiket: 'Bağlı' };
  if (d === 'bekliyor') return { ton: 'surec', etiket: 'Bekliyor' };
  if (izinGerekliMi(d)) return { ton: 'uyari', etiket: 'Eksik', not: IZIN_METINLERI[d] };
  return { ton: 'hata', etiket: 'Hatalı', not: IZIN_METINLERI[d] };
}

function googleSatiri(g: GoogleDurumu): SatirVerisi {
  if (g.istemci === 'yok') return { ton: 'uyari', etiket: 'Eksik', not: GOOGLE_ISTEMCI_YOK_METNI };
  if (g.akis === 'bekliyor') return { ton: 'surec', etiket: 'Onay bekleniyor' };
  if (g.baglantilar.length === 0) return { ton: 'uyari', etiket: 'Eksik', not: 'Bağlı hesap yok' };
  if (g.baglantilar.some((b) => b.durum === 'yeniden_baglan')) return { ton: 'hata', etiket: 'Hatalı', not: 'Yeniden bağlanmalı' };
  return { ton: 'iyi', etiket: 'Bağlı', not: `${g.baglantilar.length} hesap bağlı` };
}

function Detay({ veri }: { veri: TakvimListeSonucu }) {
  return (
    <>
      <ul className="t-adimlar">
        <Satir ad="Mac Takvim" s={macSatiri(veri.mac?.takvim)} />
        <Satir ad="Anımsatıcılar" s={macSatiri(veri.mac?.animsatici)} />
        <Satir ad="Google" s={googleSatiri(veri.google)} />
      </ul>
      <div className="t-kart-eylem">
        <button type="button" className="ikincil kucuk" onClick={() => adimaGit({ metin: ADIM.takvimAc, sekme: 'kisisel' })}>
          {ADIM.takvimAc}
        </button>
      </div>
    </>
  );
}

export function TakvimKarti({ ozet, google, yenile }: { ozet: TakvimOzeti; google: 'var' | 'yok'; yenile(): void }) {
  const hal = takvimKalemi(ozet).hal;
  const ton = HAL_TONU[hal];
  const etiket = ozet.durum === 'kasa_kilitli' ? 'Kilitli' : HAL_ETIKETI[hal];
  return (
    <section className="t-kart" aria-label="Takvim bağlantıları" data-ton={ton}>
      <div className="t-kart-ust">
        <h4 className="t-kart-baslik">Takvim</h4>
        {ozet.durum !== 'yukleniyor' && <DurumRozeti ton={ton} etiket={etiket} />}
      </div>
      {ozet.durum === 'yukleniyor' && (
        <>
          <p className="t-meta" role="status">Takvim durumu okunuyor…</p>
          <div className="t-iskelet" aria-hidden="true" />
        </>
      )}
      {ozet.durum === 'kapali' && <p className="t-meta" role="status">{TAKVIM_KAPALI_METNI}</p>}
      {ozet.durum === 'kasa_kilitli' && <p className="t-meta" role="status">{KASA_KILITLI_METNI}</p>}
      {ozet.durum === 'hata' && <p className="t-meta" role="status">{TAKVIM_OKUNAMADI}</p>}
      {ozet.durum === 'tamam' && <Detay veri={ozet.veri} />}
      <GoogleIstemciFormu durum={google} yenile={yenile} />
    </section>
  );
}
