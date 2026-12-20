// Çekirdek metotlar: ofis.durum, ofis.yetenekler, olay.abone, olay.aboneIptal, kanca.onayIste
// (plan §3.6, §7.4, v4 §28.4). Sonuçlar contracts `SONUC_SOZLESMELERI` ile doğrulanır (sunucu).
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  OlayAboneIptalParamsSemasi,
  OlayAboneParamsSemasi,
  PROTOKOL_SURUMU,
  type OdemeYonu,
  type OfisYaml,
} from '@ofis/contracts';
import { calisanListeMetoduKaydet } from './calisanListe.js';
import { bildirimMetotlariKaydet, MacKanali } from '../bildirim/index.js';
import { calistirMetotlariKaydet } from '../calistir/rpc.js';
import type { CalistirServisi } from '../calistir/servis.js';
import { finansMetotlariKaydet, FinansServisi, type VadeKasaKaynaklari } from '../finans/index.js';
import { envanterMetotlariKaydet, type EnvanterServisi } from '../github/index.js';
import { kancaOnayMetoduKaydet, type KancaOnayKapisi } from '../git/kancaOnay.js';
import type { IntakeKayit } from '../intake/kaydet.js';
import { m1aIntakeMetotlariKaydet } from '../intake/rpc.js';
import { abonelikMetotlariKaydet, type AbonelikRpcSecenekleri } from '../kisisel/abonelik/rpc.js';
import type { KurumEsleme } from '../kurum/esleme.js';
import { kurumMetotlariKaydet } from '../kurum/rpc.js';
import type { Yayinci } from '../olayYazici.js';
import { orkestraMetotlariKaydet, type OrkestraServisi } from '../orkestrasyon/index.js';
import { uzaktanIstekMetotlariKaydet } from '../telegram/uzaktanIstekRpc.js';
import { yasamMetotlariKaydet } from '../yasam/rpc.js';
import { yetenekMetotlariKaydet, type YetenekServisi } from '../yetenek/index.js';
import type { YasamServisi } from '../yasam/servis.js';
import { abonelikBaslat } from './abonelik.js';
import { IpcHatasi, type IpcSunucusu } from './sunucu.js';

/** Bir bağlantının aynı anda tutabileceği abonelik sayısı (yeniden çizimde sızıntıya karşı). */
export const BAGLANTI_BASINA_ABONELIK = 8;

export interface CekirdekBagimliliklari {
  sunucu: IpcSunucusu;
  yayinci: Yayinci;
  hostVersion: string;
  /** Mac kanalı (v4 §27.0); verilmezse metotlar yerel bir kanalla kaydedilir. */
  macKanali?: MacKanali;
  /** Finans görünümü ve yenileme servisi (plan §20.5); verilmezse erişimsiz yerel servis kurulur. */
  finansServisi?: FinansServisi;
  /** M1b kasa `bill` kaynağı (v4 §27.2); M1a'da isteğe bağlıdır. */
  vadeKasaKaynak?: VadeKasaKaynaklari;
  /** `vade.liste` hizmet kalemlerine ödeme yönü (müşteri yansımasından); verilmezse alan yok. */
  odemeYonu?: (hizmetId: string) => OdemeYonu | undefined;
  abonelik?: AbonelikRpcSecenekleri;
  intakeKayit?: IntakeKayit;
  kurumEsleme?: KurumEsleme;
  envanterServisi?: EnvanterServisi;
  /** ÇALIŞTIR servisi (plan §5); verilmezse calistir.* / repo.klonlaCalistir kaydedilmez. */
  calistirServisi?: CalistirServisi;
  yasamServisi?: YasamServisi;
  /** Yetenek haritası (plan §23); verilmezse yetenek.* kaydedilmez. */
  yetenekServisi?: YetenekServisi;
  /** Görev/koşu yaşam döngüsü (plan §11); verilmezse gorev.* / kosu.* / hesap.yokla kaydedilmez. */
  orkestraServisi?: OrkestraServisi;
  /** Git kapısı (plan §7.4); verilirse `kanca.onayIste` gerçek karta bağlanır, yoksa kapalı-başarısız taslak. */
  kancaOnayKapisi?: KancaOnayKapisi;
  /** Salt-okuma `calisan.liste` için etkin yapılandırma kaynağı. */
  etkinYapilandirma?: () => OfisYaml | null;
}

