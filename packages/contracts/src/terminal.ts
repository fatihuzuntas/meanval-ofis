// Yerel terminal RPC'leri ve geçici itme çerçeveleri.
import { z } from 'zod';
import { EK_ADET_SINIRI, EkKimligiSemasi } from './ek.js';
import { KAYNAK_HATA_KODLARI } from './kaynak.js';
import { GozlemZamaniSemasi } from './ortamlar.js';

export const TERMINAL_METOTLARI = [
  'terminal.secim', 'terminal.baslat', 'terminal.isVer', 'terminal.liste', 'terminal.disGecmis', 'terminal.surdur',
  'terminal.abone', 'terminal.birak', 'terminal.onay', 'terminal.yaz', 'terminal.boyut', 'terminal.ekle', 'terminal.kapat', 'terminal.izle',
  'terminal.kabukBaslat', 'terminal.kabukListe',
  'kanca.terminalOlay', 'kanca.kalkanSor',
] as const;

export const TERMINAL_HATA_KODLARI = {
  terminalYok: 'terminal_yok',
  hedefGecersiz: 'hedef_gecersiz',
  hesapGecersiz: 'hesap_gecersiz',
  kayitModu: 'kayit_modu',
  oturumMesgul: 'oturum_mesgul',
  onayBekliyor: 'onay_bekliyor',
  guvenReddi: 'guven_reddi',
  ptyYok: 'pty_yok',
  diskDolu: KAYNAK_HATA_KODLARI.diskDolu,
  bellekKritik: KAYNAK_HATA_KODLARI.bellekKritik,
} as const;

/** Remote Control oturum adresi (host PTY akışından yakalar; Cep'e yalnız bu biçim gider). */
export const TERMINAL_OTURUM_DESENI = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{8,64}$/;

export const TERMINAL_VERI_BAYT = 64 * 1024;
const Kimlik = z.string().min(1).max(200);
const Uuid = z.uuid();
const Sira = z.int().nonnegative();
const Soru = z.string().min(1).max(20_000);
const Konu = z.string().min(1).max(120);
const AracAdi = z.string().min(1).max(80);
const Yol = z.string().max(4096);
const KisaMetin = z.string().max(200);
const kodlayici = new TextEncoder();

export const PROJE_YENI_METOTLARI = ['proje.yeniOner', 'proje.yeniKarar'] as const;

/** Yeni proje kimliği: ofis.yaml Kimlik kuralına uyar, tek klasör bileşeni olarak `..` içermez. */
export const YENI_PROJE_ID_DESENI = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const YeniProjeIdSemasi = z.string().regex(YENI_PROJE_ID_DESENI, 'Proje kimliği geçersiz')
  .refine((id) => !id.includes('..'), 'Proje kimliği ".." içeremez');
const OnayHashSemasi = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

export const TerminalHedefSemasi = z.discriminatedUnion('tur', [
  z.strictObject({ tur: z.literal('proje'), projeId: Kimlik, ad: z.string().min(1).max(200) }),
  z.strictObject({ tur: z.literal('kisisel'), konu: Konu }),
]);
export const YeniProjeHedefSemasi = z.strictObject({
  tur: z.literal('yeni_proje'),
  id: YeniProjeIdSemasi,
  ad: z.string().min(1).max(200),
  kurum: Kimlik.optional(),
  klasorYolu: Yol,
  klasorVar: z.boolean(),
  klasorBosDegil: z.boolean(),
});
export const TerminalSecimHedefiSemasi = z.discriminatedUnion('tur', [
  ...TerminalHedefSemasi.options,
  YeniProjeHedefSemasi,
]);
export const TerminalHassasiyetiSemasi = z.enum(['is', 'ozel']);
export const TerminalOturumDurumuSemasi = z.enum(['canli', 'bitti', 'kesildi']);

// Soru yoksa terminal boş açılır.
export const TerminalSecimParamsSemasi = z.strictObject({
  soru: Soru.optional(),
  projeId: Kimlik.optional(),
  kisiselKonu: Konu.optional(),
  hesapId: Kimlik.optional(),
});
export const TerminalSecimSonucuSemasi = z.strictObject({
  hedef: TerminalSecimHedefiSemasi,
  hesapId: Kimlik,
  hesapAd: z.string().min(1),
  saglayici: z.literal('claude'),
  hassasiyet: TerminalHassasiyetiSemasi,
  guven: z.enum(['acik', 'gm']),
  gerekce: z.string().max(500).optional(),
});

