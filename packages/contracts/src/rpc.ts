import { z } from 'zod';
import { MetodSemasi } from './rpcMetot.js';
import { EkYukleSonucuSemasi } from './ek.js';
import { KfinansSonucSemasi } from './kfinans.js';
import { EylemSonucuSemasi, OnayCozSonucuSemasi } from './kalkan.js';
import { AbonelikDurumuSemasi, AbonelikYazimSonucuSemasi } from './abonelik.js';
import {
  CalistirComposePortlariSonucuSemasi, CalistirLogSonucuSemasi, CalistirProfillerSonucuSemasi, ProcDurumuSemasi, RepoKlonlaCalistirSonucuSemasi,
} from './calistir.js';
import { EnvanterListeSonucuSemasi, EnvanterSenkronSonucuSemasi } from './envanter.js';
import { VadeListeSonucuSemasi } from './finans.js';
import { KurListeSonucuSemasi } from './kur.js';
import { ILAN_SEMALARI, ilanKayitModundaReddet } from './ilan.js';
import { KaynakDurumSonucuSemasi } from './kaynak.js';
import {
  CalisanHesapAtaSonucuSemasi, GorevIptalSonucuSemasi, GorevMesajSonucuSemasi, GorevOlusturSonucuSemasi,
  GorevYonlendirSonucuSemasi, HesapYoklaSonucuSemasi, KosuBaslatmaSonucuSemasi, KosuHariciYapSonucuSemasi,
} from './gorev.js';
import { GorevTarayiciGoruntuSonucuSemasi } from './tarayici.js';
import { GorevUzaktanAdresSonucuSemasi } from './uzaktan.js';
import {
  HatirlatmaDeneSonucuSemasi, HatirlatmaListeSonucuSemasi, HatirlatmaYanitlaSonucuSemasi,
  HatirlatmaYazimSonucuSemasi, KisiselOzetSonucuSemasi,
} from './hatirlatma.js';
import {
  HesapBaglantiSonucuSemasi, HesapEkleSonucuSemasi, HesapEtiketDuzenleSonucuSemasi, HesapKaldirSonucuSemasi,
  HesapKayitListesiSonucuSemasi,
} from './hesap.js';
import { intakeDurumSunumu, IntakeDurumuSemasi, intakeOnizlemeSunumu, IntakeOnizlemeSemasi } from './intake.js';
import {
  intakeSorularSunumu, IntakeSorularSonucuSemasi, intakeTaslaklarSunumu, IntakeYarimTaslaklarSemasi,
} from './intakeTaslaklar.js';
import {
  NotAtaOnizlemeSemasi, NotAtaSonucuSemasi, NotListeSonucuSemasi, NotSilSonucuSemasi, NotYazimSonucuSemasi,
} from './not.js';
import { CoolifyYazmaKartiSemasi, OrtamYenileSonucuSemasi } from './ortamlar.js';
import { GmSonucuSemasi } from './plan.js';
import { SimdiDurumSonucuSemasi } from './simdi.js';
import {
  GoogleBaglanSonucuSemasi, GoogleKaldirSonucuSemasi, TakvimIzinIsteSonucuSemasi, TakvimKaynakAyarlaSonucuSemasi,
  TakvimListeSonucuSemasi, TakvimYenileSonucuSemasi,
  TakvimGorevSilSonucuSemasi, TakvimGorevYazimSonucuSemasi,
} from './takvim.js';
import { RutinListeSonucuSemasi, RutinSonucuSemasi } from './rutin.js';
import {
  IpucuYanitlaSonucuSemasi, ProjeDurumDegistirSonucuSemasi, ProjePanoSonucuSemasi,
  ProjeYolAyarlaSonucuSemasi, projeYolAyarlaSunumu,
} from './yasam.js';
import {
  EylemListeSonucuSemasi, GorevListeSonucuSemasi, OnayListeSonucuSemasi, ProjeUzlastirmaSonucuSemasi,
} from './uzlastirma.js';
import { YetenekListeSonucuSemasi, YetenekYoklaSonucuSemasi } from './yetenek.js';
import { BildirimPolitikaKabulSonucuSemasi } from './politika.js';
import { SahneAmblemSonucuSemasi, sahneSunumu, SahneYerlesimSonucuSemasi, type SahneSunumAraclari } from './sahne.js';
import { CalisanListeSonucuSemasi } from './calisan.js';
import { UzaktanIstekKararSonucuSemasi, UzaktanIstekListeSonucuSemasi, uzaktanIstekListeSunumu } from './uzaktanIstek.js';
import {
  KancaKalkanSorSonucuSemasi, ProjeYeniKararSonucuSemasi, ProjeYeniOnerSonucuSemasi, TerminalAboneSonucuSemasi,
  TerminalBaslatSonucuSemasi, TerminalDisGecmisSonucuSemasi, TerminalIsVerSonucuSemasi, TerminalListeSonucuSemasi,
  TerminalOkSonucuSemasi, TerminalSecimSonucuSemasi, TerminalSurdurSonucuSemasi,
  projeYeniKararKayitSunumu, terminalKalkanKayitSunumu, terminalKayitModundaReddet, terminalListeKayitSunumu,
  TerminalKabukBaslatSonucuSemasi, TerminalKabukListeSonucuSemasi, terminalKabukListeKayitSunumu,
} from './terminal.js';

