// Mac uykudayken hatırlatma (mobil-uygulama §9): önümüzdeki `pushUfukGun` günün ilaç, takvim ve vade
// bildirimleri telefonun Web Push anahtarlarına RFC 8291 ile şifrelenip röleye zamanıyla bırakılır.
// Röle yalnız zaman + opak kimlik görür. Metinler HER ZAMAN nötr: ilaç adı, doz, takvim başlığı, tutar yok.
// Açık alanlar tek tip (aynı süre, aciliyet, erteleme hakkı) ve kimlik Mac–cihaz ortak sırrıyla türetilir:
// röle öğenin ilaç mı takvim mi ödeme mi olduğunu ya da tarihten kimliği çıkaramaz.
import type { MacDilim } from '@ofis/contracts';
import {
  altKripto, b64e, ETIKETLER, hkdf, kanonik, sha256, utf8, webPushSifrele, x25519AcikIceAktar, DAKIKA_MS, GUN_MS,
  type IstemciCercevesi, type PushOgesi,
} from '@ofis/mobil-protokol';
import type { MacAnahtarlari } from './anahtarlar.js';
import { istanbulZamani } from '../finans/tarih.js';
import type { IlacPushOrnegi } from '../kisisel/hatirlatma/mobilPlan.js';
import type { CihazSatiri } from './depo.js';

export const PUSH_YENILEME_MS = 6 * 3_600_000;
const TAKVIM_ONCE_MS = 10 * DAKIKA_MS;

const DILIM: Record<MacDilim, string> = {
  sabah: 'Sabah', ogle: 'Öğle', aksam: 'Akşam', gece: 'Gece', ek1: 'Ek', ek2: 'Ek', ek3: 'Ek', ek4: 'Ek',
};

export type PushTuru = 'ilac' | 'takvim' | 'vade' | 'is' | 'onay' | 'deneme';

/** Telefonda tarayıcının çözdüğü düz metin (nötr). */
export interface PushDuzMetni {
  v: 1;
  pushId: string;
  tur: PushTuru;
  baslik: string;
  govde: string;
  etiket: string;
  zaman: number;
  fireId?: string;
  tabanRevizyon?: number;
  eylemler?: ('aldim' | 'ertele')[];
}

export interface PushKaynaklari {
  /** Kasa kilitli: plan gönderilmez (eski plan kalır). */
  kasaKilitli: () => boolean;
  ilac: (simdi: number, ufukMs: number) => IlacPushOrnegi[];
  ilacAyar: () => { gecerlilikDk: number; ertelemeDk: number; enFazlaErteleme: number };
  /** Takvim olaylarının başlangıçları (ufuk içinde). */
  takvim: (ufukGun: number) => { baslangic: number; tumGun: boolean }[];
  /** Vade tarihleri (YYYY-MM-DD). */
  vadeler: () => string[];
  /** Açık yapılacakların vade günü (YYYY-MM-DD) ve varsa saati (HH:MM). */
  yapilacak?: () => { gun: string | null; saat: string | null }[];
  /** Bu cihazdan bu örnek için uygulanmış ertele sayısı (taban revizyon). */
  erteleSayisi: (fireId: string) => number;
}

export interface PushSecimi {
  ilac: boolean;
  takvim: boolean;
  vade: boolean;
  ufukGun: number;
}

/** Öğe anahtarından kararlı opak kimlik üretir (aynı öğe aynı kimlik; röle planı atomik değiştirir). */
export type PushKimlikUretici = (anahtar: string) => Promise<string>;

/** Abonelik anahtarlarının parmak izi: SHA-256(p256dh|auth) ilk 8 bayt; abonelik yoksa sabit. */
async function aboneIzi(cihaz: CihazSatiri): Promise<string> {
  if (cihaz.push === null) return '-';
  return b64e((await sha256(utf8(`${cihaz.push.p256dh}|${cihaz.push.auth}`))).slice(0, 8));
}