const HedefVeHesap = { hedef: TerminalHedefSemasi, hesapId: Kimlik };
const TerminalKimligi = z.strictObject({ termId: Uuid });

export const TerminalBaslatParamsSemasi = z.strictObject({
  ...HedefVeHesap,
  soru: Soru.optional(),
  baslik: z.string().max(120).optional(),
  ekler: z.array(EkKimligiSemasi).min(1).max(EK_ADET_SINIRI).optional(),
  kaynakOnayi: z.literal(true).optional(),
});
export const TerminalBaslatSonucuSemasi = TerminalKimligi.extend({ sessionId: Uuid, uzaktan: z.boolean().optional() });
/** Tek giriş: hedef boşsa GM önerisi; aynı kökte canlı terminal varsa iş ona yazılır (`yeni: false`). */
export const TerminalIsVerParamsSemasi = z.strictObject({
  soru: Soru,
  projeId: Kimlik.optional(),
  kisiselKonu: Konu.optional(),
  hesapId: Kimlik.optional(),
  ekler: z.array(EkKimligiSemasi).min(1).max(EK_ADET_SINIRI).optional(),
  kaynakOnayi: z.literal(true).optional(),
});
export const TerminalIsVerSonucuSemasi = TerminalKimligi.extend({
  sessionId: Uuid,
  yeni: z.boolean(),
  hedef: TerminalHedefSemasi,
  uzaktan: z.boolean().optional(),
});

// Yeni proje önerisi ve onay kararı (yalnız ui; ofis.yaml yazımı onaydan geçer).
export const ProjeYeniOnerParamsSemasi = z.strictObject({
  id: YeniProjeIdSemasi,
  ad: z.string().trim().min(1).max(200),
  kurum: Kimlik.optional(),
  soru: Soru,
  hesapId: Kimlik.optional(),
  ekler: z.array(EkKimligiSemasi).min(1).max(EK_ADET_SINIRI).optional(),
});
export const ProjeYeniOnerSonucuSemasi = z.strictObject({
  onayId: Uuid,
  hash: OnayHashSemasi,
  id: YeniProjeIdSemasi,
  ad: z.string().min(1).max(200),
  kurum: Kimlik,
  klasorYolu: Yol,
  klasorVar: z.boolean(),
  klasorBosDegil: z.boolean(),
  ofisYamlFarki: z.string().min(1).max(4000),
});
export const ProjeYeniKararParamsSemasi = z.discriminatedUnion('karar', [
  z.strictObject({ onayId: Uuid, karar: z.literal('onayla'), hash: OnayHashSemasi, kaynakOnayi: z.literal(true).optional() }),
  z.strictObject({
    onayId: Uuid, karar: z.literal('reddet'), kisiselKonuAc: z.boolean().optional(), kaynakOnayi: z.literal(true).optional(),
  }),
]);
export const ProjeYeniKararSonucuSemasi = z.discriminatedUnion('durum', [
  z.strictObject({
    durum: z.literal('onaylandi'),
    onayId: Uuid,
    projeId: YeniProjeIdSemasi,
    klasorYolu: Yol,
    terminal: TerminalIsVerSonucuSemasi.optional(),
    /** Proje oluştu ama terminal açılamadı: kısa neden ve (varsa) host hata kodu (ör. `bellek_kritik`). */
    terminalHatasi: z.string().max(300).optional(),
    terminalHataKodu: z.string().max(60).optional(),
  }),
  z.strictObject({
    durum: z.literal('reddedildi'),
    onayId: Uuid,
    terminal: TerminalIsVerSonucuSemasi.optional(),
    /** Ret kaydedildi ama kişisel konu terminali açılamadı (ör. `bellek_kritik`); tekrar `terminal.isVer` ile. */
    terminalHatasi: z.string().max(300).optional(),
    terminalHataKodu: z.string().max(60).optional(),
  }),
]);

