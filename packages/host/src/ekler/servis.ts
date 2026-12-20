import { lstatSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  EK_ADET_SINIRI, EkKimlikleriSemasi, EkYukleParamsSemasi, type EkYukleSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { gorevEkDizini, ozelDizinHazirla } from '../yollar.js';
import { EkDeposu } from './depo.js';
import {
  ekDosyasiBagla, eskiGorevEkleriniTasi, gorevEkDizininiHazirla, gorevEkleriniSupur, gorevKimligiGecerli,
} from './gorevDizini.js';
import { yuklemeParcasiYaz } from './yukleme.js';

const OMUR_MS = 24 * 60 * 60 * 1000;
const TEMIZLIK_ARASI_MS = 60 * 60 * 1000;
/** Bitmiş/iptal görevin ekleri bu süreden sonra (son etkinlikten) tümüyle silinir; kök ajanlara okunabilir. */
const SAKLAMA_MS = 30 * OMUR_MS;

interface EkBaglama {
  yollar: string[];
  bagla(): void;
}

/**
 * Yüklemeler `<veri>/ekler/gelen` (yalnız host); görev ekleri veri dizini dışında `<veri>-ekler/gorev/<gorevId>`
 * (ajanlar okur, veri dizini açılmaz). Bkz. `gorevDizini.ts`.
 */
export class EkServisi {
  readonly #veri: string;
  readonly #kok: string;
  readonly #gelen: string;
  readonly #depo: EkDeposu;
  #kayitModuAcik = () => false;
  #hazirlik: Promise<void> | undefined;
  #sonTemizlik = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly db: Db, veriDizini: string,
    private readonly saat: () => number = Date.now, private readonly log: (satir: string) => void = () => undefined,
  ) {
    this.#veri = resolve(veriDizini);
    this.#kok = join(this.#veri, 'ekler');
    this.#gelen = join(this.#kok, 'gelen');
    this.#depo = new EkDeposu(db);
  }

  async #hazirla(): Promise<void> {
    await ozelDizinHazirla(this.#kok);
    await ozelDizinHazirla(this.#gelen);
  }

  #dizinler(): Promise<void> {
    this.#hazirlik ??= this.#hazirla().catch(hata => {
      this.#hazirlik = undefined;
      throw hata;
    });
    return this.#hazirlik;
  }

  async baslat(kayitModuAcik: () => boolean): Promise<void> {
    this.#kayitModuAcik = kayitModuAcik;
    await this.#dizinler();
    await eskiGorevEkleriniTasi(this.#veri, this.log);
    this.#eskiEkleriSil();
  }

  get kayitModuAcik(): boolean {
    return this.#kayitModuAcik();
  }

  kayitModunuDogrula(adet: number): void {
    if (adet > 0 && this.#kayitModuAcik()) {
      throw new IpcHatasi('kayit_modu', 'Kayıt modunda görsel ek kullanılamaz');
    }
  }

  async yukle(ham: unknown): Promise<EkYukleSonucu> {
    this.kayitModunuDogrula(1);
    const p = EkYukleParamsSemasi.safeParse(ham);
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Ek yükleme parametreleri geçersiz');
    await this.#dizinler();
    this.kayitModunuDogrula(1);
    // Host haftalarca açık kalabilir: süresi geçen bağsız ekler yükleme sırasında da (en çok saatte bir) silinir.
    if (this.saat() - this.#sonTemizlik >= TEMIZLIK_ARASI_MS) {
      try { this.#eskiEkleriSil(); } catch { this.log('Eski ekler temizlenemedi'); }
    }
    return yuklemeParcasiYaz(this.db, this.#depo, join(this.#gelen, p.data.ekId), p.data, this.saat());
  }

  #dosyaAdi(id: string, sira: number): string {
    const satir = this.#depo.ek(id);
    if (satir?.task_id) throw new IpcHatasi('ek_kullanildi', 'Ek bir göreve bağlanmış');
    if (!satir?.sha256 || !satir.extension) throw new IpcHatasi('ek_hazir_degil', 'Ek yüklemesi tamamlanmamış');
    const bilgi = lstatSync(join(this.#gelen, id), { throwIfNoEntry: false });
    if (!bilgi?.isFile() || bilgi.size !== satir.bytes || (bilgi.mode & 0o777) !== 0o600) {
      throw new IpcHatasi('ek_gecersiz', 'Ek dosyası eksik veya geçersiz');
    }
    return `${sira}-${satir.sha256.slice(0, 8)}.${satir.extension}`;
  }

  #ekleriSec(ids: string[], ilkSira = 1): Array<{ id: string; dosya: string; sira: number }> {
    this.kayitModunuDogrula(ids.length);
    if (!EkKimlikleriSemasi.safeParse(ids).success) throw new IpcHatasi('gecersiz_istek', 'En çok 6 farklı görsel eklenebilir');
    return ids.map((id, i) => ({ id, dosya: this.#dosyaAdi(id, ilkSira + i), sira: ilkSira + i }));
  }

  yuklemeleriDogrula(ids: string[] = []): void {
    this.#ekleriSec(ids);
  }

  gorevYollari(gorevId: string): string[] {
    return this.#depo.dosyalar(gorevId).map(dosya => join(gorevEkDizini(this.#veri, gorevId), dosya))
      .filter(yol => lstatSync(yol, { throwIfNoEntry: false })?.isFile() === true);
  }

  gorevIcinDogrula(gorevId: string): void {
    if (this.#kayitModuAcik()) this.kayitModunuDogrula(this.#depo.dosyalar(gorevId).length);
  }

  /** Bağlar görev satırıyla aynı işlemde yazılır. Kaynak ancak işlem bittikten sonra silinir. */
  async goreveBagla(gorevId: string, ids: string[] | undefined, yaz: (ek?: EkBaglama) => Promise<void> | void): Promise<void> {
    if (!ids?.length) {
      await yaz();
      return;
    }
    const ekler = this.#ekleriSec(ids);
    if (!gorevKimligiGecerli(gorevId)) throw new Error('Ek dizini görev kimliği geçersiz');
    await this.#dizinler();
    const dizin = await gorevEkDizininiHazirla(this.#veri, gorevId);
    const yollar = ekler.map(({ dosya }) => join(dizin, dosya));
    const baglananlar: string[] = [];
    try {
      await yaz({
        yollar,
        bagla: () => {
          const guncel = this.#ekleriSec(ids);
          guncel.forEach(({ id, dosya }, i) => {
            const yol = join(dizin, dosya);
            ekDosyasiBagla(join(this.#gelen, id), yol);
            baglananlar.push(yol);
            this.#depo.bagla(id, gorevId, i + 1, dosya);
          });
        },
      });
    } catch (hata) {
      for (const yol of baglananlar) this.#sil(yol);
      try { rmdirSync(dizin); } catch { /* Dizin doluysa kalan ekleri koru. */ }
      throw hata;
    }
    for (const id of ids) this.#sil(join(this.#gelen, id));
  }

  /**
   * Var olan göreve ek (bitmiş göreve yanıt): sıra mevcut eklerden sürer; bağ ve görevin `ozel` yükselişi tek işlemde.
   * `devam` yeni mutlak yollarla çağrılır; hata atarsa bağ çözülür, yükseliş geri alınır, kaynaklar `gelen`de kalır.
   */
  async goreveEkle<T>(gorevId: string, ids: string[], devam: (yollar: string[]) => Promise<T>): Promise<T> {
    if (!gorevKimligiGecerli(gorevId)) throw new Error('Ek dizini görev kimliği geçersiz');
    const sec = (): Array<{ id: string; dosya: string; sira: number }> => {
      const mevcut = this.#depo.dosyalar(gorevId).length;
      if (mevcut + ids.length > EK_ADET_SINIRI) throw new IpcHatasi('ek_siniri', 'Bir görevde en çok 6 görsel olabilir');
      return this.#ekleriSec(ids, mevcut + 1);
    };
    sec();
    await this.#dizinler();
    const dizin = await gorevEkDizininiHazirla(this.#veri, gorevId);
    const baglananlar: string[] = [];
    let yukseldi = false;
    let sonuc: T;
    try {
      this.db.tx(() => {
        for (const { id, dosya, sira } of sec()) {
          const yol = join(dizin, dosya);
          ekDosyasiBagla(join(this.#gelen, id), yol);
          baglananlar.push(yol);
          this.#depo.bagla(id, gorevId, sira, dosya);
        }
        yukseldi = this.#depo.ozelYap(gorevId);
      });
      sonuc = await devam([...baglananlar]);
    } catch (hata) {
      this.db.tx(() => {
        for (const id of ids) this.#depo.bagiCoz(id, gorevId);
        if (yukseldi) this.#depo.ozeliGeriAl(gorevId);
      });
      for (const yol of baglananlar) this.#sil(yol);
      try { rmdirSync(dizin); } catch { /* Dizin doluysa kalan ekleri koru. */ }
      throw hata;
    }
    for (const id of ids) this.#sil(join(this.#gelen, id));
    return sonuc;
  }

  /**
   * Gömülü terminale görsel: doğrulanmış 0600 yüklemeyi `dizin`e uzantılı adla sabit bağlar, gelen kaydını siler
   * ve yeni mutlak yolu döner. Dosya terminal dizini temizlenince gider.
   */
  async terminaleBagla(id: string, dizin: string): Promise<string> {
    this.#ekleriSec([id]);
    await this.#dizinler();
    let yol: string | undefined;
    try {
      await ozelDizinHazirla(dizin);
      // Sıra en büyük önekten sürer: silinen ekten sonra aynı görsel yeniden yapıştırılınca ad çakışmaz.
      const sira = Math.max(0, ...readdirSync(dizin).map(ad => Number(/^(\d+)-/.exec(ad)?.[1] ?? 0))) + 1;
      const [ek] = this.#ekleriSec([id], sira);
      if (ek !== undefined) {
        yol = join(dizin, ek.dosya);
        ekDosyasiBagla(join(this.#gelen, id), yol);
      }
    } catch (hata) {
      if (hata instanceof IpcHatasi && hata.kod !== 'ek_gecersiz') throw hata;
      yol = undefined;
    }
    // Bağlanamayan yükleme `gelen`de beklemez; kullanıcı yeniden yapıştırır.
    this.birak([id]);
    if (yol === undefined) throw new IpcHatasi('ek_gecersiz', 'Ek terminale bağlanamadı');
    return yol;
  }

  /** Reddedilen işin bağlanmamış ekleri (telefon fotoğrafları) hemen silinir; bağlı olana dokunulmaz. */
  birak(ids: readonly string[]): void {
    for (const id of ids) {
      const satir = this.#depo.ek(id);
      if (satir === undefined || satir.task_id !== null) continue;
      this.#depo.geleniSil(id);
      this.#sil(join(this.#gelen, id));
    }
  }

  #sil(yol: string): void {
    try { rmSync(yol, { force: true }); } catch { this.log('Görev eki temizlenemedi'); }
  }

  #eskiEkleriSil(): void {
    this.#sonTemizlik = this.saat();
    const esik = this.saat() - OMUR_MS;
    const eski = new Set(this.#depo.eskiGelenler(esik));
    for (const id of readdirSync(this.#gelen)) {
      const yol = join(this.#gelen, id);
      const bilgi = lstatSync(yol, { throwIfNoEntry: false });
      const kayit = this.#depo.ek(id);
      if (eski.has(id) || kayit?.task_id || (kayit === undefined && bilgi && bilgi.mtimeMs <= esik)) this.#sil(yol);
    }
    for (const id of eski) this.#depo.geleniSil(id);
    gorevEkleriniSupur(this.#veri, this.#depo, esik, this.saat() - SAKLAMA_MS, this.log);
  }
}