/**
 * Kimlik Mac X gizli + cihaz X açık ortak sırrından (HKDF, birleşim etiketi; `birlesimAnahtari` ile aynı türetme):
 * röle anahtar uzayını deneyerek doğrulayamaz. Ortak sır plan başına bir kez türetilir. Abonelik anahtarı
 * parmak izi de girer: anahtar değişince kimlikler değişir, röle eski anahtarla şifreli bekleyenleri siler.
 */
export function pushKimlikUreticisi(anahtar: MacAnahtarlari, cihaz: CihazSatiri): PushKimlikUretici {
  let ortak: Promise<Uint8Array<ArrayBuffer>> | null = null;
  let iz: Promise<string> | null = null;
  return async (a) => {
    ortak ??= x25519AcikIceAktar(cihaz.xPub).then(async (karsi) =>
      new Uint8Array(await altKripto().deriveBits({ name: 'X25519', public: karsi }, anahtar.x.gizli, 256)));
    iz ??= aboneIzi(cihaz);
    return b64e(await hkdf(await ortak, utf8(ETIKETLER.birlesim), utf8(`push|${await iz}|${a}`), 16));
  };
}

function saatMetni(ms: number): string {
  const z = istanbulZamani(ms);
  return `${String(z.saat).padStart(2, '0')}:${String(z.dakika).padStart(2, '0')}`;
}

function gun09(gun: string): number {
  // Europe/Istanbul UTC+3 (DST yok): 09:00 yerel = 06:00Z.
  return Date.parse(`${gun}T06:00:00Z`);
}

function gunSaat(gun: string, saat: string): number {
  // İstanbul UTC+3 sabit (gun09 ile aynı yaklaşım). '24:00' ertesi güne kaymasın: yalnız HH:MM 00–23.
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(saat)) return NaN;
  return Date.parse(`${gun}T${saat}:00+03:00`);
}

type PlanOgesi = { duz: PushDuzMetni; ttlSn: number; aciliyet: 'normal' | 'high'; ertele: PushOgesi['ertele'] };

export type PushKaynakAdi = 'ilac' | 'takvim' | 'yapilacak' | 'vade';

/** Düz plan ve okunamayan kaynaklar (hatalı boş sonuç geçerli boştan ayrılır). */
export interface DuzPlan {
  ogeler: PlanOgesi[];
  hatalar: PushKaynakAdi[];
}

/** Şifrelenmemiş plan (parmak izi ve test için). Açık alanlar (süre, aciliyet, erteleme) tüm öğelerde aynı. */
export async function duzPlanUret(k: PushKaynaklari, sec: PushSecimi, simdi: number, pushKimligi: PushKimlikUretici): Promise<PlanOgesi[]> {
  return (await duzPlanHazirla(k, sec, simdi, pushKimligi)).ogeler;
}

