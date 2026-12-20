// Röle WS denetim çerçeveleri (mobil-uygulama §7; E2E değil, `t` ayırıcılı JSON).
import { z } from 'zod';
import { RoleHataKoduSemasi } from './hatalar.js';
import { Kimlik22Semasi, MAC_KIMLIGI } from './kimlik.js';
import { EslemeKatilimSemasi } from './esleme.js';
import { ETIKETLER } from './muhur.js';
import { SORU_PARCA_EN_COK, SoruMesajlariSemasi, SoruRetNedeniSemasi } from './soru.js';
import { ZarfSemasi } from './zarf.js';
import { b64BaytSemasi } from './yukler.js';

export const WS_YOLU = '/v1/ws';
export const WS_SURUMU = 1 as const;

export const WS_KAPANIS = {
  gecersizCerceve: 4400,
  kimlikDogrulanamadi: 4401,
  cihazIptal: 4403,
  nabizZamanAsimi: 4408,
  baskaOturum: 4409,
} as const;

export const NABIZ_ARALIGI_MS = 25_000;
export const NABIZ_SESSIZLIK_MS = 60_000;
/** İstemci: 2 ardışık yanıtsız nabız (10 sn bekleme) → yeniden bağlan. */
export const NABIZ_YANIT_BEKLEME_MS = 10_000;
export const KANIT_SURESI_MS = 10_000;
export const EN_BUYUK_CERCEVE = 1_048_576;
export const TESLIM_EN_COK = 100;
export const BEKLEYENLER_EN_COK = 200;
export const PUSH_PLAN_EN_COK = 500;

/** Geri çekilme: 1,2,4…60 sn, ±%20 (rastgele ∈ [0,1)). */
export function geriCekilmeMs(deneme: number, rastgele: number = Math.random()): number {
  const taban = Math.min(60_000, 1000 * 2 ** Math.max(0, Math.min(deneme, 6)));
  return Math.round(taban * (0.8 + 0.4 * rastgele));
}

/** Kanıt imza mesajı: "meanval-cep/v1/ws\nrol\nkimlik\nnonce\nzaman". */
export function wsKanitMesaji(rol: 'mac' | 'tel', kimlik: string, nonce: string, zaman: number): string {
  return `${ETIKETLER.ws}\n${rol}\n${kimlik}\n${nonce}\n${zaman}`;
}

const Tam = z.int().nonnegative();
const KimlikListesi = (en: number) => z.array(Kimlik22Semasi).max(en);

export const PushOgesiSemasi = z.strictObject({
  pushId: Kimlik22Semasi,
  zaman: Tam,
  govde: z.string().min(1).max(8192).regex(/^[A-Za-z0-9_-]+$/),
  ttlSn: z.int().min(60).max(86400),
  aciliyet: z.enum(['normal', 'high']),
  konu: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).optional(),
  ertele: z.strictObject({ dk: z.int().min(1).max(120), hak: z.int().min(0).max(10) }).nullable(),
});
export type PushOgesi = z.infer<typeof PushOgesiSemasi>;

export const MerhabaCercevesiSemasi = z
  .strictObject({
    t: z.literal('merhaba'),
    rol: z.enum(['mac', 'tel']),
    kimlik: z.union([z.literal(MAC_KIMLIGI), Kimlik22Semasi]),
    surum: z.literal(WS_SURUMU),
  })
  .refine((c) => (c.rol === 'mac') === (c.kimlik === MAC_KIMLIGI), 'rol ve kimlik uyuşmuyor');

const ortakIstemci = [
  MerhabaCercevesiSemasi,
  z.strictObject({ t: z.literal('kanit'), imza: b64BaytSemasi(64) }),
  z.strictObject({ t: z.literal('zarf'), zarf: ZarfSemasi }),
  z.strictObject({ t: z.literal('teslim'), idler: KimlikListesi(TESLIM_EN_COK).min(1) }),
  z.strictObject({ t: z.literal('bekleyenler'), en: z.int().min(1).max(BEKLEYENLER_EN_COK) }),
  z.strictObject({ t: z.literal('nabiz'), z: Tam }),
] as const;