export const PROTOKOL_SURUMU = 1;

export { MetodSemasi };

export const HataKoduSemasi = z.enum([
  'yetkisiz',
  'bilinmeyen_metod',
  'gecersiz_istek',
  'asiri_buyuk',
  'ic_hata',
  'surum_uyusmazligi',
]);

export type HataKodu = z.infer<typeof HataKoduSemasi>;

const IstekKimligiSemasi = z.string().min(1).max(200);
const ProtokolSurumuSemasi = z.int().positive();
export const ModRevSemasi = z.int().nonnegative();

export const IstekSemasi = z.strictObject({
  v: z.literal(PROTOKOL_SURUMU),
  id: IstekKimligiSemasi,
  method: MetodSemasi,
  params: z.unknown(),
});

// Host her yanıta isteğin başladığı andaki kayıt modu revizyonunu ekler (v4 §28.4).
const YanitTabani = { modRev: ModRevSemasi };

export const YanitSemasi = z.discriminatedUnion('ok', [
  z.strictObject({ ...YanitTabani, id: IstekKimligiSemasi, ok: z.literal(true), result: z.unknown() }),
  z.strictObject({
    ...YanitTabani,
    // İstek kimliği okunamadıysa null.
    id: IstekKimligiSemasi.nullable(),
    ok: z.literal(false),
    // V1 yanıtı, çağıranların kullandığı özel hata kodlarını da taşır.
    hata: z.strictObject({ kod: z.string().min(1), mesaj: z.string() }),
  }),
]);

export const ElSikismaSemasi = z.strictObject({
  protocolVersion: ProtokolSurumuSemasi,
  token: z.string().regex(/^[0-9a-f]{64}$/i),
  rol: z.enum(['ui', 'kanca']),
});

const ElSikismaYanitTabani = {
  protocolVersion: ProtokolSurumuSemasi,
  hostVersion: z.string().min(1),
};

export const ElSikismaYanitiSemasi = z.discriminatedUnion('ok', [
  z.strictObject({
    ...ElSikismaYanitTabani,
    ok: z.literal(true),
  }),
  z.strictObject({
    ...ElSikismaYanitTabani,
    ok: z.literal(false),
    hata: z.strictObject({ kod: HataKoduSemasi, mesaj: z.string() }),
  }),
]);

export const OlayAboneParamsSemasi = z.strictObject({ afterEventId: z.int().nonnegative() });
export const OlayAboneSonucuSemasi = z.strictObject({ abonelikId: z.string().min(1) });
/** Kaldırılan `kayitModu.ayarla` sonucunun şeması; masaüstü artığı temizlenince (K2) silinir. */
export const KayitModuSonucuSemasi = z.strictObject({
  acik: z.boolean(),
  modRev: ModRevSemasi,
  /** Mod açılırken kapatma itilemeyen Mac bildirimi sayısı (> 0 → bant uyarısı, v4 §28.4). */
  macKapatilamayan: z.int().nonnegative().optional(),
});
export const OlayAboneIptalParamsSemasi = z.strictObject({ abonelikId: z.string().min(1).max(200) });
export const OlayAboneIptalSonucuSemasi = z.strictObject({ iptal: z.boolean() });
export const OfisDurumuSemasi = z.strictObject({
  hostVersion: z.string().min(1),
  protocolVersion: ProtokolSurumuSemasi,
  lastEventId: z.int().nonnegative(),
  kayitModu: z.boolean(),
  /** Yalnız okuma toleransı: 26b0b21..e8e98cb host'ları gönderir; yeni host yeteneği `ofis.yetenekler` ile bildirir. */
  intakeFinansYerel: z.literal(true).optional(),
});
/**
 * Host yetenekleri (`ofis.yetenekler`); eski host metodu tanımaz (bilinmeyen_metod → yetenek yok).
 * `intakeFinansYerel`: formdan girilen finans (fiyat, taksit, ödeme koşulları) sağlayıcıya gitmez; sohbet
 * metnindeki tutarlar maskelenir (serbest metindeki her finans anlamı değil; arayüz finansı forma yönlendirir).
 * Katı değil: ileride eklenen yetenek eski istemcide atılır, istemciyi kilitlemez.
 */
