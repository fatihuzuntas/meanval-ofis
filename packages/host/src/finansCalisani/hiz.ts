// Showcase yazım hızı: tüm finans koşuları tek kuyruktan yazar; iki yazım arası en az 3,5 sn. Hız sınırında
// (`crm_hiz_siniri`, ya da 429 nedenli `crm_erisim_yok`) 60 sn bekleyip yeniden dener, en çok 3 deneme.
// Saat enjekte edilir (test sahte saatle bekler). Koşu bittiyse sıradaki deneme başlamaz.
import { IpcHatasi } from '../ipc/tipler.js';
import { FinansHatasi } from './tipler.js';

export const YAZIM_ARALIGI_MS = 3_500;
export const HIZ_BEKLEME_MS = 60_000;
export const HIZ_DENEME = 3;

export interface HizSaati {
  simdi(): number;
  bekle(ms: number): Promise<void>;
}

export const gercekHizSaati: HizSaati = {
  simdi: () => Date.now(),
  bekle: (ms) => new Promise((coz) => { setTimeout(coz, ms); }),
};

function nedenHttp429(neden: unknown): boolean {
  return typeof neden === 'object' && neden !== null && 'httpDurum' in neden && neden.httpDurum === 429;
}

export function hizSiniriMi(hata: unknown): boolean {
  if (!(hata instanceof IpcHatasi)) return false;
  return hata.kod === 'crm_hiz_siniri' || (hata.kod === 'crm_erisim_yok' && nedenHttp429(hata.cause));
}

export class YazimKuyrugu {
  #son: number | null = null;
  #kuyruk: Promise<void> = Promise.resolve();

  constructor(
    private readonly saat: HizSaati = gercekHizSaati,
    private readonly aralikMs = YAZIM_ARALIGI_MS,
    private readonly beklemeMs = HIZ_BEKLEME_MS,
    private readonly deneme = HIZ_DENEME,
  ) {}

  /** İşi sıraya alır; önceki işin hatası sıradakini durdurmaz. */
  sirala<T>(is: () => Promise<T>, surer: () => boolean = () => true): Promise<T> {
    const sonuc = this.#kuyruk.then(() => this.#calistir(is, surer));
    this.#kuyruk = sonuc.then(() => undefined, () => undefined);
    return sonuc;
  }

  async #calistir<T>(is: () => Promise<T>, surer: () => boolean): Promise<T> {
    for (let n = 1; ; n += 1) {
      if (this.#son !== null) {
        const kalan = this.#son + this.aralikMs - this.saat.simdi();
        if (kalan > 0) await this.saat.bekle(kalan);
      }
      if (!surer()) throw new FinansHatasi('kosu_bitti', 'Koşu bitti; yazım yapılmadı');
      try {
        return await is();
      } catch (hata) {
        if (!hizSiniriMi(hata) || n >= this.deneme) throw hata;
        await this.saat.bekle(this.beklemeMs);
      } finally {
        this.#son = this.saat.simdi();
      }
    }
  }
}
