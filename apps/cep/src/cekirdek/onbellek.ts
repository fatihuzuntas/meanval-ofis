// Şifreli JSON önbellek: çıkarılamaz AES-GCM anahtarı, rastgele IV, AAD = anahtar adı.
import {
  altKripto,
  b64d,
  b64e,
  BugunPaketYukuSemasi,
  IsListeYukuSemasi,
  IsOlayYukuSemasi,
  IsSorusuSemasi,
  KotaOzetYukuSemasi,
  OnayListeYukuSemasi,
  OrtamOzetYukuSemasi,
  ProjeListeYukuSemasi,
  rastgeleBaytlar,
  utf8,
  utf8Coz,
  type KriptoAnahtari,
  type TelYukTuru,
} from '@ofis/mobil-protokol';
import { z } from 'zod';
import type { CepDepo } from './depo.js';
import { islerMaskele, type CepAnlik, type OnbellekDilimi } from './durum.js';
import { MASA_OLAY_EN_COK, MASA_YANIT_EN_COK, masaMaskele, type MasaDurumu } from './masaIsleri.js';

const AAD_ONEKI = 'meanval-cep/v1/onbellek|';

/** Kayıt modu açılınca silinen hassas önbellek anahtarları. */
export const HASSAS_ANAHTARLAR = ['bugun', 'proje', 'onay', 'ortam', 'soru', 'masa'] as const;

export class SifreliOnbellek {
  constructor(
    private readonly depo: CepDepo,
    private readonly anahtar: KriptoAnahtari,
    private readonly masaAl?: () => MasaDurumu,
  ) {}

  async yaz(ad: string, deger: unknown, izin: () => boolean = () => true): Promise<void> {
    const iv = rastgeleBaytlar(12);
    const sifreli = await altKripto().encrypt(
      { name: 'AES-GCM', iv, additionalData: utf8(AAD_ONEKI + ad) },
      this.anahtar,
      utf8(JSON.stringify(deger)),
    );
    if (izin()) await this.depo.onbellekYaz(ad, { iv: b64e(iv), veri: b64e(new Uint8Array(sifreli)) });
  }

  /** Gelen zarf ve yerel yanıt aynı dilimi günceller. Şifreleme sürerken eskiyen anlığı yazma. */
  masaYaz(masa: MasaDurumu): Promise<void> {
    const guncel = this.masaAl?.() ?? masa;
    return this.yaz('masa', guncel, () => this.masaAl === undefined || this.masaAl() === guncel);
  }

  /** Çözülemeyen ya da şemaya uymayan kayıt silinir ve null döner. */
  async oku<T>(ad: string, sema: z.ZodType<T>): Promise<T | null> {
    const kayit = await this.depo.onbellekAl(ad);
    if (kayit === null) return null;
    try {
      const duz = await altKripto().decrypt(
        { name: 'AES-GCM', iv: b64d(kayit.iv), additionalData: utf8(AAD_ONEKI + ad) },
        this.anahtar,
        b64d(kayit.veri),
      );
      const sonuc = sema.safeParse(JSON.parse(utf8Coz(new Uint8Array(duz))));
      if (sonuc.success) return sonuc.data;
    } catch {
      // bozuk kayıt aşağıda silinir
    }
    await this.depo.onbellekSil(ad);
    return null;
  }

  sil(ad: string): Promise<void> {
    return this.depo.onbellekSil(ad);
  }

  async hassasSil(): Promise<void> {
    for (const ad of HASSAS_ANAHTARLAR) await this.depo.onbellekSil(ad);
  }
}

