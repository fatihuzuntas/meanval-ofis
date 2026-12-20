// Bağlantılar ekranı sözleşmesi: Telegram botu, sohbet eşleme, PIN ve Coolify token'ları.
// Renderer'a sır asla dönmez; yalnız var/yok, bot adı, sohbet ••son4 ve panel durumu.
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktaracak; döngü olmasın).
import { z } from 'zod';

export const BAGLANTI_METOTLARI = [
  'baglanti.durum',
  'baglanti.telegramBotYaz',
  'baglanti.telegramEslemeBaslat',
  'baglanti.telegramEslemeDurum',
  'baglanti.telegramEslemeIptal',
  'baglanti.telegramPinAyarla',
  'baglanti.coolifyYaz',
  'baglanti.googleIstemciYaz',
  'baglanti.sirSil',
] as const;
export type BaglantiMetodu = (typeof BAGLANTI_METOTLARI)[number];

export const BAGLANTI_HATA_KODLARI = [
  'kayit_modu',
  'gecersiz_bicim',
  'telegram_reddetti',
  'telegram_erisilemedi',
  'keychain_yazilamadi',
  'bot_yok',
  'esleme_suruyor',
  'esleme_yok',
  'dinleyici_mesgul',
  'panel_yok',
  'coolify_reddetti',
  'coolify_erisilemedi',
] as const;
export type BaglantiHataKodu = (typeof BAGLANTI_HATA_KODLARI)[number];

export const BOT_TOKEN_DESENI = /^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$/;
export const COOLIFY_TOKEN_DESENI = /^[A-Za-z0-9][A-Za-z0-9._:|~+/=-]{7,511}$/;
export const GOOGLE_ISTEMCI_ID_DESENI = /^[0-9A-Za-z._-]{8,200}\.apps\.googleusercontent\.com$/;
export const GOOGLE_ISTEMCI_SIR_DESENI = /^[A-Za-z0-9_-]{8,200}$/;
export const TELEGRAM_PIN_DESENI = /^[0-9]{4,12}$/;
/** Telegram askıda: kod yerinde, çalışma anı ve arayüz kapalı (yerini Meanval Cep aldı). */
export const TELEGRAM_ACIK: boolean = false;

const PanelKimligi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const BotAdi = z.string().regex(/^[A-Za-z0-9_]{5,64}$/);
const SohbetEtiketi = z.string().regex(/^••[0-9]{1,4}$/);
const VarYok = z.enum(['var', 'yok', 'gecersiz']);

export const BaglantiShowcaseDurumuSemasi = z.strictObject({
  hedef: z.enum(['var', 'yok']), // ofis.yaml crm.url
  okuma: z.enum(['var', 'yok', 'okunamadi']), // okunamadi: Keychain erişimi hata verdi
  yazma: z.enum(['var', 'yok', 'okunamadi']),
  defter: z.enum(['var', 'yok', 'okunamadi']).optional(), // ledger:read; eski host göndermez
  gelistirme: z.literal(true).optional(), // geliştirme host'u `ofis.dev.*` anahtarlarını okur
});
export type BaglantiShowcaseDurumu = z.infer<typeof BaglantiShowcaseDurumuSemasi>;

export const BaglantiDurumParamsSemasi = z.strictObject({});
export const BaglantiDurumSonucuSemasi = z.strictObject({
  telegram: z.strictObject({
    yapilandirma: z.enum(['yok', 'kapali', 'eksik', 'etkin']), // ofis.yaml telegram bloğu (eksik: sir/sohbetSir adı yok)
    bot: VarYok,
    botAdi: BotAdi.nullable(), // @'siz kullanıcı adı; bilinmiyorsa null
    sohbet: VarYok,
    sohbetEtiketi: SohbetEtiketi.nullable(), // "••1234"
    pin: z.enum(['var', 'yok']),
    dinleme: z.enum(['kapali', 'dinliyor', 'hatali']),
    oturum: z.enum(['acik', 'kapali', 'kilitli']),
  }),
  coolify: z
    .array(
      z.strictObject({
        panelId: PanelKimligi,
        kurumId: z.string().min(1).max(200),
        okuma: VarYok,
        yazma: VarYok,
      }),
    )
    .max(50),
  google: z.enum(['var', 'yok']).optional(),
  showcase: BaglantiShowcaseDurumuSemasi.optional(), // eski host yanıtları geçerli kalsın
});

export const BaglantiTelegramBotYazParamsSemasi = z.strictObject({
  token: z.string().regex(BOT_TOKEN_DESENI),
});
export const BaglantiTelegramBotYazSonucuSemasi = z.strictObject({ botAdi: BotAdi });

export const BaglantiEslemeBaslatParamsSemasi = z.strictObject({});
export const BaglantiEslemeBaslatSonucuSemasi = z.strictObject({
  eslemeId: z.uuid(),
  kod: z.string().regex(/^[A-Za-z0-9_-]{12}$/), // tek kullanımlık, ekranda gösterilir
  botAdi: BotAdi,
  derinBaglanti: z
    .string()
    .regex(/^https:\/\/t\.me\/[A-Za-z0-9_]{5,64}\?start=[A-Za-z0-9_-]{12}$/),
  sonGecerlilik: z.int().nonnegative(),
});

