// Yönetici Unix soketi (`yonetici.sock`, 0600): bir bağlantı = bir istek; NDJSON çerçeve (`ipc/cerceve.ts`),
// opsiyonel kanca token atfı (`ipc/token.ts`), bağlantı açık kalarak sonuç dönüşü, kopmada iptal.
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { AsiriBuyukHatasi, SatirCozucu, satirYap } from '../ipc/cerceve.js';
import { TERMINAL_KANCA_ONEKI } from '../ipc/kancaYetki.js';
import { ozelDizinHazirla, SOKET_YOLU_SINIRI } from '../yollar.js';
import type { YoneticiGunlugu } from './gunluk.js';
import { YoneticiHatasi, type YoneticiIstekleri } from './istekler.js';
import type { KokYardimci } from './yardimci.js';

export const YONETICI_SOKET_ADI = 'yonetici.sock';
const VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS = 5_000;

export const SoketIstekSemasi = z.strictObject({
  komut: z.string(),
  cwd: z.string(),
  sureSn: z.int().min(1).max(900).optional(),
  token: z.string().max(256).optional(),
  termId: z.string().max(128).optional(),
});

export type SoketIstegi = z.infer<typeof SoketIstekSemasi>;

export interface SoketYaniti {
  durum: 'tamam' | 'hata' | 'red' | 'reddedildi' | 'suresi_doldu';
  kod?: string;
  cikisKodu?: number;
  cikti?: string;
}

/** `KancaTokenDeposu.dogrula` uyumlu doğrulama arayüzü. */
export interface TokenDogrulayici {
  dogrula(gelen: unknown): string | null;
}

/** Doğrulanmış terminal kanca kimliğinden (`terminal:<termId>`; termId tokendan türetilir) proje adını çözer. */
export type ProjeAdiCozucu = (bilgi: { runId: string; termId: string }) => string | null | undefined;

export interface YoneticiSoketiSecenekleri {
  soketYolu: string;
  istekler: YoneticiIstekleri;
  yardimci: Pick<KokYardimci, 'calistir'>;
  gunluk?: YoneticiGunlugu;
  tokenDogrulayici?: TokenDogrulayici;
  projeAdiCoz?: ProjeAdiCozucu;
  saat?: () => number;
  istekZamanAsimiMs?: number;
}

/** `yollar.soketDizini`'nden `yonetici.sock` yolunu türetir (macOS 104 bayt sınırını denetler). */
export function yoneticiSoketYolu(soketDizini: string): string {
  const yol = join(soketDizini, YONETICI_SOKET_ADI);
  if (Buffer.byteLength(yol) >= SOKET_YOLU_SINIRI) {
    throw new Error(`Yönetici soket yolu çok uzun: ${yol}`);
  }
  return yol;
}

function projeAdiTemizle(ad: string | null | undefined): string | null {
  if (typeof ad !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const temiz = ad.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80);
  return temiz.length > 0 ? temiz : null;
}

function yanitlaVeKapat(soket: Socket, yanit: SoketYaniti): void {
  if (soket.destroyed || !soket.writable) return;
  soket.end(satirYap(yanit));
  setTimeout(() => soket.destroy(), 1000).unref();
}

export class YoneticiSoketi {
  readonly #sec: YoneticiSoketiSecenekleri;
  readonly #saat: () => number;
  readonly #istekZamanAsimiMs: number;
  readonly #baglantilar = new Set<Socket>();
  #sunucu: Server | null = null;

  constructor(sec: YoneticiSoketiSecenekleri) {
    this.#sec = sec;
    this.#saat = sec.saat ?? Date.now;
    this.#istekZamanAsimiMs = sec.istekZamanAsimiMs ?? VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS;
  }

  get yol(): string {
    return this.#sec.soketYolu;
  }

  get baglantiSayisi(): number {
    return this.#baglantilar.size;
  }

