// Bağlantılar sekmesi: telefon PIN’i, Meanval Cep eşlemesi ve Coolify anahtarları uygulama içinden kurulur.
// Telegram kartı (bot, sohbet eşlemesi) yalnız TELEGRAM_ACIK açıkken görünür; kapalıyken yalnız PIN kartı.
// Host sırrı Keychain'e yazar; renderer'a yalnız var/yok, bot adı, sohbet ••son4 ve panel durumu döner.
// Kayıt modunda sekme kapalıdır ve hiçbir `baglanti.*` / `takvim.liste` çağrısı yapılmaz; yalnız telefon
// iptali açıktır (`mobil.durum` + `mobil.cihazIptal`). Normal modda en altta "Kaynak durumu" (bellek/disk ölçümleri
// ve günlük, kökteki `kaynak.durum` yoklamasından; kayıt modunda kaynak şeridinin "Ayrıntı"sı yeter).
import type { ReactNode } from 'react';
import { BaglantiDurumSonucuSemasi, TakvimListeSonucuSemasi } from '@ofis/contracts';
import { useModRev, useOfis, useVeri } from '../durum/baglam.js';
import { KaynakBolumu } from '../ortak/KaynakSeridi.js';
import { telegramAcik } from '../ozellikler.js';
import { BosDurum, Yukleniyor } from '../tasarim/Durum.js';
import { Ikon, type IkonAdi } from '../tasarim/Ikon.js';
import { vurguRef } from '../tasarim/vurgu.js';
import {
  hazirlikKalemleri, hazirlikOrani, type HazirlikKalemi, type TakvimOzeti,
} from './baglantilar/baglantiDurumu.js';
import { CoolifyKarti } from './baglantilar/CoolifyKarti.js';
import { HazirlikOzeti } from './baglantilar/HazirlikOzeti.js';
import { GRUP_ADI, GRUP_ETKIN_DEGIL, KAYIT_MODU_KAPALI } from './baglantilar/metinler.js';
import { PinKarti } from './baglantilar/PinKarti.js';
import { ShowcaseKarti } from './baglantilar/ShowcaseKarti.js';
import { TakvimKarti } from './baglantilar/TakvimKarti.js';
import { DURUM_YOKLAMA_MS, TelefonKarti, TelefonKayitModu, useMobilDurum } from './baglantilar/TelefonKarti.js';
import { TelegramKarti } from './baglantilar/TelegramKarti.js';

export function Baglantilar({ aktif }: { aktif: boolean }) {
  const { istemci, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  if (!aktif) return null;
  if (kayitModu) {
    return (
      <div className="sekme-icerigi">
        <div className="sekme-basligi"><h2>Bağlantılar</h2></div>
        <div role="status"><BosDurum metin={KAYIT_MODU_KAPALI} ikon="kalkan" /></div>
        <TelefonKayitModu />
      </div>
    );
  }
  return <BaglantiIcerigi key={JSON.stringify([modRev, kayitModu])} />;
}

// Grup başlığı vurgusu jeton değişkeninden gelir (tema ile birlikte değişir).
const GRUP_VURGUSU = {
  mesajlasma: 'var(--t-surec-dolu)',
  sunucular: 'var(--t-sg-claude-dolu)',
  takvim: 'var(--t-iyi-dolu)',
  diger: 'var(--t-durgun-dolu)',
} as const;
const GRUP_IKONU: Record<HazirlikKalemi['grup'], IkonAdi> = {
  mesajlasma: 'mesaj', sunucular: 'sunucu', takvim: 'takvim', diger: 'vitrin',
};

function Grup({ grup, kalemler, children }: { grup: HazirlikKalemi['grup']; kalemler: readonly HazirlikKalemi[]; children: ReactNode }) {
  const { hazir, toplam } = hazirlikOrani(kalemler.filter((k) => k.grup === grup));
  return (
    <section className="t-grup">
      <div className="t-grup-ust" ref={vurguRef(GRUP_VURGUSU[grup])}>
        <Ikon ad={GRUP_IKONU[grup]} />
        <h3 className="t-grup-baslik">{GRUP_ADI[grup]}</h3>
        <span className="t-grup-ozet">{toplam === 0 ? GRUP_ETKIN_DEGIL : `${hazir}/${toplam} hazır`}</span>
      </div>
      {children}
    </section>
  );
}

function BaglantiIcerigi() {
  const { istemci } = useOfis();
  const { veri, hata, yukleniyor, yenile } = useVeri(
    () => istemci.cagir('baglanti.durum', {}, BaglantiDurumSonucuSemasi),
    'baglantilar',
  );
  // Yalnız önbelleği okur; izin istemez, yenileme başlatmaz.
  const takvim = useVeri(() => istemci.cagir('takvim.liste', { gun: 1 }, TakvimListeSonucuSemasi), 'baglanti-takvim');
  // Güncel hata kodu, korunan eski veriden önce gelir (kilitlenen kasa "Bağlı" kalmasın).
  const ozet: TakvimOzeti = takvim.hataKodu === 'takvim_kapali' ? { durum: 'kapali' }
    : takvim.hataKodu === 'kasa_kilitli' ? { durum: 'kasa_kilitli' }
    : takvim.veri !== null ? { durum: 'tamam', veri: takvim.veri }
    : takvim.hata !== null ? { durum: 'hata' } : { durum: 'yukleniyor' };
  const yenileTumu = () => {
    yenile();
    takvim.yenile();
  };
  const mobil = useMobilDurum(DURUM_YOKLAMA_MS);
  const kalemler = veri === null ? [] : hazirlikKalemleri(veri, ozet, mobil.durum);
  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi">
        <h2>Bağlantılar</h2>
        <button type="button" className="ikincil" disabled={yukleniyor} onClick={yenileTumu}>Yenile</button>
        {yukleniyor && veri !== null && <span className="t-meta" role="status">Yenileniyor…</span>}
      </div>
      <p className="ipucu">
        Anahtarlar bu Mac’in Keychain’ine yazılır; uygulama kayıtlı değerleri bir daha göstermez.
      </p>
      {yukleniyor && veri === null && <Yukleniyor metin="Bağlantı durumu okunuyor…" satir={3} />}
      {hata !== null && <p role="alert" className="hata">{veri !== null && 'Son başarılı görünüm gösteriliyor. '}{hata}</p>}
      {veri !== null && (
        <>
          <HazirlikOzeti kalemler={kalemler} />
          <Grup grup="mesajlasma" kalemler={kalemler}>
            {telegramAcik()
              ? <TelegramKarti durum={veri.telegram} yenile={yenile} />
              : <PinKarti durum={veri.telegram} yenile={yenile} />}
            <TelefonKarti okuma={mobil} />
          </Grup>
          <Grup grup="sunucular" kalemler={kalemler}><CoolifyKarti paneller={veri.coolify} yenile={yenile} /></Grup>
          <Grup grup="takvim" kalemler={kalemler}><TakvimKarti ozet={ozet} google={veri.google ?? 'yok'} yenile={yenileTumu} /></Grup>
          <Grup grup="diger" kalemler={kalemler}><ShowcaseKarti durum={veri.showcase} /></Grup>
        </>
      )}
      <KaynakBolumu />
    </div>
  );
}