/** Kaynaklar ayrı ayrı okunur: biri hata verirse diğerlerinin öğeleri planlanır, hata ada göre bildirilir. */
export async function duzPlanHazirla(k: PushKaynaklari, sec: PushSecimi, simdi: number, pushKimligi: PushKimlikUretici): Promise<DuzPlan> {
  const ufukMs = sec.ufukGun * GUN_MS;
  const ogeler: PlanOgesi[] = [];
  const hatalar: PushKaynakAdi[] = [];
  const oku = <T>(ad: PushKaynakAdi, f: () => T[]): T[] => {
    try {
      return f();
    } catch {
      hatalar.push(ad);
      return [];
    }
  };
  const a = k.ilacAyar();
  const ortak = {
    ttlSn: Math.min(86_400, Math.max(60, a.gecerlilikDk * 60)), aciliyet: 'high' as const,
    ertele: { dk: Math.min(120, Math.max(1, a.ertelemeDk)), hak: Math.min(10, Math.max(0, a.enFazlaErteleme)) },
  };
  if (sec.ilac) {
    for (const o of oku('ilac', () => k.ilac(simdi, ufukMs))) {
      const taban = Math.max(1, o.revizyon - k.erteleSayisi(o.fireId));
      ogeler.push({
        duz: {
          v: 1, pushId: await pushKimligi(`ilac|${o.fireId}|${o.revizyon}`), tur: 'ilac', baslik: 'Hatırlatma',
          govde: `${DILIM[o.dilim]} hatırlatması`, etiket: `ilac-${o.fireId.slice(0, 8)}`, zaman: o.zaman,
          fireId: o.fireId, tabanRevizyon: taban, eylemler: ['aldim', 'ertele'],
        },
        ...ortak,
      });
    }
  }
  if (sec.takvim) {
    for (const o of oku('takvim', () => k.takvim(sec.ufukGun))) {
      const zaman = o.tumGun ? o.baslangic + 9 * 3_600_000 : o.baslangic - TAKVIM_ONCE_MS;
      if (zaman <= simdi || zaman > simdi + ufukMs) continue;
      ogeler.push({
        duz: {
          v: 1, pushId: await pushKimligi(`takvim|${o.baslangic}|${o.tumGun ? 1 : 0}`), tur: 'takvim', baslik: 'Takvim',
          govde: o.tumGun ? 'Takvim · bugün' : `Takvim · ${saatMetni(o.baslangic)}`, etiket: `takvim-${o.baslangic}`, zaman,
        },
        ...ortak,
      });
    }
    // Yapılacaklar takvim türüyle gider; metin nötr (öğe metni, sınıfı, kaynağı yok).
    const saatli = new Map<number, { saat: string; n: number }>();
    const gunluk = new Map<string, number>();
    for (const y of oku('yapilacak', () => k.yapilacak?.() ?? [])) {
      if (y.gun === null) continue;
      if (y.saat === null) { gunluk.set(y.gun, (gunluk.get(y.gun) ?? 0) + 1); continue; }
      const an = gunSaat(y.gun, y.saat);
      if (Number.isNaN(an)) continue;
      saatli.set(an, { saat: y.saat, n: (saatli.get(an)?.n ?? 0) + 1 });
    }
    for (const [an, { saat, n }] of saatli) {
      if (an <= simdi || an > simdi + ufukMs) continue;
      ogeler.push({
        duz: {
          v: 1, pushId: await pushKimligi(`yapilacak|${an}|${n}`), tur: 'takvim', baslik: 'Yapılacak',
          govde: `Yapılacak · ${saat}`, etiket: `yapilacak-${an}`, zaman: an,
        },
        ...ortak,
      });
    }
    for (const [gun, n] of gunluk) {
      const zaman = gun09(gun);
      if (Number.isNaN(zaman) || zaman <= simdi || zaman > simdi + ufukMs) continue;
      ogeler.push({
        duz: {
          v: 1, pushId: await pushKimligi(`yapilacak|${gun}|${n}`), tur: 'takvim', baslik: 'Yapılacak',
          govde: `Bugün ${n} yapılacak`, etiket: `yapilacak-${gun}`, zaman,
        },
        ...ortak,
      });
    }
  }
  if (sec.vade) {
    const sayilar = new Map<string, number>();
    for (const g of oku('vade', () => k.vadeler())) sayilar.set(g, (sayilar.get(g) ?? 0) + 1);
    for (const [gun, n] of sayilar) {
      const zaman = gun09(gun);
      if (Number.isNaN(zaman) || zaman <= simdi || zaman > simdi + ufukMs) continue;
      ogeler.push({
        duz: {
          v: 1, pushId: await pushKimligi(`vade|${gun}|${n}`), tur: 'vade', baslik: 'Ödeme',
          govde: `Bugün ${n} ödeme`, etiket: `vade-${gun}`, zaman,
        },
        ...ortak,
      });
    }
  }
  return { ogeler: ogeler.sort((a, b) => a.duz.zaman - b.duz.zaman).slice(0, 500), hatalar };
}

