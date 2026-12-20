// QR + SAS eşlemesinin Mac tarafı (mobil-uygulama §6): tek kullanımlık kod yalnız bellekte, 5 dk;
// katılım mührü açılır, kanıt sabit zamanlı karşılaştırılır, SAS iki ekranda aynı görünür; kullanıcı masaüstünde
// onaylayınca röleye `esleme.onayla` gider ve röle bariyerle kabul ettikten SONRA cihaz DB'de `etkin` (eski
// cihaz `iptal`) olur. Röle reddederse ya da sonuç bilinmiyorsa yerelde hiçbir şey değişmez.
import { roleKoku, type MobilHataKodu } from '@ofis/contracts';
import {
  b64e, ESLEME_SURESI_MS, katilimAc, kimlikUret, protokolHatasiMi, qrMetniUret, rastgeleBaytlar, sasHesapla,
  type EslemeKatilim, type IstemciCercevesi, type RoleHataKodu,
} from '@ofis/mobil-protokol';
import type { MacAnahtarlari } from './anahtarlar.js';
import type { BariyerSonucu } from './baglanti.js';
import type { MobilDepo } from './depo.js';

export class MobilHatasi extends Error {
  constructor(readonly kod: MobilHataKodu, mesaj?: string) {
    super(mesaj ?? kod);
    this.name = 'MobilHatasi';
  }
}

export type EslemeDurumu = 'bekliyor' | 'sas' | 'tamam' | 'reddedildi' | 'suresi_doldu' | 'iptal';

interface AktifEsleme {
  eslemeId: string;
  /** Tek kullanımlık kod; sonuçlanınca silinir. */
  kod: string | null;
  bitis: number;
  durum: EslemeDurumu;
  sas: string | null;
  tel: { cihazId: string; telX: string; telE: string } | null;
  /** Röle onayı bekleniyor (çift tıklama tek onay). */
  onaylaniyor: boolean;
}

/** `esleme.onayla` reddi: röle cihazı etkinleştirmedi. */
const ONAY_RED: ReadonlySet<RoleHataKodu> = new Set(['esleme_yok', 'esleme_suresi_doldu', 'esleme_kullanildi', 'cihaz_yok', 'cihaz_iptal']);

export interface EslemeKurulumu {
  depo: MobilDepo;
  anahtarlar: () => Promise<MacAnahtarlari | null>;
  roleUrl: () => string | null;
  gonder: (c: IstemciCercevesi) => boolean;
  bagliMi: () => boolean;
  /** Gönderilen denetim çerçevelerinin rölede işlendiği kanıtı. */
  bariyer: () => Promise<BariyerSonucu>;
  saat: () => number;
  log: (satir: string) => void;
  /** Yeni cihaz etkinleşti. */
  eslendi?: (cihazId: string) => void;
}

export class EslemeYoneticisi {
  readonly #k: EslemeKurulumu;
  #aktif: AktifEsleme | null = null;

  constructor(k: EslemeKurulumu) {
    this.#k = k;
  }