export const TerminalAracKategorisiSemasi = z.enum([
  'dosya', 'arama', 'kabuk', 'web', 'tarayici', 'mcp', 'altAjan', 'plan', 'diger',
]);
export const TerminalKancaOlayiSemasi = z.strictObject({
  olay: z.enum([
    'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse',
    'PostToolUseFailure', 'SubagentStart', 'SubagentStop', 'Notification', 'Stop', 'SessionEnd',
  ]),
  sessionId: Uuid,
  kategori: TerminalAracKategorisiSemasi.optional(),
  hedef: z.string().max(120).optional(),
  aracAdi: z.string().max(80).optional(),
  ajanId: z.string().max(80).optional(),
  ok: z.boolean().optional(),
  // Stop girdisindeki stop_hook_active (yalnız true iken gelir).
  stopKancasiEtkin: z.boolean().optional(),
});
export const TerminalSahneOzetiSemasi = z.strictObject({
  sessionId: Uuid,
  olaylar: z.array(TerminalKancaOlayiSemasi).max(4),
});
export const TerminalListeParamsSemasi = z.strictObject({});
export const TerminalOturumuSemasi = TerminalBaslatSonucuSemasi.extend({
  ...HedefVeHesap,
  durum: TerminalOturumDurumuSemasi,
  baslangic: GozlemZamaniSemasi,
  sonEtkinlik: GozlemZamaniSemasi,
  sahne: TerminalSahneOzetiSemasi.optional(),
});
export const TerminalListeSonucuSemasi = z.strictObject({
  oturumlar: z.array(TerminalOturumuSemasi),
  canliSayisi: z.int().nonnegative().optional(),
});

// Düz zsh kabuğu: kök yalnız hedeften çözülür, serbest yol alanı yok.
export const TerminalKabukBaslatParamsSemasi = z.strictObject({
  hedef: TerminalHedefSemasi,
  kaynakOnayi: z.literal(true).optional(),
});
export const TerminalKabukBaslatSonucuSemasi = TerminalKimligi;
export const TerminalKabukListeParamsSemasi = z.strictObject({});
export const TerminalKabukOturumuSemasi = TerminalKimligi.extend({
  hedef: TerminalHedefSemasi,
  baslangic: GozlemZamaniSemasi,
});
export const TerminalKabukListeSonucuSemasi = z.strictObject({ oturumlar: z.array(TerminalKabukOturumuSemasi) });

export const TerminalDisGecmisParamsSemasi = z.strictObject({
  ...HedefVeHesap,
  sinir: z.int().min(1).max(100).optional(),
});
export const TerminalDisOturumuSemasi = z.strictObject({
  sessionId: Uuid,
  baslik: z.string().max(200),
  sonDegisim: GozlemZamaniSemasi,
  gitDali: KisaMetin.optional(),
});
export const TerminalDisGecmisSonucuSemasi = z.strictObject({
  oturumlar: z.array(TerminalDisOturumuSemasi).max(100),
});

export const TerminalSurdurParamsSemasi = z.union([
  TerminalKimligi.extend({ kaynakOnayi: z.literal(true).optional() }),
  z.strictObject({ sessionId: Uuid, ...HedefVeHesap, kaynakOnayi: z.literal(true).optional() }),
]);
export const TerminalSurdurSonucuSemasi = TerminalKimligi.extend({ uzaktan: z.boolean().optional() });
export const TerminalAboneParamsSemasi = TerminalKimligi.extend({ sonSeq: Sira.optional() });
export const TerminalBirakParamsSemasi = TerminalKimligi;
export const TerminalOnayParamsSemasi = TerminalKimligi.extend({ seq: Sira });
export const TerminalYazParamsSemasi = TerminalKimligi.extend({
  veri: z.string().max(TERMINAL_VERI_BAYT, { abort: true })
    .refine((veri) => kodlayici.encode(veri).byteLength <= TERMINAL_VERI_BAYT, 'Terminal girdisi 64 KiB sınırını aşıyor'),
});
export const TerminalBoyutParamsSemasi = TerminalKimligi.extend({
  cols: z.int().min(2).max(1000),
  rows: z.int().min(2).max(500),
});
export const TerminalEkleParamsSemasi = TerminalKimligi.extend({ ekId: EkKimligiSemasi });
export const TerminalKapatParamsSemasi = TerminalKimligi;
export const TerminalIzleParamsSemasi = z.strictObject({});
export const TerminalOkSonucuSemasi = z.strictObject({ ok: z.boolean() });
export const TerminalBirakSonucuSemasi = TerminalOkSonucuSemasi;
export const TerminalKapanisOzetiSemasi = z.strictObject({
  durum: z.enum(['bitti', 'kesildi', 'guvenReddi']),
  cikisKodu: z.int().optional(),
});
export const TerminalAboneSonucuSemasi = TerminalOkSonucuSemasi.extend({
  nesil: Sira, eksikGecmis: z.boolean(), kapanis: TerminalKapanisOzetiSemasi.optional(),
});
export const KancaTerminalOlayParamsSemasi = z.strictObject({ olay: TerminalKancaOlayiSemasi });