function paramsCoz<T>(sema: z.ZodType<T>, p: unknown): T {
  const sonuc = sema.safeParse(p);
  if (!sonuc.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
  return sonuc.data;
}

export function cekirdekMetotlariKaydet({
  sunucu,
  yayinci,
  hostVersion,
  macKanali,
  finansServisi,
  vadeKasaKaynak,
  odemeYonu,
  abonelik,
  intakeKayit,
  kurumEsleme,
  envanterServisi,
  calistirServisi,
  yasamServisi,
  yetenekServisi,
  orkestraServisi,
  kancaOnayKapisi,
  etkinYapilandirma,
}: CekirdekBagimliliklari): MacKanali {
  const kanal = macKanali ?? new MacKanali({ kayitModuAcik: () => sunucu.kayitModu.acik });
  bildirimMetotlariKaydet(sunucu, kanal);
  if (intakeKayit) m1aIntakeMetotlariKaydet(sunucu, intakeKayit);
  if (kurumEsleme) kurumMetotlariKaydet(sunucu, kurumEsleme);
  if (envanterServisi) envanterMetotlariKaydet(sunucu, envanterServisi);
  if (yasamServisi) yasamMetotlariKaydet(sunucu, yasamServisi);
  if (calistirServisi) {
    calistirMetotlariKaydet(sunucu, calistirServisi);
    uzaktanIstekMetotlariKaydet(sunucu, calistirServisi);
  }
  if (yetenekServisi) yetenekMetotlariKaydet(sunucu, yetenekServisi);
  if (orkestraServisi) orkestraMetotlariKaydet(sunucu, orkestraServisi);
  if (etkinYapilandirma) {
    calisanListeMetoduKaydet(sunucu, etkinYapilandirma, orkestraServisi ? (id) => orkestraServisi.kota.modeller(id) : null);
  }
  abonelikMetotlariKaydet(sunucu, abonelik);
  const kasaKaynak = vadeKasaKaynak ?? (abonelik?.kasa?.durum === 'acik' ? abonelik.kasa.abonelik() : undefined);
  finansMetotlariKaydet(sunucu, {
    finansServisi: finansServisi ?? new FinansServisi(),
    ...(kasaKaynak === undefined ? {} : { kasaKaynak }),
    ...(odemeYonu === undefined ? {} : { odemeYonu }),
    ...(abonelik?.simdi === undefined ? {} : { saat: abonelik.simdi }),
  });

  // Tek senkron okuma: lastEventId ve mod aynı anlık görüntüden; abone bu imleçten boşluksuz sürer.
  sunucu.metotKaydet('ofis.durum', () => ({
    hostVersion,
    protocolVersion: PROTOKOL_SURUMU,
    lastEventId: yayinci.sonOlayId(),
    kayitModu: sunucu.kayitModu.acik,
  }));
  // Yetenekler ayrı metotta: `ofis.durum` eski istemcinin katı şemasına uyar (astra 6).
  sunucu.metotKaydet('ofis.yetenekler', () => ({ intakeFinansYerel: true }));

  // Bağlantı no → (abonelikId → abonelikten çık).
  const abonelikler = new Map<number, Map<string, () => void>>();

  // Önce yanıt ({abonelikId}), hemen ardından geçmiş (afterEventId sonrası), sonra canlı yayın.
  sunucu.metotKaydet('olay.abone', (params, baglam) => {
    const { afterEventId } = paramsCoz(OlayAboneParamsSemasi, params);
    let tablo = abonelikler.get(baglam.baglantiNo);
    if (tablo === undefined) {
      const yeni = new Map<string, () => void>();
      tablo = yeni;
      abonelikler.set(baglam.baglantiNo, yeni);
      baglam.kapaninca(() => {
        abonelikler.delete(baglam.baglantiNo);
        for (const cik of [...yeni.values()]) cik();
        yeni.clear();
      });
    }
    if (tablo.size >= BAGLANTI_BASINA_ABONELIK) {
      throw new IpcHatasi('asiri_abonelik', 'Bağlantı başına abonelik sınırı aşıldı');
    }
    const abonelikId = randomUUID();
    const kayitli = tablo;
    kayitli.set(abonelikId, () => undefined); // yer ayır; yanıt yazılınca bağlanır
    baglam.yanittanSonra(() => {
      if (!kayitli.has(abonelikId)) return; // arada iptal edildi
      // Süzülemeyen çerçevede abonelik duraklar, mod/sözlük değişince boşluksuz sürer.
      const abonelik = abonelikBaslat({
        yayinci,
        kayitModu: sunucu.kayitModu,
        afterEventId,
        gonder: (olay) => baglam.olayGonder(abonelikId, olay),
      });
      kayitli.set(abonelikId, () => abonelik.iptal());
    });
    return { abonelikId };
  });

  // Yalnız aynı bağlantının aboneliği iptal edilebilir.
  sunucu.metotKaydet('olay.aboneIptal', (params, baglam) => {
    const { abonelikId } = paramsCoz(OlayAboneIptalParamsSemasi, params);
    const tablo = abonelikler.get(baglam.baglantiNo);
    const cik = tablo?.get(abonelikId);
    if (tablo === undefined || cik === undefined) return { iptal: false };
    tablo.delete(abonelikId);
    cik();
    return { iptal: true };
  });

  // Kanca yalnız bunu çağırabilir (rol `kanca`, koşu token'ı). Kapı yoksa push kapalı-başarısız.
  if (kancaOnayKapisi) {
    kancaOnayMetoduKaydet(sunucu, kancaOnayKapisi);
    return kanal;
  }
  sunucu.metotKaydet(
    'kanca.onayIste',
    () => {
      throw new IpcHatasi('uygulanmadi', 'Kanca onayı henüz uygulanmadı');
    },
    { roller: ['kanca'] },
  );
  return kanal;
}
