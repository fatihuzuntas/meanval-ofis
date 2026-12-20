// Sohbet ve taslak RPC işleyicileri. Kayıt modu görünümü serbest metin taşımaz.
import {
  INTAKE_ALAN_ADLARI, INTAKE_KAYIT_SORU_METINLERI, INTAKE_TAKMA_ONEKLERI, IntakeAlanAdiSemasi, IntakeBaslatParamsSemasi,
  IntakeKaydetParamsSemasi, intakeGizliSatiri,
  IntakeDurumParamsSemasi, IntakeDurumSonucuSemasi, IntakeIkinciIsParamsSemasi, IntakeKayitDurumuSemasi,
  IntakeKurulumDeneParamsSemasi, IntakeM1aKaydetParamsSemasi, IntakeOnayHazirlaParamsSemasi, IntakeOnayReddetParamsSemasi,
  IntakeOnizleParamsSemasi, IntakeTaslaklarParamsSemasi, IntakeYanitlaParamsSemasi, type IntakeDurumu, type IntakeKayitDurumu, type IntakeTaslakGorunumu,
  type IntakeOnizleme, type Metod,
} from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import { IntakeHatasi, type IntakeOturumlari } from './oturum.js';
import type { IntakeKayit } from './kaydet.js';
import { IntakeOnizlemeHatasi, satirlariUret } from './onizleme.js';
import { bosTaslak } from './taslak.js';

export interface IntakeRpcBagimliliklari {
  oturumlar: IntakeOturumlari;
  kayitModu: KayitModu;
}

export type IntakeIsleyici = (params: unknown) => Promise<unknown>;
export type IntakeMetodAdi = 'intake.baslat' | 'intake.yanitla' | 'intake.onizle' | 'intake.sorular' | 'intake.kaydet';

function cozumle<T>(sema: z.ZodType<T>, p: unknown): T {
  const s = sema.safeParse(p);
  if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
  return s.data;
}

async function cevir<T>(is: () => Promise<T> | T): Promise<T> {
  try {
    return await is();
  } catch (e) {
    if (e instanceof IntakeHatasi) throw new IpcHatasi(e.kod, e.message);
    throw e;
  }
}