/** Düz metni cihazın p256dh/auth anahtarlarına şifreleyip röle öğesine çevirir. */
export async function pushOgesiSifrele(cihaz: CihazSatiri, o: PlanOgesi): Promise<PushOgesi | null> {
  if (cihaz.push === null) return null;
  const govde = await webPushSifrele({
    p256dh: cihaz.push.p256dh, auth: cihaz.push.auth, duzMetin: utf8(JSON.stringify(o.duz)),
  });
  return { pushId: o.duz.pushId, zaman: o.duz.zaman, govde: b64e(govde), ttlSn: o.ttlSn, aciliyet: o.aciliyet, ertele: o.ertele };
}

export interface PushPlanlayiciSecenekleri {
  kaynaklar: PushKaynaklari;
  anahtarlar: () => Promise<MacAnahtarlari | null>;
  secim: () => PushSecimi;
  gonder: (c: IstemciCercevesi) => boolean;
  saat: () => number;
  log: (satir: string) => void;
  /** Gönderilen planın röle tarafından işlendiği doğrulanır (bariyer); yoksa yerel gönderim yeter. */
  kabul?: () => Promise<boolean>;
}

/** Plan öğesinin kaynağı (kısmi hatada okunamayan kaynağın önceki öğeleri taşınır). */
function kaynakAdi(d: PushDuzMetni): PushKaynakAdi {
  if (d.tur === 'ilac' || d.tur === 'vade') return d.tur;
  return d.etiket.startsWith('yapilacak-') ? 'yapilacak' : 'takvim';
}

/** Planı yalnız içerik değişince, zorlanınca ya da 6 saatte bir yeniden gönderir. */
export class PushPlanlayici {
  readonly #s: PushPlanlayiciSecenekleri;
  #sonIz: string | null = null;
  #sonGonderim = 0;
  #ufukBitis: number | null = null;
  /** Röleye kabul ettirilen son düz plan (uç başına). */
  #sonPlan: { uc: string; ogeler: PlanOgesi[] } | null = null;
  /** Son loglanan hata kümesi: bozuk kaynak her tikte aynı satırı yinelemez. */
  #sonHata: string | null = null;
  #suren: Promise<void> = Promise.resolve();
  /** Sıfırlama nesli: sıfırlamadan önce başlamış yenileme eski cihazın durumunu geri yazamaz. */
  #nesil = 0;

  constructor(s: PushPlanlayiciSecenekleri) {
    this.#s = s;
  }

  /** Telefona son bildirilen plan ufku (Bugün paketi). */
  get ufukBitis(): number | null {
    return this.#ufukBitis;
  }

  /** Cihaz/eşleşme değişince tüm plan durumu başa döner: eski öğeler taşınmaz, ufuk bilinmez. */
  sifirla(): void {
    this.#sonIz = null;
    this.#sonGonderim = 0;
    this.#ufukBitis = null;
    this.#sonPlan = null;
    this.#sonHata = null;
    this.#nesil += 1;
  }