// Kalkan kararına gereken alanlar; ham araç girdisi süreçte kalır.
export const TerminalKalkanOlgulariSemasi = z.strictObject({
  kategori: TerminalAracKategorisiSemasi,
  cwd: Yol.optional(),
  yollar: z.array(Yol).max(20).optional(),
  komut: z.string().max(64_000).optional(),
  mcpSunucu: KisaMetin.optional(),
  mcpKaynagi: KisaMetin.optional(),
  url: Yol.optional(),
  eylem: KisaMetin.optional(),
  islem: KisaMetin.optional(),
  yontem: KisaMetin.optional(),
  engelliYol: Yol.optional(),
});
export const KancaKalkanSorParamsSemasi = z.strictObject({
  sessionId: Uuid,
  aracAdi: AracAdi,
  olgular: TerminalKalkanOlgulariSemasi,
});
export const KancaKalkanSorSonucuSemasi = z.strictObject({
  karar: z.enum(['izin', 'sor', 'reddet', 'serbest']),
  gerekce: z.string().max(500).optional(),
  komut: z.string().max(4000).optional(),
});

// Host, geç kalan çerçeveleri ayırt etmek için modRev ekler.
const TerminalCerceveTabani = TerminalKimligi.extend({ modRev: Sira.optional() });
export const TerminalVeriCercevesiSemasi = TerminalCerceveTabani.extend({
  tur: z.literal('terminal.veri'),
  nesil: Sira,
  seq: Sira,
  veri: z.base64().max(TERMINAL_VERI_BAYT),
});
export const TerminalDurumCercevesiSemasi = TerminalCerceveTabani.extend({
  tur: z.literal('terminal.durum'),
  nesil: Sira,
  durum: TerminalOturumDurumuSemasi.or(z.literal('guvenReddi')),
  cikisKodu: z.int().optional(),
});
export const TerminalSahneCercevesiSemasi = TerminalCerceveTabani.extend({
  tur: z.literal('terminal.sahne'),
  olay: TerminalKancaOlayiSemasi,
});
export const TerminalCercevesiSemasi = z.discriminatedUnion('tur', [
  TerminalVeriCercevesiSemasi, TerminalDurumCercevesiSemasi, TerminalSahneCercevesiSemasi,
]);