const yalnizMac = [
  z.strictObject({ t: z.literal('esleme.ac'), eslemeId: Kimlik22Semasi, bitis: Tam }),
  z.strictObject({ t: z.literal('esleme.onayla'), eslemeId: Kimlik22Semasi, cihazId: Kimlik22Semasi }),
  z.strictObject({ t: z.literal('esleme.reddet'), eslemeId: Kimlik22Semasi }),
  z.strictObject({ t: z.literal('cihaz.iptal'), cihazId: Kimlik22Semasi }),
  z.strictObject({
    t: z.literal('push.plan'),
    cihazId: Kimlik22Semasi,
    ogeler: z.array(PushOgesiSemasi).max(PUSH_PLAN_EN_COK),
    ufukBitis: Tam,
  }),
  z.strictObject({ t: z.literal('push.simdi'), cihazId: Kimlik22Semasi, oge: PushOgesiSemasi }),
  // Mac-önce soru: kabul/ret, yanıt parçaları ve bitiş (usage).
  z.strictObject({ t: z.literal('soru.kabul'), soruId: Kimlik22Semasi }),
  z.strictObject({ t: z.literal('soru.ret'), soruId: Kimlik22Semasi, neden: SoruRetNedeniSemasi }),
  z.strictObject({ t: z.literal('soru.parca'), soruId: Kimlik22Semasi, metin: z.string().min(1).max(SORU_PARCA_EN_COK) }),
  z.strictObject({ t: z.literal('soru.bitti'), soruId: Kimlik22Semasi, girdi: Tam, cikti: Tam }),
] as const;

export const IstemciCercevesiSemasi = z.discriminatedUnion('t', [...ortakIstemci, ...yalnizMac]);
export type IstemciCercevesi = z.infer<typeof IstemciCercevesiSemasi>;
export type IstemciCerceveTuru = IstemciCercevesi['t'];
/** Yalnız Mac bağlantısının gönderebileceği çerçeveler. */
export const MAC_CERCEVE_TURLERI: ReadonlySet<IstemciCerceveTuru> = new Set([
  'esleme.ac', 'esleme.onayla', 'esleme.reddet', 'cihaz.iptal', 'push.plan', 'push.simdi',
  'soru.kabul', 'soru.ret', 'soru.parca', 'soru.bitti',
]);

export const KarsiDurumuSemasi = z.strictObject({ cevrimici: z.boolean(), sonGorulme: Tam.nullable() });
export const PushUcDurumuSemasi = z.enum(['gecerli', 'gecersiz_uc', 'abone_yok']);

export const RoleCercevesiSemasi = z.discriminatedUnion('t', [
  z.strictObject({ t: z.literal('meydan'), nonce: b64BaytSemasi(32), zaman: Tam }),
  z.strictObject({ t: z.literal('hazir'), karsi: KarsiDurumuSemasi, zaman: Tam }),
  z.strictObject({ t: z.literal('zarf'), zarf: ZarfSemasi }),
  z.strictObject({ t: z.literal('alindi'), id: Kimlik22Semasi }),
  z.strictObject({ t: z.literal('bekleyen.bitti'), kalan: Tam }),
  z.strictObject({ t: z.literal('nabiz.yanit'), z: Tam }),
  z.strictObject({ t: z.literal('karsi'), cevrimici: z.boolean(), sonGorulme: Tam.nullable() }),
  z.strictObject({ t: z.literal('esleme.katilim'), katilim: EslemeKatilimSemasi }),
  z.strictObject({ t: z.literal('suresi_doldu'), idler: z.array(Kimlik22Semasi).max(1000) }),
  z.strictObject({ t: z.literal('push.durum'), cihazId: Kimlik22Semasi, durum: PushUcDurumuSemasi }),
  z.strictObject({ t: z.literal('hata'), kod: RoleHataKoduSemasi, id: Kimlik22Semasi.optional() }),
  // Mac-önce soru (E2E değil; röle API yolunda metni zaten açık görür).
  z.strictObject({ t: z.literal('soru.sor'), soruId: Kimlik22Semasi, mesajlar: SoruMesajlariSemasi }),
  z.strictObject({ t: z.literal('soru.iptal'), soruId: Kimlik22Semasi }),
]);
export type RoleCercevesi = z.infer<typeof RoleCercevesiSemasi>;
export type RoleCerceveTuru = RoleCercevesi['t'];