export const OfisYetenekleriSemasi = z.object({ intakeFinansYerel: z.literal(true).optional() });
// M0 geçici: kanca onay akışı kalkan dalgasında bağlanınca genişler.
export const KancaOnaySonucuSemasi = z.strictObject({ izin: z.boolean() });

/**
 * Metot başına başarılı yanıt sözleşmesi. Host, işleyicinin dönüşünü bu şemayla doğrular;
 * uymayan sonuç gönderilmez (ic_hata). Kişisel alan taşıyan sonuç şeması o alanı
 * `SinifliAlanSemasi` ile tanımlamak zorundadır (sınıfsız düz dizge kabul edilmez).
 * `adIcermez: true` → sonuç serbest metin taşımaz; kayıt modunda sözlük gerekmeden çıkabilir.
 */
export interface SonucSozlesmesi {
  readonly sema: z.ZodType;
  readonly adIcermez: boolean;
  /** İstek sürerken kayıt modu açıldıysa sonuç `adIcermez` olsa da reddedilir. */
  readonly modGecisindeRet?: boolean;
  /**
   * Kayıt modunda genel sunum() yerine yapı bilen sunum: takma adı yalnız ad alanlarına uygular,
   * alan adlarını ve enum değerlerini korur; sözlük dışı kimlik nötr takma ad alır. Fırlatırsa çıkış fail-closed olur.
   */
  readonly sunum?: (sonuc: unknown, araclar: SahneSunumAraclari) => unknown;
}

export {
  EylemKartiYukuSemasi, EylemOnerisiSemasi, EylemParamsSemasi, EylemSonucuSemasi,
  OnayCozParamsSemasi, OnayCozSonucuSemasi, type EylemKartiYuku, type EylemOnerisi, type EylemSonucu,
} from './kalkan.js';