  #sonlandir(a: AktifEsleme, durum: EslemeDurumu): void {
    a.durum = durum;
    a.kod = null;
  }

  #guncel(eslemeId: string): AktifEsleme {
    const a = this.#aktif;
    if (a === null || a.eslemeId !== eslemeId) throw new MobilHatasi('esleme_yok');
    if ((a.durum === 'bekliyor' || a.durum === 'sas') && this.#k.saat() >= a.bitis) this.#sonlandir(a, 'suresi_doldu');
    return a;
  }

  async baslat(): Promise<{ eslemeId: string; qrMetni: string; bitis: number }> {
    const url = this.#k.roleUrl();
    if (url === null) throw new MobilHatasi('mobil_kapali');
    const anahtar = await this.#k.anahtarlar();
    if (anahtar === null) throw new MobilHatasi('anahtar_yok');
    if (!this.#k.bagliMi()) throw new MobilHatasi('role_bagli_degil');
    const simdi = this.#k.saat();
    const once = this.#aktif;
    if (once !== null && once.durum === 'sas' && simdi < once.bitis) throw new MobilHatasi('esleme_suruyor');
    if (once !== null && (once.durum === 'bekliyor' || once.durum === 'sas')) {
      this.#k.gonder({ t: 'esleme.reddet', eslemeId: once.eslemeId });
      this.#sonlandir(once, 'iptal');
    }
    const eslemeId = kimlikUret();
    const kod = b64e(rastgeleBaytlar(16));
    const bitis = simdi + ESLEME_SURESI_MS;
    if (!this.#k.gonder({ t: 'esleme.ac', eslemeId, bitis })) throw new MobilHatasi('role_bagli_degil');
    this.#aktif = { eslemeId, kod, bitis, durum: 'bekliyor', sas: null, tel: null, onaylaniyor: false };
    const qrMetni = qrMetniUret({ v: 1, r: roleKoku(url), e: eslemeId, k: kod, x: anahtar.x.acik, s: anahtar.ed.acik });
    return { eslemeId, qrMetni, bitis };
  }

  durum(eslemeId: string): { durum: EslemeDurumu; sas?: string; bitis: number } {
    const a = this.#guncel(eslemeId);
    return { durum: a.durum, ...(a.durum === 'sas' && a.sas !== null ? { sas: a.sas } : {}), bitis: a.bitis };
  }

  /** Röleden gelen katılım: mühür → kanıt (sabit zamanlı) → SAS. */
  async katilim(k: EslemeKatilim): Promise<void> {
    const a = this.#aktif;
    if (a === null || a.eslemeId !== k.eslemeId || a.durum !== 'bekliyor' || a.kod === null) {
      this.#k.log('mobil eşleme: beklenmeyen katılım yok sayıldı');
      return;
    }
    const simdi = this.#k.saat();
    if (simdi >= a.bitis) {
      this.#sonlandir(a, 'suresi_doldu');
      return;
    }
    const anahtar = await this.#k.anahtarlar();
    if (anahtar === null) return;
    try {
      const t = await katilimAc(k, { macXGizli: anahtar.x.gizli, macXAcik: anahtar.x.acik, kod: a.kod, eslemeId: a.eslemeId, simdi });
      if (this.#aktif !== a || a.durum !== 'bekliyor') return;
      a.tel = { cihazId: t.cihazId, telX: t.telX, telE: t.telE };
      a.sas = await sasHesapla({ macX: anahtar.x.acik, macE: anahtar.ed.acik, telX: t.telX, telE: t.telE, eslemeId: a.eslemeId });
      a.durum = 'sas';
    } catch (hata) {
      this.#k.log(`mobil eşleme: katılım reddedildi (${protokolHatasiMi(hata) ? hata.kod : 'bilinmiyor'})`);
      this.#k.gonder({ t: 'esleme.reddet', eslemeId: a.eslemeId });
      this.#sonlandir(a, 'reddedildi');
    }
  }

  /**
   * Kullanıcı iki ekranda aynı SAS'ı gördü: röleye `esleme.onayla`, bariyerle sonucu beklenir; yalnız röle kabul
   * ettiyse cihaz etkin, eski cihaz iptal. Kopma/zaman aşımında durum `sas` kalır (yeniden denenebilir).
   */
  async onayla(eslemeId: string, sas: string): Promise<void> {
    const a = this.#guncel(eslemeId);
    if (a.durum !== 'sas' || a.tel === null || a.sas === null) throw new MobilHatasi('esleme_yok');
    if (a.sas !== sas) throw new MobilHatasi('sas_uyusmuyor');
    if (a.onaylaniyor) throw new MobilHatasi('esleme_suruyor');
    const tel = a.tel;
    if (!this.#k.bagliMi() || !this.#k.gonder({ t: 'esleme.onayla', eslemeId, cihazId: tel.cihazId })) {
      throw new MobilHatasi('role_bagli_degil');
    }
    a.onaylaniyor = true;
    let s: BariyerSonucu;
    try {
      s = await this.#k.bariyer();
    } finally {
      a.onaylaniyor = false;
    }
    if (!s.tamam) throw new MobilHatasi('role_bagli_degil', 'Röle onayı doğrulanamadı; yeniden deneyin');
    const red = s.hatalar.find((k) => ONAY_RED.has(k));
    if (red !== undefined) {
      this.#k.log(`mobil eşleme: röle onayı reddetti (${red})`);
      this.#sonlandir(a, red === 'esleme_suresi_doldu' ? 'suresi_doldu' : 'reddedildi');
      throw new MobilHatasi('esleme_yok', 'Röle eşlemeyi kabul etmedi; yeniden başlatın');
    }
    // Röle kabul etti: beklerken yerelde iptal/sıfırlama olmuş olsa da gerçek durum budur.
    this.#k.depo.cihazEtkinlestir({ id: tel.cihazId, edPub: tel.telE, xPub: tel.telX }, this.#k.saat());
    this.#sonlandir(a, 'tamam');
    this.#k.eslendi?.(tel.cihazId);
  }

  iptal(eslemeId: string): void {
    const a = this.#guncel(eslemeId);
    if (a.durum !== 'bekliyor' && a.durum !== 'sas') return;
    this.#k.gonder({ t: 'esleme.reddet', eslemeId });
    this.#sonlandir(a, 'iptal');
  }

  /** Kayıt modu açıldı ya da köprü kapandı: süren eşleme düşer. */
  sifirla(): void {
    const a = this.#aktif;
    if (a !== null && (a.durum === 'bekliyor' || a.durum === 'sas')) {
      this.#k.gonder({ t: 'esleme.reddet', eslemeId: a.eslemeId });
      this.#sonlandir(a, 'iptal');
    }
  }
}