export const BaglantiEslemeDurumParamsSemasi = z.strictObject({ eslemeId: z.uuid() });
export const BaglantiEslemeDurumSonucuSemasi = z.strictObject({
  durum: z.enum(['bekliyor', 'eslendi', 'suresi_doldu', 'iptal', 'hata']),
  sohbetEtiketi: SohbetEtiketi.nullable(),
});

export const BaglantiEslemeIptalParamsSemasi = z.strictObject({ eslemeId: z.uuid() });
export const BaglantiTamamSonucuSemasi = z.strictObject({ tamam: z.literal(true) });

export const BaglantiPinAyarlaParamsSemasi = z.strictObject({
  pin: z.string().regex(TELEGRAM_PIN_DESENI),
});

export const BaglantiCoolifyYazParamsSemasi = z.strictObject({
  panelId: PanelKimligi,
  tur: z.enum(['okuma', 'yazma']),
  token: z.string().regex(COOLIFY_TOKEN_DESENI),
});
export const BaglantiCoolifyYazSonucuSemasi = z.strictObject({ surum: z.string().max(40) });

export const BaglantiGoogleIstemciYazParamsSemasi = z.strictObject({
  id: z.string().regex(GOOGLE_ISTEMCI_ID_DESENI),
  sir: z.string().regex(GOOGLE_ISTEMCI_SIR_DESENI),
});

export const BaglantiSirHedefiSemasi = z.discriminatedUnion('tur', [
  z.strictObject({ tur: z.literal('google.istemci') }),
  z.strictObject({ tur: z.literal('telegram.bot') }),
  z.strictObject({ tur: z.literal('telegram.sohbet') }),
  z.strictObject({ tur: z.literal('telegram.pin') }),
  z.strictObject({
    tur: z.literal('coolify'),
    panelId: PanelKimligi,
    anahtar: z.enum(['okuma', 'yazma']),
  }),
]);
export const BaglantiSirSilParamsSemasi = z.strictObject({ hedef: BaglantiSirHedefiSemasi });

export type BaglantiDurumParams = z.infer<typeof BaglantiDurumParamsSemasi>;
export type BaglantiDurumSonucu = z.infer<typeof BaglantiDurumSonucuSemasi>;
export type BaglantiTelegramBotYazParams = z.infer<typeof BaglantiTelegramBotYazParamsSemasi>;
export type BaglantiTelegramBotYazSonucu = z.infer<typeof BaglantiTelegramBotYazSonucuSemasi>;
export type BaglantiEslemeBaslatParams = z.infer<typeof BaglantiEslemeBaslatParamsSemasi>;
export type BaglantiEslemeBaslatSonucu = z.infer<typeof BaglantiEslemeBaslatSonucuSemasi>;
export type BaglantiEslemeDurumParams = z.infer<typeof BaglantiEslemeDurumParamsSemasi>;
export type BaglantiEslemeDurumSonucu = z.infer<typeof BaglantiEslemeDurumSonucuSemasi>;
export type BaglantiEslemeIptalParams = z.infer<typeof BaglantiEslemeIptalParamsSemasi>;
export type BaglantiTamamSonucu = z.infer<typeof BaglantiTamamSonucuSemasi>;
export type BaglantiPinAyarlaParams = z.infer<typeof BaglantiPinAyarlaParamsSemasi>;
export type BaglantiCoolifyYazParams = z.infer<typeof BaglantiCoolifyYazParamsSemasi>;
export type BaglantiCoolifyYazSonucu = z.infer<typeof BaglantiCoolifyYazSonucuSemasi>;
export type BaglantiSirHedefi = z.infer<typeof BaglantiSirHedefiSemasi>;
export type BaglantiSirSilParams = z.infer<typeof BaglantiSirSilParamsSemasi>;

// Metot -> param ve sonuç şeması eşlemesi (lead rpcMetot.ts'e bunu bağlar).
export const BAGLANTI_SEMALARI = {
  'baglanti.durum': { params: BaglantiDurumParamsSemasi, sonuc: BaglantiDurumSonucuSemasi },
  'baglanti.telegramBotYaz': {
    params: BaglantiTelegramBotYazParamsSemasi,
    sonuc: BaglantiTelegramBotYazSonucuSemasi,
  },
  'baglanti.telegramEslemeBaslat': {
    params: BaglantiEslemeBaslatParamsSemasi,
    sonuc: BaglantiEslemeBaslatSonucuSemasi,
  },
  'baglanti.telegramEslemeDurum': {
    params: BaglantiEslemeDurumParamsSemasi,
    sonuc: BaglantiEslemeDurumSonucuSemasi,
  },
  'baglanti.telegramEslemeIptal': {
    params: BaglantiEslemeIptalParamsSemasi,
    sonuc: BaglantiTamamSonucuSemasi,
  },
  'baglanti.telegramPinAyarla': {
    params: BaglantiPinAyarlaParamsSemasi,
    sonuc: BaglantiTamamSonucuSemasi,
  },
  'baglanti.coolifyYaz': {
    params: BaglantiCoolifyYazParamsSemasi,
    sonuc: BaglantiCoolifyYazSonucuSemasi,
  },
  'baglanti.googleIstemciYaz': { params: BaglantiGoogleIstemciYazParamsSemasi, sonuc: BaglantiTamamSonucuSemasi },
  'baglanti.sirSil': { params: BaglantiSirSilParamsSemasi, sonuc: BaglantiTamamSonucuSemasi },
} as const satisfies Record<BaglantiMetodu, { params: z.ZodType; sonuc: z.ZodType }>;
