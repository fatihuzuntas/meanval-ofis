// Yönetici (root) komutlarının Cep köprüsü (yonetici-komutlari-plani.md iş 5):
// `yonetici.liste` anlık görünümü, yeni bekleyen istekte içeriksiz push, `yonetici.karar` ve `yonetici.anahtar`.
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  ACIK_ANAHTAR_BAYT, B64URL_DESENI, b64dUzunluk, b64e, kanonik,
  type MacYuk, type SonucKodu, type YoneticiAnahtarYuku, type YoneticiIstegi, type YoneticiKararYuku, type YoneticiListeYuku,
} from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import { ozelDizinHazirla } from '../yollar.js';
import type { YoneticiIstekKaydi, YoneticiIstekleri } from '../yonetici/istekler.js';
import type { KokYardimci, YardimciDurumu } from '../yonetici/yardimci.js';
import type { CihazSatiri } from './depo.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';
import type { AnlikPushTuru } from './pushKur.js';

/**
 * Cep'e yönetici komutları gönderilsin ve işlensin mi: eski Cep katı şeması `yonetici.liste`'yi reddeder.
 * Cep (1 + 6) yayınlandı ve telefonda yenilendi (13 Ara 2026): açık.
 */
export const YONETICI_CEP_GONDER = { acik: true };
/** Sonuçlanmış isteklerin `yonetici.liste`'de tutulma süresi (10 dk). */
export const YONETICI_SONUC_PENCERE_MS = 10 * 60_000;
export const YONETICI_LISTE_SINIRI = 10;
export const YONETICI_ANAHTAR_DIZINI = 'yonetici';
export const YONETICI_ANAHTAR_DOSYASI = 'bekleyen.pub';

const PARMAK_IZI_DESENI = /^[0-9a-f]{4}( [0-9a-f]{4}){7}$/;
const UC_KIMLIK_DESENI = /^[A-Za-z0-9_-]{16,64}$/;
const ACIK_B64_UZUNLUK = 43;

/** Host veri dizini altında bekleyen telefon açık anahtarı yolu (`<veri>/yonetici/bekleyen.pub`). */
export function bekleyenAnahtarYolu(veriDizini: string): string {
  return join(veriDizini, YONETICI_ANAHTAR_DIZINI, YONETICI_ANAHTAR_DOSYASI);
}

export interface MobilYoneticiKaynagi {
  istekler: Pick<YoneticiIstekleri, 'bekleyenler' | 'liste' | 'karar' | 'degisince'>;
  yardimci: Pick<KokYardimci, 'durum' | 'acikAnahtarAyarla'> & { readonly onbellekMakineId?: string | undefined };
  /** İsteğe bağlı Mac bildirimi kancası; mesaj ayrıca her zaman host günlüğüne yazılır. */
  anahtarBildir?: (mesaj: string, yol: string) => void;
}

export interface MobilYoneticiSecenekleri extends MobilYoneticiKaynagi {
  kayitModu: Pick<KayitModu, 'acik' | 'rev'>;
  rev: () => number;
  saat: () => number;
  yuk: (y: MacYuk) => Promise<string | null>;
  cihaz: () => CihazSatiri | null;
  bagli: () => boolean;
  pushIzni: (tur: AnlikPushTuru) => boolean;
  /** `gonderilebilir` şifrelemeden sonra, gönderimden hemen önce yeniden denetlenir. */
  push: (
    duz: { anahtar: string; tur: 'onay'; baslik: string; govde: string; etiket: string },
    gonderilebilir: () => boolean,
  ) => Promise<unknown>;
  veriDizini?: string;
  log: (satir: string) => void;
}