export type TerminalHedef = z.infer<typeof TerminalHedefSemasi>;
export type YeniProjeHedef = z.infer<typeof YeniProjeHedefSemasi>;
export type TerminalSecimHedefi = z.infer<typeof TerminalSecimHedefiSemasi>;
export type TerminalHassasiyeti = z.infer<typeof TerminalHassasiyetiSemasi>;
export type TerminalOturumDurumu = z.infer<typeof TerminalOturumDurumuSemasi>;
export type TerminalSecimParams = z.infer<typeof TerminalSecimParamsSemasi>;
export type TerminalSecimSonucu = z.infer<typeof TerminalSecimSonucuSemasi>;
export type TerminalBaslatParams = z.infer<typeof TerminalBaslatParamsSemasi>;
export type TerminalBaslatSonucu = z.infer<typeof TerminalBaslatSonucuSemasi>;
export type TerminalIsVerParams = z.infer<typeof TerminalIsVerParamsSemasi>;
export type TerminalIsVerSonucu = z.infer<typeof TerminalIsVerSonucuSemasi>;
export type ProjeYeniOnerParams = z.infer<typeof ProjeYeniOnerParamsSemasi>;
export type ProjeYeniOnerSonucu = z.infer<typeof ProjeYeniOnerSonucuSemasi>;
export type ProjeYeniKararParams = z.infer<typeof ProjeYeniKararParamsSemasi>;
export type ProjeYeniKararSonucu = z.infer<typeof ProjeYeniKararSonucuSemasi>;
export type TerminalOturumu = z.infer<typeof TerminalOturumuSemasi>;
export type TerminalListeParams = z.infer<typeof TerminalListeParamsSemasi>;
export type TerminalListeSonucu = z.infer<typeof TerminalListeSonucuSemasi>;
export type TerminalKabukBaslatParams = z.infer<typeof TerminalKabukBaslatParamsSemasi>;
export type TerminalKabukBaslatSonucu = z.infer<typeof TerminalKabukBaslatSonucuSemasi>;
export type TerminalKabukListeParams = z.infer<typeof TerminalKabukListeParamsSemasi>;
export type TerminalKabukOturumu = z.infer<typeof TerminalKabukOturumuSemasi>;
export type TerminalKabukListeSonucu = z.infer<typeof TerminalKabukListeSonucuSemasi>;
export type TerminalSahneOzeti = z.infer<typeof TerminalSahneOzetiSemasi>;
export type TerminalDisGecmisParams = z.infer<typeof TerminalDisGecmisParamsSemasi>;
export type TerminalDisOturumu = z.infer<typeof TerminalDisOturumuSemasi>;
export type TerminalDisGecmisSonucu = z.infer<typeof TerminalDisGecmisSonucuSemasi>;
export type TerminalSurdurParams = z.infer<typeof TerminalSurdurParamsSemasi>;
export type TerminalSurdurSonucu = z.infer<typeof TerminalSurdurSonucuSemasi>;
export type TerminalAboneParams = z.infer<typeof TerminalAboneParamsSemasi>;
export type TerminalBirakParams = z.infer<typeof TerminalBirakParamsSemasi>;
export type TerminalAboneSonucu = z.infer<typeof TerminalAboneSonucuSemasi>;
export type TerminalKapanisOzeti = z.infer<typeof TerminalKapanisOzetiSemasi>;
export type TerminalOnayParams = z.infer<typeof TerminalOnayParamsSemasi>;
export type TerminalYazParams = z.infer<typeof TerminalYazParamsSemasi>;
export type TerminalBoyutParams = z.infer<typeof TerminalBoyutParamsSemasi>;
export type TerminalEkleParams = z.infer<typeof TerminalEkleParamsSemasi>;
export type TerminalKapatParams = z.infer<typeof TerminalKapatParamsSemasi>;
export type TerminalIzleParams = z.infer<typeof TerminalIzleParamsSemasi>;
export type TerminalOkSonucu = z.infer<typeof TerminalOkSonucuSemasi>;
export type TerminalAracKategorisi = z.infer<typeof TerminalAracKategorisiSemasi>;
export type TerminalKancaOlayi = z.infer<typeof TerminalKancaOlayiSemasi>;
export type KancaTerminalOlayParams = z.infer<typeof KancaTerminalOlayParamsSemasi>;
export type TerminalKalkanOlgulari = z.infer<typeof TerminalKalkanOlgulariSemasi>;
export type KancaKalkanSorParams = z.infer<typeof KancaKalkanSorParamsSemasi>;
export type KancaKalkanSorSonucu = z.infer<typeof KancaKalkanSorSonucuSemasi>;
export type TerminalVeriCercevesi = z.infer<typeof TerminalVeriCercevesiSemasi>;
export type TerminalDurumCercevesi = z.infer<typeof TerminalDurumCercevesiSemasi>;
export type TerminalSahneCercevesi = z.infer<typeof TerminalSahneCercevesiSemasi>;
export type TerminalCercevesi = z.infer<typeof TerminalCercevesiSemasi>;

export function terminalSahneSunumu(ham: unknown, hassasiyet: TerminalHassasiyeti): TerminalSahneCercevesi {
  const cerceve = TerminalSahneCercevesiSemasi.parse(ham);
  if (hassasiyet === 'ozel') delete cerceve.olay.hedef;
  return cerceve;
}

export function terminalListeKayitSunumu(): TerminalListeSonucu {
  return { oturumlar: [] };
}

export function terminalKabukListeKayitSunumu(): TerminalKabukListeSonucu {
  return { oturumlar: [] };
}

// İşleyici kayıtta kayit_modu verir; çıkış hattı yanlışlıkla üretilen sonucu durdurur.
export function terminalKayitModundaReddet(): never {
  throw new Error('Terminal sonucu kayıt modunda kapalı');
}

/** Kayıt modunda yalnız terminalsiz ret (`reddedildi`) geçer; onay/terminal açılışı reddedilir. */
export function projeYeniKararKayitSunumu(sonuc: unknown): ProjeYeniKararSonucu {
  const s = ProjeYeniKararSonucuSemasi.parse(sonuc);
  if (s.durum === 'reddedildi' && s.terminal === undefined) return { durum: s.durum, onayId: s.onayId };
  return terminalKayitModundaReddet();
}

export function terminalKalkanKayitSunumu(sonuc: unknown): KancaKalkanSorSonucu {
  return { karar: KancaKalkanSorSonucuSemasi.parse(sonuc).karar };
}