const MetaSemasi = z.object({
  modRev: z.int().nonnegative(),
  kayit: z.object({ acik: z.boolean(), sonKapali: z.int().nullable() }),
  mac: z.object({ cevrimici: z.boolean(), sonGorulme: z.int().nullable() }),
});
const OturumSemasi = z.object({
  durum: z.enum(['acik', 'kapali', 'kilitli']),
  bitis: z.int().nullable(),
  kalanDeneme: z.int().optional(),
});
const IsKartiSemasi = z.object({
  islemId: z.string(),
  metin: z.string(),
  projeId: z.string().optional(),
  calisanId: z.string().optional(),
  durum: z.enum([
    'telefonda', 'rolede', 'mac_aldi', 'planlandi', 'plan_bekliyor', 'calisiyor', 'onay_bekliyor',
    'bitti', 'hata', 'iptal', 'ret', 'belirsiz', 'suresi_doldu',
  ]),
  kod: z.string().optional(),
  mesaj: z.string().optional(),
  gorevId: z.string().optional(),
  baslik: z.string().optional(),
  adimlar: z.array(z.object({ calisanId: z.string(), durum: z.string() })).optional(),
  olaylar: z.array(z.object({ ts: z.number(), tur: z.string(), ozet: z.string() })),
  ozet: z.string().optional(),
  yanitlar: z.array(z.object({ islemId: z.string(), metin: z.string(), zaman: z.number(), foto: z.int().nonnegative().optional() })).optional(),
  foto: z.object({
    adet: z.int().nonnegative(), parca: z.int().nonnegative(), giden: z.int().nonnegative(), hata: z.boolean().optional(), sahip: z.string().optional(),
  }).optional(),
  soru: IsSorusuSemasi.optional(),
  gizli: z.boolean().optional(),
  terminal: z.literal(true).optional(),
  olusturuldu: z.number(),
  guncellendi: z.number(),
});
const IslerSemasi = z.object({
  isler: z.array(IsKartiSemasi),
  islemler: z.record(
    z.string(),
    z.object({
      tur: z.custom<TelYukTuru>((d) => typeof d === 'string'),
      durum: z.enum(['gonderiliyor', 'rolede', 'tamam', 'zaten', 'ret', 'belirsiz', 'suresi_doldu']),
      kod: z.string().optional(),
      mesaj: z.string().optional(),
      zaman: z.number(),
    }),
  ),
});
const GorevAnahtariSemasi = IsListeYukuSemasi.shape.isler.element.shape.gorevId;
const MasaSemasi = z.strictObject({
  liste: IsListeYukuSemasi.nullable(),
  olaylar: z.record(GorevAnahtariSemasi, IsOlayYukuSemasi.shape.olaylar.element.array().max(MASA_OLAY_EN_COK)),
  yanitlar: z.record(GorevAnahtariSemasi, z.strictObject({ islemId: z.string(), metin: z.string(), zaman: z.number() }).array().max(MASA_YANIT_EN_COK)),
});

/** Bir durum dilimini şifreli önbelleğe yazar (boşsa siler). */
export async function kaliciDilimYaz(o: SifreliOnbellek, a: CepAnlik, dilim: OnbellekDilimi): Promise<void> {
  if (dilim === 'masa') return o.masaYaz(a.masa);
  const deger: unknown = {
    meta: { modRev: a.modRev, kayit: a.kayit, mac: a.mac },
    bugun: a.bugun,
    proje: a.projeler,
    onay: a.onaylar,
    ortam: a.ortam,
    oturum: a.oturum,
    isler: { isler: a.isler, islemler: a.islemler },
    kota: a.kota,
  }[dilim];
  if (deger === null || deger === undefined) await o.sil(dilim);
  else await o.yaz(dilim, deger);
}

/** Açılışta önbellekten durum. Mac varlığı her zaman "çevrimdışı" başlar (canlı bilgi röleden gelir). */
export async function kaliciDurumYukle(o: SifreliOnbellek): Promise<Partial<CepAnlik>> {
  const [meta, bugun, proje, onay, ortam, oturum, isler, masa, kota] = await Promise.all([
    o.oku('meta', MetaSemasi),
    o.oku('bugun', BugunPaketYukuSemasi),
    o.oku('proje', ProjeListeYukuSemasi),
    o.oku('onay', OnayListeYukuSemasi),
    o.oku('ortam', OrtamOzetYukuSemasi),
    o.oku('oturum', OturumSemasi),
    o.oku('isler', IslerSemasi),
    o.oku('masa', MasaSemasi),
    o.oku('kota', KotaOzetYukuSemasi),
  ]);
  const sonuc: Partial<CepAnlik> = { bugun, projeler: proje, onaylar: onay, ortam, kota };
  if (masa !== null) sonuc.masa = meta?.kayit.acik === true ? masaMaskele(masa) : masa;
  if (meta !== null) {
    if (meta.kayit.acik) await o.sil('soru');
    sonuc.modRev = meta.modRev;
    sonuc.kayit = meta.kayit;
    sonuc.mac = { cevrimici: false, sonGorulme: meta.mac.sonGorulme };
  }
  if (oturum !== null) {
    sonuc.oturum = { durum: oturum.durum, bitis: oturum.bitis, ...(oturum.kalanDeneme === undefined ? {} : { kalanDeneme: oturum.kalanDeneme }) };
  }
  if (isler !== null) {
    // Kayıt modu açıkken eski (maskelenmemiş) kayıt kalmışsa yüklerken de maskelenir.
    const k = meta?.kayit.acik === true ? islerMaskele(isler) : isler;
    sonuc.isler = k.isler;
    sonuc.islemler = k.islemler;
  }
  return sonuc;
}