  /** Yenilemeler sıraya girer: süren bir hazırlık yenisini (ör. abonelikten sonra zorlanan) yutmaz. */
  yenile(cihaz: CihazSatiri | null, zorla = false): Promise<void> {
    this.#suren = this.#suren.then(() => this.#yenile(cihaz, zorla))
      .catch(() => this.#s.log('mobil köprü: push planı hazırlanamadı'));
    return this.#suren;
  }

  async #yenile(cihaz: CihazSatiri | null, zorla: boolean): Promise<void> {
    if (cihaz === null || cihaz.durum !== 'etkin' || cihaz.push === null) return;
    if (this.#s.kaynaklar.kasaKilitli()) return;
    const nesil = this.#nesil;
    const anahtar = await this.#s.anahtarlar();
    if (anahtar === null) return;
    const simdi = this.#s.saat();
    const sec = this.#s.secim();
    // Abonelik anahtarları uca ve ize yalnız karma olarak girer (p256dh ya da auth değişince ikisi de ayrışır).
    const abone = await aboneIzi(cihaz);
    const hazir = await duzPlanHazirla(this.#s.kaynaklar, sec, simdi, pushKimlikUreticisi(anahtar, cihaz));
    if (nesil !== this.#nesil) return;
    let duz = hazir.ogeler;
    const { hatalar } = hazir;
    const uc = `${cihaz.id}|${cihaz.push.endpoint}|${abone}`;
    const hataKumesi = hatalar.length > 0 ? hatalar.join(', ') : null;
    if (hataKumesi !== null && hataKumesi !== this.#sonHata) {
      this.#s.log(`mobil köprü: push kaynağı okunamadı (${hataKumesi})`);
    }
    this.#sonHata = hataKumesi;
    if (hatalar.length > 0) {
      // Röle planı tümden değiştirir: okunamayan kaynağın önceki öğeleri taşınır; önceki plan bilinmiyorsa
      // hiç gönderilmez (röledeki plan kalır). Geçerli boş sonuç (hata yok) eskileri temizler.
      if (this.#sonPlan?.uc !== uc) return;
      const tasinan = this.#sonPlan.ogeler.filter((o) => hatalar.includes(kaynakAdi(o.duz)) && o.duz.zaman > simdi);
      duz = [...duz, ...tasinan].sort((a, b) => a.duz.zaman - b.duz.zaman).slice(0, 500);
    }
    // Kısmi plan izde ayrışır: kaynak düzelip aynı öğeleri döndürünce tam plan (ufuk ilerler) hemen gider.
    const iz = kanonik({ cihaz: cihaz.id, uc: cihaz.push.endpoint, abone, kismi: [...hatalar].sort(), ogeler: duz.map((o) => o.duz) });
    if (!zorla && iz === this.#sonIz && simdi - this.#sonGonderim < PUSH_YENILEME_MS) return;
    const ogeler: PushOgesi[] = [];
    for (const o of duz) {
      const oge = await pushOgesiSifrele(cihaz, o);
      if (oge !== null) ogeler.push(oge);
    }
    if (nesil !== this.#nesil) return;
    // Kısmi hatada ufuk ilerlemez: taşınan kaynak yalnız eski ufka kadar planlı.
    const ufukBitis = hatalar.length > 0 && this.#ufukBitis !== null ? this.#ufukBitis : simdi + sec.ufukGun * GUN_MS;
    if (!this.#s.gonder({ t: 'push.plan', cihazId: cihaz.id, ogeler, ufukBitis })) return;
    // Yerel gönderim yetmez: röle planı reddederse (ör. `ic_hata`) ufuk ilerlemez, sonraki tik yeniden dener.
    if (this.#s.kabul !== undefined && !await this.#s.kabul()) { if (nesil === this.#nesil) this.#sonIz = null; return; }
    if (nesil !== this.#nesil) return;
    this.#sonIz = iz;
    this.#sonGonderim = simdi;
    this.#ufukBitis = ufukBitis;
    this.#sonPlan = { uc, ogeler: duz };
  }

  /**
   * Anlık nötr push (iş bitişi); yalnız bağlıyken. `gonderilebilir` anahtar okuma ve şifrelemeden sonra, gönderimden
   * hemen önce denetlenir: bu arada kayıt modu açıldıysa push gitmez.
   */
  async simdi(
    cihaz: CihazSatiri | null, duz: Omit<PushDuzMetni, 'v' | 'pushId' | 'zaman'> & { anahtar: string }, gonderilebilir?: () => boolean,
  ): Promise<boolean> {
    if (cihaz === null || cihaz.durum !== 'etkin' || cihaz.push === null) return false;
    const gizli = await this.#s.anahtarlar();
    if (gizli === null) return false;
    const zaman = this.#s.saat();
    const { anahtar, ...alanlar } = duz;
    const oge = await pushOgesiSifrele(cihaz, {
      duz: { v: 1, pushId: await pushKimlikUreticisi(gizli, cihaz)(anahtar), zaman, ...alanlar }, ttlSn: 3600, aciliyet: 'normal', ertele: null,
    });
    if (oge === null || (gonderilebilir !== undefined && !gonderilebilir())) return false;
    return this.#s.gonder({ t: 'push.simdi', cihazId: cihaz.id, oge });
  }
}