/** 0700 dizin içinde atomik ve bağ izlemeyen 0600 dosya yazımı. */
async function bekleyenAnahtarYaz(hedef: string, icerik: string): Promise<void> {
  const dizin = dirname(hedef);
  await ozelDizinHazirla(dizin);
  const gecici = join(dizin, `bekleyen.${randomBytes(6).toString('hex')}.tmp`);
  const dosya = await open(gecici, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    await dosya.chmod(0o600);
    await dosya.writeFile(icerik, 'utf8');
    await dosya.sync();
  } catch (hata) {
    await dosya.close().catch(() => undefined);
    await unlink(gecici).catch(() => undefined);
    throw hata;
  }
  await dosya.close();
  try {
    await rename(gecici, hedef);
  } catch (hata) {
    await unlink(gecici).catch(() => undefined);
    throw hata;
  }
}

export class MobilYonetici {
  readonly #s: MobilYoneticiSecenekleri;
  readonly #birak: () => void;
  /** Son 10 dk'da sonuçlanan istekler (istek deposu daha kısa tutsa da listede görünür). */
  readonly #sonuclanan = new Map<string, YoneticiIstekKaydi>();
  /** Anlık push gönderilmiş bekleyen istek kimlikleri. */
  readonly #bildirilen = new Set<string>();
  #sonIz: string | null = null;
  #kuyruk: Promise<unknown> = Promise.resolve();
  #kapatildi = false;

  constructor(s: MobilYoneticiSecenekleri) {
    this.#s = s;
    this.#birak = s.istekler.degisince(() => { this.#degisti(); });
  }