// Yalnız şema alanları, durumlar, sabit metinler ve host'un ürettiği takma adlar çıkabilir; biçimi
// contracts'taki yapı bilen sunum (intakeDurumSunumu / intakeOnizlemeSunumu) birebir denetler.
function kayitGorunumu(sonuc: IntakeDurumu | IntakeOnizleme, siraNo: number, mod: KayitModu) {
  mod.takmaAdlar();
  // Satır üretimi için gizli dolu alan değersiz (bilinmiyor) sayılır; satırı aşağıda "Gizli" olur.
  const satirTaslagi = bosTaslak();
  const taslak: IntakeTaslakGorunumu = bosTaslak();
  for (const ad of INTAKE_ALAN_ADLARI) {
    const { kaynak, durum } = sonuc.taslak[ad];
    satirTaslagi[ad] = { deger: null, kaynak, durum: durum === 'dolu' ? 'bilinmiyor' : durum };
    // Dolu ama gizli: değer null, durum dolu kalır (canlı tur 3: "— Bilinmiyor" ve yanlış eksik uyarısı).
    taslak[ad] = durum === 'dolu' ? { deger: null, kaynak, durum, gizli: true } : { deger: null, kaynak, durum };
  }
  const o = INTAKE_TAKMA_ONEKLERI;
  const takmaAdlar = { musteriAd: `${o.musteriAd} ${siraNo}`, firma: `${o.firma} ${siraNo}`, iletisimKisi: `${o.iletisimKisi} ${siraNo}` };
  const metin = INTAKE_KAYIT_SORU_METINLERI;
  for (const ad of ['musteriAd', 'firma', 'iletisimKisi'] as const) {
    if (sonuc.taslak[ad].durum === 'dolu') {
      taslak[ad] = { kaynak: sonuc.taslak[ad].kaynak, durum: 'dolu', deger: takmaAdlar[ad] };
      satirTaslagi[ad] = { ...sonuc.taslak[ad], deger: takmaAdlar[ad] };
    }
  }
  const alanAdi = (ham: string) => {
    const sonuc = IntakeAlanAdiSemasi.safeParse(ham.replace(/\[\d+\]$/, ''));
    return sonuc.success ? sonuc.data : undefined;
  };
  const sorunlar = sonuc.sorunlar.flatMap((sorun) => {
    const ad = alanAdi(sorun.alan);
    return ad === undefined ? [] : [{
      alan: ad, kod: sorun.kod, siddet: sorun.siddet, mesaj: metin[ad],
      ...(sorun.soru === undefined ? {} : { soru: metin[ad] }),
    }];
  });
  // Sorular sabit kayıt metnine çevrilir (model sorusu ad içerebilir).
  const sorular = (sonuc.sorular ?? []).flatMap((soru) => {
    const ad = alanAdi(soru.alan);
    return ad === undefined ? [] : [{ alan: ad, soru: metin[ad] }];
  });
  if ('satirlar' in sonuc) {
    const satirlar = satirlariUret(satirTaslagi);
    for (const [i, ad] of INTAKE_ALAN_ADLARI.entries()) {
      if (taslak[ad].gizli === true) satirlar[i] = intakeGizliSatiri(ad);
    }
    return { ...sonuc, taslak, sorunlar, satirlar, hash: '', ...(sonuc.sorular === undefined ? {} : { sorular }) } satisfies IntakeOnizleme;
  }
  return {
    ...sonuc, taslak, sorunlar, ozet: Object.values(takmaAdlar).filter(ad =>
      [taslak.musteriAd.deger, taslak.firma.deger, taslak.iletisimKisi.deger].includes(ad)).join(', '),
    sorular, reddedilenler: [], tarihCevirileri: [],
  } satisfies IntakeDurumu;
}

export function intakeIsleyicileri({ oturumlar, kayitModu }: IntakeRpcBagimliliklari): Record<IntakeMetodAdi, IntakeIsleyici> {
  const siraNo = (id: string) => oturumlar.siraNo(id);
  // Mod istek sırasında açıldıysa da kapandıysa da güvenli taraf: başta ya da sonda açıksa gizle.
  const sun = (baslangicRev: number, baslangicAcik: boolean, sonuc: IntakeDurumu | IntakeOnizleme) =>
    baslangicAcik || kayitModu.acik || baslangicRev !== kayitModu.rev
      ? kayitGorunumu(sonuc, siraNo(sonuc.oturumId), kayitModu) : sonuc;
  const onizleme = async (p: unknown): Promise<IntakeOnizleme> => {
    const { oturumId } = cozumle(IntakeOnizleParamsSemasi, p);
    const { acik, rev } = kayitModu.anlik();
    return cevir(() => sun(rev, acik, oturumlar.onizle(oturumId)) as IntakeOnizleme);
  };

  return {
    'intake.baslat': async (p) => {
      const { mesaj } = cozumle(IntakeBaslatParamsSemasi, p);
      const { acik, rev } = kayitModu.anlik();
      return cevir(async () => {
        const d = await oturumlar.baslat(mesaj);
        return sun(rev, acik, d);
      });
    },
    'intake.yanitla': async (p) => {
      const g = cozumle(IntakeYanitlaParamsSemasi, p);
      const { acik, rev } = kayitModu.anlik();
      return cevir(async () => sun(rev, acik, await oturumlar.yanitla(g)));
    },
    // Önizleme eski istemcinin katı şemasına uyar (astra 6): sıradaki sorular ayrı `intake.sorular` ile.
    'intake.onizle': async (p) => {
      const o = { ...(await onizleme(p)) };
      delete o.sorular;
      return o;
    },
    'intake.sorular': async (p) => ({ sorular: (await onizleme(p)).sorular ?? [] }),
    'intake.kaydet': async (p) => {
      cozumle(IntakeKaydetParamsSemasi, p);
      throw new IpcHatasi('m1de', 'intake.kaydet M1\'de eklenecek; M0\'da sohbet yazma yapmaz');
    },
  };
}