export const SONUC_SOZLESMELERI: Readonly<Partial<Record<Metod, SonucSozlesmesi>>> = {
  'terminal.secim': { sema: TerminalSecimSonucuSemasi, adIcermez: false, sunum: terminalKayitModundaReddet },
  'terminal.baslat': { sema: TerminalBaslatSonucuSemasi, adIcermez: true, modGecisindeRet: true },
  'terminal.isVer': { sema: TerminalIsVerSonucuSemasi, adIcermez: true, modGecisindeRet: true },
  'terminal.liste': { sema: TerminalListeSonucuSemasi, adIcermez: false, sunum: terminalListeKayitSunumu },
  'terminal.disGecmis': {
    sema: TerminalDisGecmisSonucuSemasi, adIcermez: false, modGecisindeRet: true, sunum: terminalKayitModundaReddet,
  },
  'terminal.surdur': { sema: TerminalSurdurSonucuSemasi, adIcermez: true, modGecisindeRet: true },
  'terminal.abone': { sema: TerminalAboneSonucuSemasi, adIcermez: true, modGecisindeRet: true },
  'terminal.onay': { sema: TerminalOkSonucuSemasi, adIcermez: true },
  'terminal.yaz': { sema: TerminalOkSonucuSemasi, adIcermez: true },
  'terminal.boyut': { sema: TerminalOkSonucuSemasi, adIcermez: true },
  'terminal.ekle': { sema: TerminalOkSonucuSemasi, adIcermez: true },
  'terminal.kapat': { sema: TerminalOkSonucuSemasi, adIcermez: true },
  'terminal.izle': { sema: TerminalOkSonucuSemasi, adIcermez: true },
  'terminal.kabukBaslat': { sema: TerminalKabukBaslatSonucuSemasi, adIcermez: true, modGecisindeRet: true },
  'terminal.kabukListe': { sema: TerminalKabukListeSonucuSemasi, adIcermez: false, sunum: terminalKabukListeKayitSunumu },
  'kanca.terminalOlay': { sema: TerminalOkSonucuSemasi, adIcermez: true },
  'kanca.kalkanSor': { sema: KancaKalkanSorSonucuSemasi, adIcermez: false, sunum: terminalKalkanKayitSunumu },
  'ofis.durum': { sema: OfisDurumuSemasi, adIcermez: true },
  'ofis.yetenekler': { sema: OfisYetenekleriSemasi, adIcermez: true },
  // Kaynak izleyici: yalnız sayısal ölçüm ve olay türü; kişisel veri/yol yok, kayıt modunda açık.
  'kaynak.durum': { sema: KaynakDurumSonucuSemasi, adIcermez: true },
  // Kayıt modunda yapı bilen sunum: gövde host'un kayıt görünümü olmalı, enum ve alan adları korunur.
  'intake.baslat': { sema: IntakeDurumuSemasi, adIcermez: false, sunum: intakeDurumSunumu },
  'intake.yanitla': { sema: IntakeDurumuSemasi, adIcermez: false, sunum: intakeDurumSunumu },
  'intake.onizle': { sema: IntakeOnizlemeSemasi, adIcermez: false, sunum: intakeOnizlemeSunumu },
  'intake.sorular': { sema: IntakeSorularSonucuSemasi, adIcermez: false, sunum: intakeSorularSunumu },
  'intake.taslaklar': { sema: IntakeYarimTaslaklarSemasi, adIcermez: false, sunum: intakeTaslaklarSunumu },
  // Kişisel kalem (`bill`) taşıyabilir: sınıflı alan şemada (KISISEL_METOTLAR).
  'vade.liste': { sema: VadeListeSonucuSemasi, adIcermez: false },
  'abonelik.kaydet': { sema: AbonelikYazimSonucuSemasi, adIcermez: false },
  'abonelik.sil': { sema: AbonelikYazimSonucuSemasi, adIcermez: false },
  'abonelik.odendi': { sema: AbonelikYazimSonucuSemasi, adIcermez: false },
  'abonelik.bagla': { sema: AbonelikYazimSonucuSemasi, adIcermez: false },
  'abonelik.durum': { sema: AbonelikDurumuSemasi, adIcermez: true },
  // Döviz kurları (TCMB bülteni + elle): ad taşımaz ama kur içerir → kayıt modunda `gizli`, geçişte ret.
  'kur.liste': { sema: KurListeSonucuSemasi, adIcermez: true, modGecisindeRet: true },
  'hatirlatma.liste': { sema: HatirlatmaListeSonucuSemasi, adIcermez: false },
  'hatirlatma.kaydet': { sema: HatirlatmaYazimSonucuSemasi, adIcermez: false },
  'hatirlatma.sil': { sema: HatirlatmaYazimSonucuSemasi, adIcermez: false },
  'hatirlatma.yanitla': { sema: HatirlatmaYanitlaSonucuSemasi, adIcermez: false },
  'hatirlatma.dene': { sema: HatirlatmaDeneSonucuSemasi, adIcermez: false },
  'kfinans.liste': { sema: KfinansSonucSemasi, adIcermez: false },
  'kfinans.kaydet': { sema: KfinansSonucSemasi, adIcermez: false },
  'kfinans.sil': { sema: KfinansSonucSemasi, adIcermez: false },
  'kfinans.toplam': { sema: KfinansSonucSemasi, adIcermez: false },
  'kfinans.rapor': { sema: KfinansSonucSemasi, adIcermez: false },
  'kfinans.onizle': { sema: KfinansSonucSemasi, adIcermez: false },
  'kfinans.izinVer': { sema: KfinansSonucSemasi, adIcermez: false },
  'kfinans.yanit': { sema: KfinansSonucSemasi, adIcermez: false },
  'kfinans.sor': { sema: KfinansSonucSemasi, adIcermez: false },
  'kisisel.ozet': { sema: KisiselOzetSonucuSemasi, adIcermez: false },
  // Takvim (MK1): başlık ve takvim adı sınıflı alan; diğerleri yalnız opak kimlik + durum.
  'takvim.liste': { sema: TakvimListeSonucuSemasi, adIcermez: false },
  'takvim.yenile': { sema: TakvimYenileSonucuSemasi, adIcermez: true },
  'takvim.kaynakAyarla': { sema: TakvimKaynakAyarlaSonucuSemasi, adIcermez: true },
  'takvim.izinIste': { sema: TakvimIzinIsteSonucuSemasi, adIcermez: true },
  'takvim.gorevEkle': { sema: TakvimGorevYazimSonucuSemasi, adIcermez: true },
  'takvim.gorevGuncelle': { sema: TakvimGorevYazimSonucuSemasi, adIcermez: true },
  'takvim.gorevSil': { sema: TakvimGorevSilSonucuSemasi, adIcermez: true },
  'google.baglan': { sema: GoogleBaglanSonucuSemasi, adIcermez: true },
  'google.kaldir': { sema: GoogleKaldirSonucuSemasi, adIcermez: true },
  // Notlar (MK2): başlık ve gövde sınıflı alan; yazım sonuçları yalnız opak kimlik + revizyon.
  'not.liste': { sema: NotListeSonucuSemasi, adIcermez: false },
  'not.kaydet': { sema: NotYazimSonucuSemasi, adIcermez: false },
  'not.sil': { sema: NotSilSonucuSemasi, adIcermez: false },
  'not.tamamla': { sema: NotYazimSonucuSemasi, adIcermez: false },
  'not.ertele': { sema: NotYazimSonucuSemasi, adIcermez: false },
  'not.kopyala': { sema: NotYazimSonucuSemasi, adIcermez: false },
  'not.ataOnizle': { sema: NotAtaOnizlemeSemasi, adIcermez: false },
  'not.ata': { sema: NotAtaSonucuSemasi, adIcermez: false },
  // İş ilanları: durum ve başlatma kayıt modunda reddedilir; liste sınıflı alan taşır, ertele/işaretle yalnız sayı ve kimlik.
  'ilan.durum': { sema: ILAN_SEMALARI['ilan.durum'].sonuc, adIcermez: false, modGecisindeRet: true, sunum: ilanKayitModundaReddet },
  'ilan.liste': { sema: ILAN_SEMALARI['ilan.liste'].sonuc, adIcermez: false, modGecisindeRet: true, sunum: ilanKayitModundaReddet },
  'ilan.baslat': { sema: ILAN_SEMALARI['ilan.baslat'].sonuc, adIcermez: false, modGecisindeRet: true, sunum: ilanKayitModundaReddet },
  'ilan.ertele': { sema: ILAN_SEMALARI['ilan.ertele'].sonuc, adIcermez: true },
  'ilan.isaretle': { sema: ILAN_SEMALARI['ilan.isaretle'].sonuc, adIcermez: true },
  'proje.pano': { sema: ProjePanoSonucuSemasi, adIcermez: false },
  'proje.uzlastirma': { sema: ProjeUzlastirmaSonucuSemasi, adIcermez: false },
  'proje.durumDegistir': { sema: ProjeDurumDegistirSonucuSemasi, adIcermez: true },
  'proje.yolAyarla': { sema: ProjeYolAyarlaSonucuSemasi, adIcermez: false, sunum: projeYolAyarlaSunumu },
  'proje.yeniOner': { sema: ProjeYeniOnerSonucuSemasi, adIcermez: false, modGecisindeRet: true, sunum: terminalKayitModundaReddet },
  'proje.yeniKarar': { sema: ProjeYeniKararSonucuSemasi, adIcermez: false, modGecisindeRet: true, sunum: projeYeniKararKayitSunumu },
  'ipucu.yanitla': { sema: IpucuYanitlaSonucuSemasi, adIcermez: true },
  'envanter.senkron': { sema: EnvanterSenkronSonucuSemasi, adIcermez: false },
  'envanter.liste': { sema: EnvanterListeSonucuSemasi, adIcermez: false },
  // Yetenek haritası: sabit katalog metni + durum; sunucu/hesap adı taşımaz (plan §23.4).
  'yetenek.liste': { sema: YetenekListeSonucuSemasi, adIcermez: true },
  'yetenek.yokla': { sema: YetenekYoklaSonucuSemasi, adIcermez: true },
  'olay.abone': { sema: OlayAboneSonucuSemasi, adIcermez: true },
  'olay.aboneIptal': { sema: OlayAboneIptalSonucuSemasi, adIcermez: true },
  'onay.coz': { sema: OnayCozSonucuSemasi, adIcermez: true },
  'eylem.yurut': { sema: EylemSonucuSemasi, adIcermez: false },
  'eylem.reddet': { sema: EylemSonucuSemasi, adIcermez: false },
  // Uzlaştırma listeleri: onay özeti ve kart metni ad taşıyabilir → kayıt modunda sunum().
  'onay.liste': { sema: OnayListeSonucuSemasi, adIcermez: false },
  'eylem.liste': { sema: EylemListeSonucuSemasi, adIcermez: false },
  'gorev.liste': { sema: GorevListeSonucuSemasi, adIcermez: false },
  'kanca.onayIste': { sema: KancaOnaySonucuSemasi, adIcermez: true },
  // ÇALIŞTIR (plan §5): proje kimliği, yol ve log satırı gerçek ad taşıyabilir → kayıt modunda sunum().
  'calistir.profiller': { sema: CalistirProfillerSonucuSemasi, adIcermez: false },
  'calistir.baslat': { sema: ProcDurumuSemasi, adIcermez: false },
  'calistir.durdur': { sema: ProcDurumuSemasi, adIcermez: false },
  'calistir.yenidenBaslat': { sema: ProcDurumuSemasi, adIcermez: false },
  'calistir.log': { sema: CalistirLogSonucuSemasi, adIcermez: false },
  'calistir.composePortlari': { sema: CalistirComposePortlariSonucuSemasi, adIcermez: false },
  // Uzaktan istek listesi proje/profil kimliği ve komut taşır → kayıt modunda yapı bilen sunum (plan çıkmaz).
  'calistir.uzaktanListe': { sema: UzaktanIstekListeSonucuSemasi, adIcermez: false, sunum: uzaktanIstekListeSunumu },
  'calistir.uzaktanKarar': { sema: UzaktanIstekKararSonucuSemasi, adIcermez: true },
  'repo.klonlaCalistir': { sema: RepoKlonlaCalistirSonucuSemasi, adIcermez: false },
  // Görev/koşu (plan §11): kimlik + durum; komut dosyası yolu ve hesap notu ad taşıyabilir.
  'gorev.olustur': { sema: GorevOlusturSonucuSemasi, adIcermez: true },
  'ek.yukle': { sema: EkYukleSonucuSemasi, adIcermez: false },
  'gorev.iptal': { sema: GorevIptalSonucuSemasi, adIcermez: true },
  'gorev.devamEt': { sema: KosuBaslatmaSonucuSemasi, adIcermez: true },
  'gorev.yanitla': { sema: KosuBaslatmaSonucuSemasi, adIcermez: true },
  'gorev.yonlendir': { sema: GorevYonlendirSonucuSemasi, adIcermez: true },
  'gorev.mesaj': { sema: GorevMesajSonucuSemasi, adIcermez: true },
  'gorev.tarayiciGoruntu': { sema: GorevTarayiciGoruntuSonucuSemasi, adIcermez: true, modGecisindeRet: true },
  'gorev.uzaktanAdres': { sema: GorevUzaktanAdresSonucuSemasi, adIcermez: true, modGecisindeRet: true },
  // GM (plan §11.1): plan özeti model metnidir → kayıt modunda sunum().
  'gm.planla': { sema: GmSonucuSemasi, adIcermez: false },
  'gm.planOnayla': { sema: GmSonucuSemasi, adIcermez: false },
  'kosu.devam': { sema: KosuBaslatmaSonucuSemasi, adIcermez: true },
  'kosu.hariciYap': { sema: KosuHariciYapSonucuSemasi, adIcermez: false },
  'calisan.hesapAta': { sema: CalisanHesapAtaSonucuSemasi, adIcermez: false },
  'calisan.liste': { sema: CalisanListeSonucuSemasi, adIcermez: false },
  'hesap.yokla': { sema: HesapYoklaSonucuSemasi, adIcermez: false },
  'ortam.yenile': { sema: OrtamYenileSonucuSemasi, adIcermez: false },
  // M13 Coolify yazma kartı: uzak uygulama adı taşır → kayıt modunda sunum().
  'coolify.yazmaHazirla': { sema: CoolifyYazmaKartiSemasi, adIcermez: false },
  'coolify.yazmaKarar': { sema: CoolifyYazmaKartiSemasi, adIcermez: false },
  'simdi.durum': { sema: SimdiDurumSonucuSemasi, adIcermez: false },
  // M10 ek hesaplar: komut dosyası yolu ve etiket ad taşıyabilir.
  'hesap.ekle': { sema: HesapEkleSonucuSemasi, adIcermez: false },
  'hesap.kaldir': { sema: HesapKaldirSonucuSemasi, adIcermez: false },
  // Hesaplar ekranı: etiket ve kullanıcı tanımlı hesap kimliği taşır → kayıt modunda düşer.
  'hesap.liste': { sema: HesapKayitListesiSonucuSemasi, adIcermez: false },
  'hesap.etiketDuzenle': { sema: HesapEtiketDuzenleSonucuSemasi, adIcermez: false },
  'hesap.baglantiTest': { sema: HesapBaglantiSonucuSemasi, adIcermez: false },
  // Rutin (plan §11.4): kimlik + durum; liste çalışan/rutin adı taşır.
  'rutin.calistir': { sema: RutinSonucuSemasi, adIcermez: true },
  'rutin.atla': { sema: RutinSonucuSemasi, adIcermez: true },
  'rutin.liste': { sema: RutinListeSonucuSemasi, adIcermez: false },
  // Politika kartı: alıcı takma etiketi + sabit olay türleri (plan §21.2).
  'bildirim.politikaKabul': { sema: BildirimPolitikaKabulSonucuSemasi, adIcermez: false },
  // Sahne girdisi: kurum/oda adları ve proje kimlikleri gerçek ad taşır → kayıt modunda yalnız
  // ad alanlarına takma ad (alan adları ve enum değerleri bozulmaz).
  'sahne.yerlesim': { sema: SahneYerlesimSonucuSemasi, adIcermez: false, sunum: sahneSunumu },
  // Amblem görüntüsü ad taşımaz; kayıt modunda `png: null`, mod geçişindeki geç yanıt reddedilir.
  'sahne.amblem': { sema: SahneAmblemSonucuSemasi, adIcermez: true, modGecisindeRet: true },
};