  /** Güncel `yonetici.liste` yükünü üretir (bayraktan bağımsız; gönderim denetimi `gonder` içindedir). */
  async liste(): Promise<YoneticiListeYuku> {
    let durum: YardimciDurumu;
    try {
      durum = await this.#s.yardimci.durum();
    } catch {
      durum = { kurulu: false, iptal: false };
    }
    const kurulumDurum = durum.iptal ? 'iptal' : durum.kurulu ? 'kurulu' : 'kurulu_degil';
    const parmakIzi = durum.parmakIzi !== undefined && PARMAK_IZI_DESENI.test(durum.parmakIzi)
      ? durum.parmakIzi : undefined;
    const kurulum: YoneticiListeYuku['kurulum'] = {
      durum: kurulumDurum,
      ...(parmakIzi === undefined ? {} : { parmakIzi }),
    };
    const makineId = durum.makineId ?? (durum.kurulu ? this.#s.yardimci.onbellekMakineId : undefined);
    const istekler = this.#s.kayitModu.acik || makineId === undefined || !UC_KIMLIK_DESENI.test(makineId)
      ? []
      : this.#istekleriDerle(makineId);
    return {
      tur: 'yonetici.liste',
      modRev: this.#s.kayitModu.rev,
      rev: this.#s.rev(),
      kurulum,
      istekler,
    };
  }

  /** Bayrak kapalıyken göndermez. Sıralıdır: eski `rev` yenisini ezmez. */
  gonder(zorla: boolean): Promise<string | null> {
    if (this.#kapatildi || !YONETICI_CEP_GONDER.acik) return Promise.resolve(null);
    const is = this.#kuyruk.then(() => this.#gonder(zorla));
    this.#kuyruk = is.catch(() => null);
    return is;
  }

  /** Telefondan gelen onay/ret kararı. Mac PIN oturumu gerekmez; eşli/etkin cihaz şarttır. */
  karar(yuk: YoneticiKararYuku, b: IslemBaglami): IslemSonucu {
    if (!YONETICI_CEP_GONDER.acik) return { durum: 'ret', kod: 'desteklenmiyor' };
    if (!this.#cihazYetkili(b.cihazId)) return { durum: 'ret', kod: 'cihaz_iptal' };
    if (this.#s.kayitModu.acik) return { durum: 'ret', kod: 'kayit_modu' };
    if (b.cevrimdisi) return { durum: 'ret', kod: 'cevrimdisi_onay_yok' };
    const s = this.#s.istekler.karar(yuk.istekId, yuk.karar, yuk.imza);
    if (s.durum === 'ret') {
      const kod: SonucKodu = s.kod === 'imza_gecersiz' ? 'gecersiz_yuk' : s.kod;
      return { durum: 'ret', kod };
    }
    return { durum: 'tamam' };
  }

  /** Telefondan gelen yönetici Ed25519 açık anahtarını `yonetici/bekleyen.pub` (0600) olarak saklar. */
  async anahtar(yuk: YoneticiAnahtarYuku, b: IslemBaglami): Promise<IslemSonucu> {
    if (!YONETICI_CEP_GONDER.acik) return { durum: 'ret', kod: 'desteklenmiyor' };
    if (!this.#cihazYetkili(b.cihazId)) return { durum: 'ret', kod: 'cihaz_iptal' };
    if (this.#s.kayitModu.acik) return { durum: 'ret', kod: 'kayit_modu' };
    if (this.#s.veriDizini === undefined || this.#s.veriDizini.length === 0) {
      return { durum: 'ret', kod: 'desteklenmiyor' };
    }
    let acik: Uint8Array;
    try {
      acik = b64dUzunluk(yuk.acik, ACIK_ANAHTAR_BAYT);
    } catch {
      return { durum: 'ret', kod: 'gecersiz_yuk' };
    }
    const b64 = b64e(acik);
    if (b64.length !== ACIK_B64_UZUNLUK || !B64URL_DESENI.test(b64) || b64 !== yuk.acik) {
      return { durum: 'ret', kod: 'gecersiz_yuk' };
    }
    const yol = bekleyenAnahtarYolu(this.#s.veriDizini);
    try {
      await bekleyenAnahtarYaz(yol, `${b64}\n`);
    } catch {
      this.#s.log('mobil köprü: yönetici açık anahtarı yazılamadı');
      return { durum: 'ret', kod: 'ic_hata' };
    }
    this.#s.yardimci.acikAnahtarAyarla(acik);
    const mesaj = `Telefondan yönetici anahtarı geldi; kurulum için: sudo …/meanval-kok kur ${yol}`;
    this.#s.log(mesaj);
    this.#s.anahtarBildir?.(mesaj, yol);
    return { durum: 'tamam' };
  }

  /** Süren `yonetici.liste` gönderimlerinin bitmesini bekler. */
  async bekle(): Promise<void> {
    await this.#kuyruk;
  }

  kapat(): void {
    this.#kapatildi = true;
    this.#birak();
    this.#bildirilen.clear();
    this.#sonuclanan.clear();
  }

  #cihazYetkili(cihazId: string): boolean {
    const c = this.#s.cihaz();
    return c !== null && c.durum === 'etkin' && c.id === cihazId;
  }

  #degisti(): void {
    if (this.#kapatildi || !YONETICI_CEP_GONDER.acik) return;
    this.#sonuclariKaydet();
    this.#yeniBekleyenleriBildir();
    if (this.#s.bagli()) void this.gonder(false);
  }

  async #gonder(zorla: boolean): Promise<string | null> {
    if (this.#kapatildi || !YONETICI_CEP_GONDER.acik) return null;
    const c = this.#s.cihaz();
    if (c === null || c.durum !== 'etkin') return null;
    this.#sonuclariKaydet();
    this.#yeniBekleyenleriBildir();
    const yuk = await this.liste();
    // Gönderim anında bayrak ve etkin cihaz yeniden okunur.
    if (this.#kapatildi || !YONETICI_CEP_GONDER.acik || !this.#cihazYetkili(c.id)) return null;
    const iz = kanonik({ ...yuk, rev: 0, c: c.id });
    if (!zorla && iz === this.#sonIz) return null;
    try {
      const r = await this.#s.yuk(yuk);
      if (r !== null) this.#sonIz = iz;
      return r;
    } catch {
      this.#s.log('mobil köprü: yönetici listesi gönderilemedi');
      return null;
    }
  }

  #sonuclariKaydet(): void {
    const simdi = this.#s.saat();
    for (const k of this.#s.istekler.liste()) {
      if (k.sonuc !== undefined) {
        this.#sonuclanan.set(k.istekId, { ...k, tamamlandiMs: k.tamamlandiMs ?? simdi });
      }
    }
    for (const [id, k] of this.#sonuclanan) {
      if (k.tamamlandiMs !== undefined && simdi - k.tamamlandiMs > YONETICI_SONUC_PENCERE_MS) {
        this.#sonuclanan.delete(id);
      }
    }
  }

  #istekleriDerle(makineId: string): YoneticiIstegi[] {
    this.#sonuclariKaydet();
    const simdi = this.#s.saat();
    const hepsi = new Map<string, YoneticiIstekKaydi>();
    for (const [id, k] of this.#sonuclanan) hepsi.set(id, k);
    for (const k of this.#s.istekler.liste()) hepsi.set(k.istekId, k);

    const aktif: YoneticiIstekKaydi[] = [];
    const biten: YoneticiIstekKaydi[] = [];
    for (const k of hepsi.values()) {
      if (k.durum === 'bekliyor' || k.durum === 'calisiyor') {
        aktif.push(k);
      } else if (k.sonuc !== undefined && (k.tamamlandiMs === undefined || simdi - k.tamamlandiMs <= YONETICI_SONUC_PENCERE_MS)) {
        biten.push(k);
      }
    }
    aktif.sort((a, b) => a.olusturulduMs - b.olusturulduMs);
    const kalanYer = Math.max(0, YONETICI_LISTE_SINIRI - aktif.length);
    biten.sort((a, b) => (b.tamamlandiMs ?? b.olusturulduMs) - (a.tamamlandiMs ?? a.olusturulduMs));
    const secilen = [...aktif, ...biten.slice(0, kalanYer)]
      .slice(0, YONETICI_LISTE_SINIRI)
      .sort((a, b) => a.olusturulduMs - b.olusturulduMs);

    return secilen.map((k): YoneticiIstegi => ({
      istekId: k.istekId,
      komut: k.komut,
      cwd: k.cwd,
      isteyen: k.isteyen,
      dogrulanmis: k.dogrulanmis,
      sureSn: k.sureSn,
      bitis: Math.max(0, Math.trunc(k.bitisMs)),
      nonce: k.nonce,
      makineId,
      rozetler: [...k.rozetler],
      ...(k.sonuc === undefined ? {} : { sonuc: k.sonuc }),
    }));
  }

  #yeniBekleyenleriBildir(): void {
    if (!YONETICI_CEP_GONDER.acik || this.#s.kayitModu.acik) return;
    const bekleyen = this.#s.istekler.bekleyenler();
    const aktifIdler = new Set(bekleyen.map((k) => k.istekId));
    for (const id of this.#bildirilen) {
      if (!aktifIdler.has(id)) this.#bildirilen.delete(id);
    }
    if (!this.#s.pushIzni('onay') || !this.#s.bagli()) return;
    const c = this.#s.cihaz();
    if (c === null || c.durum !== 'etkin') return;
    for (const k of bekleyen) {
      if (this.#bildirilen.has(k.istekId)) continue;
      this.#bildirilen.add(k.istekId);
      const gonderilebilir = (): boolean =>
        !this.#kapatildi && YONETICI_CEP_GONDER.acik && !this.#s.kayitModu.acik && this.#s.pushIzni('onay');
      void this.#s.push(
        {
          anahtar: `yonetici|${k.istekId}`,
          tur: 'onay',
          baslik: 'Yönetici komutu onay bekliyor',
          govde: '',
          etiket: `yonetici-${k.istekId}`,
        },
        gonderilebilir,
      ).then((gitti) => {
        if (gitti === false) this.#bildirilen.delete(k.istekId);
      }).catch(() => {
        this.#bildirilen.delete(k.istekId);
        this.#s.log('mobil köprü: yönetici onay bildirimi gönderilemedi');
      });
    }
  }
}

export function yoneticiKopruKur(s: MobilYoneticiSecenekleri): MobilYonetici {
  return new MobilYonetici(s);
}
