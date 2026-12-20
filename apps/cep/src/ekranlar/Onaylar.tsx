// Onaylar: kart (hedef, işlem, etki, kalan süre), Onayla/Reddet. Oturum kapalıysa önce Mac PIN'i (ÇALIŞTIR kartı hariç).
import { useState, type ReactElement } from 'react';
import type { OnayKarti } from '@ofis/mobil-protokol';
import { useAnlik, useIstemci, useSimdi } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { EkranBasligi } from '../bilesenler/Kabuk.js';
import { DurumRozeti, kodMetni, Serit, type Ton } from '../bilesenler/Rozet.js';
import { yoneticiIstekleri } from '../cekirdek/yonetici.js';
import { YoneticiKartlari } from './YoneticiKartlari.js';

const TUR_ETIKETI: Readonly<Record<OnayKarti['tur'], string>> = {
  kalkan: 'Kalkan',
  plan: 'Plan',
  uzaktan: 'Uzaktan istek',
  coolify: 'Coolify',
  calistir: 'Çalıştır',
};
const ETKI: Readonly<Record<OnayKarti['etki'], { etiket: string; ton: Ton }>> = {
  dusuk: { etiket: 'Düşük etki', ton: 'iyi' },
  orta: { etiket: 'Orta etki', ton: 'uyari' },
  yuksek: { etiket: 'Yüksek etki', ton: 'hata' },
};

function kalanMetni(bitis: number, simdi: number): string {
  const dk = Math.max(0, Math.round((bitis - simdi) / 60_000));
  if (dk === 0) return 'süresi doldu';
  return dk < 60 ? `${dk} dk kaldı` : `${Math.floor(dk / 60)} sa ${dk % 60} dk kaldı`;
}

/** Onay kartı; `onKarar` verilirse karar işlem kimliği üst bileşene de bildirilir (kart listeden düşse de izlenir). */
export function OnayKartGorunumu(p: {
  k: OnayKarti;
  simdi: number;
  onKarar?: (islemId: string) => void;
}): ReactElement {
  const { k } = p;
  const istemci = useIstemci();
  const a = useAnlik();
  const [islemId, setIslemIdYerel] = useState<string | null>(null);
  const setIslemId = (id: string): void => {
    setIslemIdYerel(id);
    p.onKarar?.(id);
  };
  const kayit = islemId === null ? undefined : a.islemler[islemId];
  const dolmus = k.bitis <= p.simdi;
  const kilitli = islemId !== null || dolmus;
  const etki = ETKI[k.etki];
  return (
    <article className="c-kart" data-etki={k.etki}>
      <div className="c-kart-ust">
        <DurumRozeti ton="surec" ikon="kalkan" etiket={TUR_ETIKETI[k.tur]} />
        <DurumRozeti ton={etki.ton} etiket={etki.etiket} />
        <span className="t-meta">{kalanMetni(k.bitis, p.simdi)}</span>
      </div>
      <h3 className="c-kart-baslik t-kesik">{k.baslik}</h3>
      <p className="t-meta">Hedef: {k.hedefId}</p>
      {k.ayrinti === '' ? null : <p className="c-govde">{k.ayrinti}</p>}
      <div className="c-eylemler">
        {k.jetonOnayla === undefined ? null : (
          <button
            type="button"
            className="c-dugme c-dugme-ana"
            disabled={kilitli}
            onClick={() => {
              const jeton = k.jetonOnayla;
              if (jeton !== undefined) void istemci.onayKarar(jeton, 'onayla').then(setIslemId);
            }}
          >
            <Ikon ad="onay" /> Onayla
          </button>
        )}
        <button
          type="button"
          className="c-dugme c-dugme-tehlike"
          disabled={kilitli}
          onClick={() => void istemci.onayKarar(k.jetonReddet, 'reddet').then(setIslemId)}
        >
          <Ikon ad="carpi" /> Reddet
        </button>
      </div>
      {kayit === undefined ? null : kayit.durum === 'tamam' || kayit.durum === 'zaten' ? (
        <DurumRozeti ton="iyi" etiket="Karar Mac’te işlendi" />
      ) : kayit.durum === 'ret' || kayit.durum === 'belirsiz' || kayit.durum === 'suresi_doldu' ? (
        <DurumRozeti ton="hata" etiket={kodMetni(kayit.kod) ?? 'Karar işlenemedi'} />
      ) : (
        <DurumRozeti ton="durgun" ikon="saat" etiket="Karar gönderildi; Mac yanıtı bekleniyor" />
      )}
    </article>
  );
}

export function Onaylar(): ReactElement {
  const a = useAnlik();
  const simdi = useSimdi(15_000);
  const kartlar = a.onaylar?.kartlar ?? [];
  const yoneticiVar = yoneticiIstekleri(a).length > 0;
  return (
    <div className="c-ekran">
      <EkranBasligi baslik="Onaylar" geri="daha" />
      {a.mac.cevrimici ? null : (
        <Serit ton="uyari" ikon="bulut">
          Mac çevrimdışı. Kuyrukta bekleyen “Onayla” Mac uyanınca yürütülmez (yalnız “Reddet” yürür); Mac çevrimiçiyken onayla.
        </Serit>
      )}
      <YoneticiKartlari />
      {kartlar.length === 0 ? (
        yoneticiVar ? null : <p className="t-bos">Bekleyen onay yok.</p>
      ) : (
        <ul className="c-kartlar">
          {kartlar.map((k) => (
            <li key={`${k.tur}-${k.hedefId}-${k.jetonReddet}`}>
              <OnayKartGorunumu k={k} simdi={simdi} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