/**
 * Kişisel sınıflı veri döndüren metotlar (v4 §28.2 madde 6). Bunların sonuç şeması YALNIZ
 * `SONUC_SOZLESMELERI` içinde tanımlanır (host, işleyiciyi kaydeden modülün verdiği şemayı kabul
 * etmez) ve `adIcermez` olamaz: kayıt modu kuralı sözleşmede sabittir.
 */
export const KISISEL_METOTLAR: ReadonlySet<Metod> = new Set<Metod>([
  'terminal.secim', 'terminal.liste', 'terminal.disGecmis', 'terminal.kabukListe',
  'vade.liste',
  'abonelik.kaydet', 'abonelik.sil', 'abonelik.odendi', 'abonelik.bagla',
  'hatirlatma.liste', 'hatirlatma.kaydet', 'hatirlatma.sil', 'hatirlatma.yanitla', 'hatirlatma.dene',
  'kfinans.liste', 'kfinans.kaydet', 'kfinans.sil', 'kfinans.toplam', 'kfinans.rapor',
  'kfinans.onizle', 'kfinans.izinVer', 'kfinans.yanit',
  'kisisel.ozet', 'takvim.liste', 'kfinans.sor',
  'not.liste', 'not.kaydet', 'not.sil', 'not.tamamla', 'not.ertele', 'not.kopyala', 'not.ataOnizle', 'not.ata',
  'ilan.durum', 'ilan.liste', 'ilan.baslat',
]);

export type Istek = z.infer<typeof IstekSemasi>;
export type Yanit = z.infer<typeof YanitSemasi>;
export type Metod = z.infer<typeof MetodSemasi>;
export type ElSikisma = z.infer<typeof ElSikismaSemasi>;
export type ElSikismaYaniti = z.infer<typeof ElSikismaYanitiSemasi>;
export type OlayAboneParams = z.infer<typeof OlayAboneParamsSemasi>;
export type OfisDurumu = z.infer<typeof OfisDurumuSemasi>;
export type OfisYetenekleri = z.infer<typeof OfisYetenekleriSemasi>;
export type OlayAboneIptalParams = z.infer<typeof OlayAboneIptalParamsSemasi>;