function kayitDurumuGizle(d: IntakeKayitDurumu): IntakeKayitDurumu {
  const { kart } = d;
  const durum = { ...d, makbuz: undefined, projeId: undefined,
    hata: d.hata && { kod: d.hata.kod, httpDurum: d.hata.httpDurum, tekrarSonraSn: d.hata.tekrarSonraSn } };
  if (!kart) return durum;
  return { ...durum, kart: { hash: kart.hash, onayId: kart.onayId, etkiler: kart.etkiler, niyet: kart.niyet } };
}

/** M1a kaydı sağlandığında sohbet, kart ve kayıt aynı kalıcı oturumu kullanır. */
export function m1aIntakeMetotlariKaydet(sunucu: IpcSunucusu, kayit: IntakeKayit): void {
  const sohbet = intakeIsleyicileri({ oturumlar: kayit.oturumlar, kayitModu: sunucu.kayitModu });
  sunucu.metotKaydet('intake.baslat', p => {
    kayit.tamamlananlariTemizle();
    return sohbet['intake.baslat'](p);
  });
  for (const ad of ['intake.yanitla', 'intake.onizle', 'intake.sorular'] as const) sunucu.metotKaydet(ad, sohbet[ad]);

  function kaydet<T>(ad: Metod, sema: z.ZodType<T>, isle: (g: T) => IntakeKayitDurumu | Promise<IntakeKayitDurumu>) {
    sunucu.metotKaydet(ad, async (p) => {
      const mod = sunucu.kayitModu.anlik();
      try {
        const d = await isle(cozumle(sema, p));
        if (!mod.acik && !sunucu.kayitModu.acik && mod.rev === sunucu.kayitModu.rev) return d;
        return kayitDurumuGizle(d);
      } catch (e) {
        if (e instanceof IntakeOnizlemeHatasi) throw new IpcHatasi(e.kod, e.message);
        throw e;
      }
    }, { sonuc: { sema: IntakeKayitDurumuSemasi, adIcermez: false } });
  }

  sunucu.metotKaydet('intake.durum', p => {
    const g = cozumle(IntakeDurumParamsSemasi, p);
    if ('bekleyen' in g) return { oturumlar: kayit.bekleyenler() };
    const durum = kayit.durum(g.oturumId);
    return sunucu.kayitModu.acik ? kayitDurumuGizle(durum) : durum;
  }, { sonuc: { sema: IntakeDurumSonucuSemasi, adIcermez: false } });
  // Yarım taslaklar ayrı metotta (eski istemci bekleyen listesini katı okur). Etiket (iş/firma adı) yalnız
  // kayıt modu kapalıyken; çıkış katmanı da ayrıca süzer.
  sunucu.metotKaydet('intake.taslaklar', p => {
    cozumle(IntakeTaslaklarParamsSemasi, p);
    return { taslaklar: kayit.taslaklar(!sunucu.kayitModu.acik) };
  });
  kaydet('intake.onayHazirla', IntakeOnayHazirlaParamsSemasi, g => kayit.onayHazirla(g));
  kaydet('intake.onayReddet', IntakeOnayReddetParamsSemasi, g => kayit.onayReddet(g));
  // Kayıt modunda CRM'e canlı yazım yok (F3): onay reddedilir, Reddet serbest; telefon onayıyla aynı kural.
  kaydet('intake.kaydet', IntakeM1aKaydetParamsSemasi, g => {
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda onay kapalı; CRM\'e yazmak için kayıt modunu kapatın');
    return kayit.kaydet(g);
  });
  kaydet('intake.ikinciIs', IntakeIkinciIsParamsSemasi, g => kayit.ikinciIs(g));
  kaydet('intake.kurulumDene', IntakeKurulumDeneParamsSemasi, g => kayit.kurulumDene(g.oturumId));
}