  async dinle(): Promise<void> {
    const yol = this.#sec.soketYolu;
    if (Buffer.byteLength(yol) >= SOKET_YOLU_SINIRI) {
      throw new Error(`Yönetici soket yolu çok uzun: ${yol}`);
    }
    await ozelDizinHazirla(dirname(yol));
    await this.#bayatSoketTemizle(yol);
    const sunucu = createServer((soket) => this.#baglan(soket));
    await new Promise<void>((coz, reddet) => {
      sunucu.once('error', reddet);
      sunucu.listen(yol, () => {
        sunucu.off('error', reddet);
        coz();
      });
    });
    this.#sunucu = sunucu;
    await chmod(yol, 0o600);
    const bilgi = await lstat(yol);
    const uid = process.getuid?.();
    if (!bilgi.isSocket() || (bilgi.mode & 0o777) !== 0o600 || (uid !== undefined && bilgi.uid !== uid)) {
      await this.kapat();
      throw new Error(`Yönetici soketi izinleri doğrulanamadı: ${yol}`);
    }
  }

  async kapat(): Promise<void> {
    const sunucu = this.#sunucu;
    this.#sunucu = null;
    for (const s of [...this.#baglantilar]) s.destroy();
    if (sunucu === null) return;
    await new Promise<void>((coz) => sunucu.close(() => coz()));
  }

  async #bayatSoketTemizle(yol: string): Promise<void> {
    const bilgi = await lstat(yol).catch(() => undefined);
    if (bilgi === undefined) return;
    const uid = process.getuid?.();
    if (bilgi.isSocket() && (uid === undefined || bilgi.uid === uid)) {
      await unlink(yol).catch(() => undefined);
    }
  }

  #baglan(soket: Socket): void {
    this.#baglantilar.add(soket);
    const cozucu = new SatirCozucu();
    let alindi = false;
    let aktifIstekId: string | null = null;
    const zamanlayici = setTimeout(() => soket.destroy(), this.#istekZamanAsimiMs);
    zamanlayici.unref();

    soket.on('data', (parca: Buffer) => {
      if (alindi || soket.destroyed) return;
      let satirlar: string[];
      try {
        satirlar = cozucu.ekle(parca);
      } catch (hata) {
        clearTimeout(zamanlayici);
        alindi = true;
        const kod = hata instanceof AsiriBuyukHatasi ? 'asiri_buyuk' : 'gecersiz_istek';
        yanitlaVeKapat(soket, { durum: 'red', kod });
        return;
      }
      const ilk = satirlar[0];
      if (ilk === undefined) return;
      clearTimeout(zamanlayici);
      alindi = true;
      void this.#istekIsle(soket, ilk, (id) => { aktifIstekId = id; });
    });

    soket.on('error', () => soket.destroy());
    soket.on('close', () => {
      clearTimeout(zamanlayici);
      this.#baglantilar.delete(soket);
      if (aktifIstekId !== null) this.#sec.istekler.iptal(aktifIstekId);
    });
  }

  /**
   * Atıf yalnız `terminal:` önekli kanca tokenından: termId tokendan türetilir, istemcinin gönderdiği termId yalnız
   * tutarlılık denetimidir. Koşu/git/SDK tokenları ve uyuşmazlık ⇒ bağımsız, doğrulanmamış.
   */
  #atifCoz(istek: SoketIstegi): { isteyen: string; dogrulanmis: boolean } {
    const bagimsiz = { isteyen: 'bağımsız oturum', dogrulanmis: false };
    if (istek.token === undefined || this.#sec.tokenDogrulayici === undefined) return bagimsiz;
    const runId = this.#sec.tokenDogrulayici.dogrula(istek.token);
    if (runId === null || !runId.startsWith(TERMINAL_KANCA_ONEKI)) return bagimsiz;
    const termId = runId.slice(TERMINAL_KANCA_ONEKI.length);
    if (termId.length === 0 || (istek.termId !== undefined && istek.termId !== termId)) return bagimsiz;
    const ad = projeAdiTemizle(this.#sec.projeAdiCoz?.({ runId, termId }));
    return {
      isteyen: ad === null ? 'ofis terminali' : `proje ${ad} terminali`,
      dogrulanmis: true,
    };
  }

  async #istekIsle(soket: Socket, satir: string, idKaydet: (id: string) => void): Promise<void> {
    let ham: unknown;
    try {
      ham = JSON.parse(satir);
    } catch {
      yanitlaVeKapat(soket, { durum: 'red', kod: 'gecersiz_istek' });
      return;
    }
    const ayrik = SoketIstekSemasi.safeParse(ham);
    if (!ayrik.success) {
      yanitlaVeKapat(soket, { durum: 'red', kod: 'gecersiz_istek' });
      return;
    }
    const atif = this.#atifCoz(ayrik.data);
    let kayit;
    try {
      kayit = this.#sec.istekler.ekle({
        komut: ayrik.data.komut,
        cwd: ayrik.data.cwd,
        ...(ayrik.data.sureSn === undefined ? {} : { sureSn: ayrik.data.sureSn }),
        isteyen: atif.isteyen,
        dogrulanmis: atif.dogrulanmis,
      });
    } catch (hata) {
      const kod = hata instanceof YoneticiHatasi ? hata.kod : 'gecersiz_istek';
      yanitlaVeKapat(soket, { durum: 'red', kod });
      return;
    }
    idKaydet(kayit.istekId);
    const karar = await this.#sec.istekler.kararBekle(kayit.istekId);
    if (karar.tur === 'iptal') return;
    if (karar.tur === 'reddedildi') {
      yanitlaVeKapat(soket, { durum: 'reddedildi', kod: 'reddedildi' });
      return;
    }
    if (karar.tur === 'suresi_doldu') {
      yanitlaVeKapat(soket, { durum: 'suresi_doldu', kod: 'suresi_doldu' });
      return;
    }
    const baslangic = this.#saat();
    const sonuc = await this.#sec.yardimci.calistir(kayit, karar.imza);
    const sureMs = this.#saat() - baslangic;
    this.#sec.gunluk?.yaz({ istekId: kayit.istekId, komut: kayit.komut, sonuc: sonuc.durum, sureMs });
    if (sonuc.durum === 'red') {
      const depoDurum = sonuc.kod === 'suresi_doldu' ? 'suresi_doldu' : 'reddedildi';
      this.#sec.istekler.sonucYaz(kayit.istekId, { durum: depoDurum });
    } else {
      this.#sec.istekler.sonucYaz(kayit.istekId, {
        durum: sonuc.durum,
        ...(sonuc.cikisKodu === undefined ? {} : { cikisKodu: sonuc.cikisKodu }),
        ...(sonuc.cikti === undefined ? {} : { cikti: sonuc.cikti }),
      });
    }
    yanitlaVeKapat(soket, {
      durum: sonuc.durum,
      ...(sonuc.kod === undefined ? {} : { kod: sonuc.kod }),
      ...(sonuc.cikisKodu === undefined ? {} : { cikisKodu: sonuc.cikisKodu }),
      ...(sonuc.cikti === undefined ? {} : { cikti: sonuc.cikti }),
    });
  }
}
