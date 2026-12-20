// Mac → telefon giden kutusu (mobil-uygulama §4, §11): yük → zarf (sıra kalıcı artar) → mobil_giden
// (yalnız şifreli zarf) → bağlıysa gönder; röle `alindi` deyince silinir; yeniden bağlanınca sırayla
// yeniden gönderilir. `canli` zarf yazılmaz, yalnız bağlıyken gider. Aynı birleşim anahtarlı eski satır düşer.
// Röle kimlikli `hata` ile reddederse: kalıcı hatada satır silinir, geçicide köprü tikinde yeniden denenir;
// süresi geçmiş zarf hiç gönderilmeden düşer.
// Birleşim anahtarı Mac–cihaz ortak sırrıyla türetilir: röle hangi anlık görünüm olduğunu çıkaramaz.
import {
  birlesimAnahtari, birlesimHamAnahtari, CANLI_TURLER, MAC_KIMLIGI, zarfBitisi, zarfOlustur,
  type IstemciCercevesi, type MacYuk, type RoleHataKodu, type Zarf,
} from '@ofis/mobil-protokol';
import type { MacAnahtarlari } from './anahtarlar.js';
import type { CihazSatiri, MobilDepo } from './depo.js';

export interface GidenSecenekleri {
  depo: MobilDepo;
  anahtarlar: () => Promise<MacAnahtarlari | null>;
  /** Etkin cihaz; yoksa yük üretilmez. */
  cihaz: () => CihazSatiri | null;
  gonder: (c: IstemciCercevesi) => boolean;
  /** Röle oturumu açık mı (canlı zarf yalnız o an gider). */
  bagliMi: () => boolean;
  saat: () => number;
  log: (satir: string) => void;
}

function birlesimOku(zarfJson: string): string | null {
  try {
    const b = (JSON.parse(zarfJson) as { birlesim?: unknown }).birlesim;
    return typeof b === 'string' ? b : null;
  } catch {
    return null;
  }
}

/** Yeniden göndermekle düzelmeyen ret kodları. */
const KALICI_RET: ReadonlySet<RoleHataKodu> = new Set([
  'zaman_disi', 'imza_gecersiz', 'gecersiz_istek', 'tekrar', 'cihaz_yok', 'cihaz_iptal', 'yetkisiz', 'cok_buyuk',
]);

export class GidenKutusu {
  readonly #s: GidenSecenekleri;
  /** Şifreleme sırası korunur: sıra numarası ve yazım aynı sırada. */
  #kuyruk: Promise<unknown> = Promise.resolve();

  constructor(s: GidenSecenekleri) {
    this.#s = s;
  }

  /** Yükü etkin cihaza zarflayıp kuyruğa yazar; zarf kimliği ya da (cihaz/anahtar yoksa) null. */
  yukGonder(yuk: MacYuk): Promise<string | null> {
    const is = this.#kuyruk.then(() => this.#yukGonder(yuk));
    this.#kuyruk = is.catch(() => undefined);
    return is;
  }

  /** Bekleyen tüm işlerin bitmesini bekler (test/kapanış). */
  async bosaltBekle(): Promise<void> {
    await this.#kuyruk;
  }

  async #yukGonder(yuk: MacYuk): Promise<string | null> {
    const cihaz = this.#s.cihaz();
    if (cihaz === null || cihaz.durum !== 'etkin') return null;
    const anahtar = await this.#s.anahtarlar();
    if (anahtar === null) return null;
    const canli = CANLI_TURLER.has(yuk.tur);
    // Alıcı yoksa canlı zarf hiç üretilmez (rölede de saklanmaz).
    if (canli && !this.#s.bagliMi()) return null;
    const ham = birlesimHamAnahtari(yuk);
    const birlesim = ham === null ? null : await birlesimAnahtari(anahtar.x.gizli, cihaz.xPub, ham);
    const zaman = this.#s.saat();
    let zarf: Zarf;
    try {
      zarf = await zarfOlustur({
        yon: 'mt', gonderen: MAC_KIMLIGI, alici: cihaz.id, sira: this.#s.depo.siraAl(), zaman,
        bitis: zarfBitisi('mt', zaman), birlesim, canli,
        yuk, gonderenEd: anahtar.ed.gizli, aliciX: cihaz.xPub,
      });
    } catch {
      this.#s.log(`mobil köprü: ${yuk.tur} yükü zarflanamadı`);
      return null;
    }
    if (canli) {
      this.#s.gonder({ t: 'zarf', zarf });
      return zarf.id;
    }
    const eskiler = birlesim === null ? [] : this.#s.depo.gidenListe()
      .filter((s) => birlesimOku(s.zarfJson) === birlesim).map((s) => s.id);
    this.#s.depo.gidenEkle({ id: zarf.id, sira: zarf.sira, zarfJson: JSON.stringify(zarf) }, zaman, eskiler);
    this.#s.gonder({ t: 'zarf', zarf });
    return zarf.id;
  }

  /** Röle kalıcı yazdı. */
  alindi(id: string): void {
    this.#s.depo.gidenSil(id);
  }

  /** Röle süresi dolan teslim edilmemiş zarfları bildirdi. */
  suresiDoldu(idler: readonly string[]): void {
    for (const id of idler) this.#s.depo.gidenSil(id);
  }

  /** Röle bu zarfı reddetti: kalıcıysa silinir; geçiciyse `yeniden` (köprü sonra yeniden gönderir). */
  reddedildi(id: string, kod: RoleHataKodu): 'silindi' | 'yeniden' | 'yok' {
    if (!this.#s.depo.gidenVarMi(id)) return 'yok';
    if (!KALICI_RET.has(kod)) return 'yeniden';
    this.#s.depo.gidenSil(id);
    this.#s.log(`mobil köprü: giden zarf röle tarafından reddedildi (${kod}); düşürüldü`);
    return 'silindi';
  }

  /** Bağlantı açılınca bekleyenleri sırayla yeniden gönderir; gönderilen sayısı. Süresi geçen gönderilmez. */
  bosalt(): number {
    let n = 0;
    const simdi = this.#s.saat();
    for (const s of this.#s.depo.gidenListe()) {
      let zarf: unknown;
      try {
        zarf = JSON.parse(s.zarfJson);
      } catch {
        this.#s.depo.gidenSil(s.id);
        continue;
      }
      const bitis = (zarf as { bitis?: unknown }).bitis;
      if (typeof bitis === 'number' && bitis <= simdi) {
        this.#s.depo.gidenSil(s.id);
        continue;
      }
      if (!this.#s.gonder({ t: 'zarf', zarf: zarf as Zarf })) break;
      n++;
    }
    return n;
  }
}
