// ofis.yaml yükleyici: kalıcı onaylı anlık görüntü, kısmi sıcak yükleme ve onay bandı.
import { lstatSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { stringify } from 'yaml';
import { type OfisYaml } from '@ofis/contracts';
import {
  ofisYamlCozumle,
  type CozumlemeSonucu,
  type DogrulamaHatasi,
  type EslemeOnerisi,
} from './cozumleyici.js';
import { ilkKurulumMaskele, onayliIleMaskele } from './etkinDeger.js';
import { keychainOnayAnahtariAl, type OnayAnahtariAl } from './onayAnahtari.js';
import { farkSiniflandir, ilkKurulumRiskleriniBul, type Degisiklik } from './onayBandi.js';
import { kartFarki } from './kartKapsami.js';
import { DosyaOnayliDepo, ONAYLI_YAPILANDIRMA_DOSYASI, type OnayliDepo } from './onayliDepo.js';
import { icerikOzetiHesapla, type ConfigYazici } from './yazici.js';

/** Kullanıcının host'u gerçekten kullandığını gösteren iş tabloları (migration'ın yarattığı boş tablolar iz değildir). */
const CALISMA_IZI_TABLOLARI = ['task', 'run', 'approval', 'proposal', 'routine_fire'] as const;

export { ofisYamlCozumle, type CozumlemeSonucu, type DogrulamaHatasi, type EslemeOnerisi };

export type BekleyenOnay = {
  yeni: OfisYaml;
  icerik: string;
  ozet: string;
  serbest: Degisiklik[];
  onayGerekli: Degisiklik[];
};

export type BantDurumu =
  | { tur: 'yok' }
  | { tur: 'onay_bekliyor'; bekleyen: BekleyenOnay; mesaj: string }
  | { tur: 'reddedildi'; ozet: string; onayGerekli: Degisiklik[]; mesaj: string };

export type YuklemeSonucu =
  | { durum: 'hazir'; veri: OfisYaml; ozet: string; serbestDegisiklikler?: Degisiklik[] }
  | { durum: 'yok'; sonGecerli: null; hatalar: DogrulamaHatasi[] }
  | { durum: 'gecersiz'; sonGecerli: null; hatalar: DogrulamaHatasi[] }
  | { durum: 'gecersiz_son_korundu'; sonGecerli: OfisYaml; hatalar: DogrulamaHatasi[] }
  | {
      durum: 'esleme_bekliyor';
      surum: 3;
      sonGecerli: OfisYaml | null;
      eslemeOnerileri: EslemeOnerisi[];
      hatalar: DogrulamaHatasi[];
    }
  | {
      durum: 'onay_bekliyor';
      sonGecerli: OfisYaml | null;
      bekleyen: BekleyenOnay;
      hatalar?: DogrulamaHatasi[];
      serbestDegisiklikler?: Degisiklik[];
    }
  | {
      durum: 'reddedildi_diskte_degisiklik';
      sonGecerli: OfisYaml;
      ozet: string;
      onayGerekli: Degisiklik[];
      serbestDegisiklikler?: Degisiklik[];
      mesaj: string;
    };

export type YuklemeKaynagi = 'acilis' | 'izleyici' | 'ic';

type YukleyiciSecenekleri = {
  yazici?: ConfigYazici;
  kullanilanKurumlarAl?: () => ReadonlySet<string>;
} & (
  | { onayliDepo: OnayliDepo }
  | { veriDizini: string; gelistirme?: boolean; onayAnahtariAl?: OnayAnahtariAl }
);

export const REDDEDILMIS_BANT_MESAJI = 'Diskte reddedilmiş değişiklik var';

function dosyaYokHatasiMi(hata: unknown): boolean {
  return typeof hata === 'object' && hata !== null && 'code' in hata && hata.code === 'ENOENT';
}

export class ConfigYukleyici {
  private readonly dosyaYolu: string;
  private readonly yazici: ConfigYazici | undefined;
  private readonly kullanilanKurumlarAl: (() => ReadonlySet<string>) | undefined;
  private readonly onayliDepo: OnayliDepo;
  private readonly calismaIziYolu: string | undefined;
  private onayli: OfisYaml | null = null;
  private onayliIcerik: string | null = null;
  private onayliOzet: string | null = null;
  private reddedilenOzet: string | null = null;
  private reddedilenDegisiklikler: Degisiklik[] = [];
  private sonGecerli: OfisYaml | null = null;
  private sonOzet: string | null = null;
  private bekleyen: BekleyenOnay | null = null;
  private icYazimYakalaniyor = false;

  constructor(dosyaYolu: string, secenekler: YukleyiciSecenekleri) {
    if (!secenekler) throw new Error('Onay deposu veya veri dizini gerekli');
    this.dosyaYolu = resolve(dosyaYolu);
    this.yazici = secenekler.yazici;
    this.kullanilanKurumlarAl = secenekler.kullanilanKurumlarAl;
    if ('onayliDepo' in secenekler) {
      this.onayliDepo = secenekler.onayliDepo;
    } else {
      const veriDizini = resolve(secenekler.veriDizini);
      if (veriDizini === dirname(this.dosyaYolu)) {
        throw new Error('Onay kaydı için YAML dizininden ayrı bir veri dizini gerekli');
      }
      this.onayliDepo = new DosyaOnayliDepo(
        join(veriDizini, ONAYLI_YAPILANDIRMA_DOSYASI),
        secenekler.onayAnahtariAl ?? keychainOnayAnahtariAl(secenekler.gelistirme),
      );
      this.calismaIziYolu = join(veriDizini, 'ofis.db');
    }
    this.yazici?.temelOzetSaglayiciBagla(this.dosyaYolu, () => this.onayliOzet, () => {
      if (this.bekleyen || !this.reddedilenOzet || !this.sonGecerli) return null;
      return { ozet: this.reddedilenOzet, veri: this.sonGecerli };
    });
  }

  etkinYapilandirma(): OfisYaml | null {
    this.icYazimiYakala();
    return this.sonGecerli;
  }

  etkinOzet(): string | null {
    this.icYazimiYakala();
    return this.sonOzet;
  }

  onayliYapilandirma(): OfisYaml | null {
    this.icYazimiYakala();
    return this.onayli;
  }

  onayliOzetDegeri(): string | null {
    this.icYazimiYakala();
    return this.onayliOzet;
  }

  /**
   * Onaylı tabana dayanan kendi iç yazımımız (intake proje kaydı, kurum eşleme) diskteyse izleyicinin
   * 300 ms'lik yeniden yüklemesi beklenmeden uygulanır; aksi hâlde okuyucular bayat görünüm alır
   * (kusur 3: `intake.teslim` düşer; SIR-02: ikinci kart `crm_erisim_yok`). Başka her durum izleyiciye kalır.
   */
  private icYazimiYakala(): void {
    const ozet = this.yazici?.sonYazimOzeti(this.dosyaYolu);
    if (!ozet || ozet === this.sonOzet || this.onayliOzet === null || this.icYazimYakalaniyor) return;
    this.icYazimYakalaniyor = true;
    try {
      const icerik = readFileSync(this.dosyaYolu, 'utf8');
      if (icerikOzetiHesapla(icerik) !== ozet) return;
      const kurumlar = this.kullanilanKurumlarAl?.();
      const cozum = ofisYamlCozumle(icerik, { dosyaYolu: this.dosyaYolu, ...(kurumlar ? { kullanilanKurumlar: kurumlar } : {}) });
      if (cozum.durum !== 'gecerli' || cozum.ozet !== ozet) return;
      if (!this.yazici?.ozetTuket(ozet, this.dosyaYolu, this.onayliOzet)) return;
      this.kabulEdilenYukleme(cozum.veri, icerik, ozet);
    } catch {
      // Okunamayan dosya izleyicinin işidir.
    } finally {
      this.icYazimYakalaniyor = false;
    }
  }

  bekleyenOnay(): BekleyenOnay | null {
    return this.bekleyen;
  }

  bantDurumu(): BantDurumu {
    if (this.bekleyen) {
      return {
        tur: 'onay_bekliyor',
        bekleyen: this.bekleyen,
        mesaj: 'Onay gerektiren dış yapılandırma değişikliği var',
      };
    }
    if (this.reddedilenOzet !== null) {
      return {
        tur: 'reddedildi',
        ozet: this.reddedilenOzet,
        onayGerekli: this.reddedilenDegisiklikler,
        mesaj: REDDEDILMIS_BANT_MESAJI,
      };
    }
    return { tur: 'yok' };
  }

  private onayliDepodanYukle(): DogrulamaHatasi | undefined {
    if (this.onayli) return;
    try {
      const kayit = this.onayliDepo.oku();
      if (!kayit) {
        if (this.oncekiCalismaVarMi()) {
          return { yol: '$', mesaj: 'Önceki çalışma dizininde onay kaydı bulunamadı. Yapılandırmayı yeniden onaylayın.' };
        }
        return;
      }
      const cozum = ofisYamlCozumle(kayit.icerik);
      if (cozum.durum !== 'gecerli' || cozum.ozet !== kayit.ozet) throw new Error();
      this.onayli = cozum.veri;
      this.onayliIcerik = kayit.icerik;
      this.onayliOzet = kayit.ozet;
      this.sonGecerli = cozum.veri;
      this.sonOzet = kayit.ozet;
      this.reddedilenOzet = kayit.reddedilenOzet ?? null;
    } catch {
      return { yol: '$', mesaj: 'Kalıcı onay kaydı doğrulanamadı. Yapılandırmayı yeniden onaylayın.' };
    }
  }

  /**
   * Önceki çalışma izi: `ofis.db` dosyasının varlığı yetmez (host dosyayı config'ten önce yaratır);
   * gerçek bir iş kaydı aranır. SQLite olarak açılamayan/okunamayan dosya iz sayılır (fail-closed).
   */
  private oncekiCalismaVarMi(): boolean {
    if (!this.calismaIziYolu) return false;
    try {
      lstatSync(this.calismaIziYolu);
    } catch (hata) {
      return !dosyaYokHatasiMi(hata);
    }
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(this.calismaIziYolu, { readOnly: true });
      for (const tablo of CALISMA_IZI_TABLOLARI) {
        const var_ = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(tablo);
        if (var_ !== undefined && db.prepare(`SELECT 1 FROM ${tablo} LIMIT 1`).get() !== undefined) return true;
      }
      return false;
    } catch {
      return true;
    } finally {
      try { db?.close(); } catch { /* kapanış hatası kararı değiştirmez */ }
    }
  }

  private onayliKaydet(veri: OfisYaml, icerik: string, ozet: string, reddedilenOzet?: string): boolean {
    try {
      this.onayliDepo.yaz({ ozet, icerik, ...(reddedilenOzet ? { reddedilenOzet } : {}) });
    } catch {
      return false;
    }
    this.onayli = veri;
    this.onayliIcerik = icerik;
    this.onayliOzet = ozet;
    return true;
  }

  private yuklemeHatasi(hatalar: DogrulamaHatasi[]): YuklemeSonucu {
    this.bekleyen = null;
    if (this.sonGecerli) return { durum: 'gecersiz_son_korundu', sonGecerli: this.sonGecerli, hatalar };
    return { durum: 'gecersiz', sonGecerli: null, hatalar };
  }

  private kayitHatasi(): YuklemeSonucu {
    return this.yuklemeHatasi([{ yol: '$', mesaj: 'Kalıcı onay kaydı yazılamadı' }]);
  }

  // Kaynak etiketi çağıranlar için korunur, yalnız yazım kanıtı yetki verir.
  yukle(kaynak?: YuklemeKaynagi): Promise<YuklemeSonucu>;
  async yukle(): Promise<YuklemeSonucu> {
    const oku = async (): Promise<YuklemeSonucu> => {
      let icerik: string;
      try {
        icerik = await readFile(this.dosyaYolu, 'utf8');
      } catch (hata) {
        const depoHatasi = this.onayliDepodanYukle();
        const yok = dosyaYokHatasiMi(hata);
        const hatalar = [{ yol: '$', mesaj: `Yapılandırma dosyası ${yok ? 'bulunamadı' : 'okunamadı'}: ${this.dosyaYolu}` }];
        if (depoHatasi) hatalar.push(depoHatasi);
        const sonuc = this.yuklemeHatasi(hatalar);
        return sonuc.durum === 'gecersiz' && !depoHatasi && yok ? { ...sonuc, durum: 'yok' } : sonuc;
      }
      return this.icerigiUygula(icerik);
    };
    return this.yazici ? this.yazici.dosyadaSirala(this.dosyaYolu, oku) : oku();
  }

  iceriktenYukle(icerik: string, kaynak?: YuklemeKaynagi): YuklemeSonucu;
  iceriktenYukle(icerik: string): YuklemeSonucu {
    // Gecikmiş izleyici görüntüsü son iç yazımın tabanını değiştirmesin.
    if (this.yazici?.sonYazimOzeti(this.dosyaYolu)) {
      try {
        icerik = readFileSync(this.dosyaYolu, 'utf8');
      } catch {
        return this.yuklemeHatasi([{ yol: '$', mesaj: `Yapılandırma dosyası okunamadı: ${this.dosyaYolu}` }]);
      }
    }
    return this.icerigiUygula(icerik);
  }

  private icerigiUygula(icerik: string): YuklemeSonucu {
    const depoHatasi = this.onayliDepodanYukle();
    const kullanilanKurumlar = this.kullanilanKurumlarAl?.();
    const cozum = ofisYamlCozumle(icerik, {
      dosyaYolu: this.dosyaYolu,
      ...(kullanilanKurumlar ? { kullanilanKurumlar } : {}),
    });
    if (cozum.durum === 'gecersiz') {
      return this.yuklemeHatasi(depoHatasi ? [depoHatasi, ...cozum.hatalar] : cozum.hatalar);
    }
    if (cozum.durum === 'esleme_bekliyor') {
      this.bekleyen = null;
      return { ...cozum, sonGecerli: this.sonGecerli };
    }

    const { veri, ozet } = cozum;
    if (this.onayliOzet && this.yazici?.ozetTuket(ozet, this.dosyaYolu, this.onayliOzet)) {
      return this.kabulEdilenYukleme(veri, icerik, ozet);
    }
    const fark = this.onayli
      ? farkSiniflandir(this.onayli, veri)
      : { serbest: [], onayGerekli: ilkKurulumRiskleriniBul(veri) };
    if (fark.onayGerekli.length === 0 && !depoHatasi) {
      return this.kabulEdilenYukleme(veri, icerik, ozet, fark.serbest);
    }

    if (this.onayli) {
      this.sonGecerli = onayliIleMaskele(this.onayli, veri, fark.onayGerekli);
      this.sonOzet = this.onayliOzet;
    } else if (!depoHatasi) {
      const guvenli = ilkKurulumMaskele(veri, fark.onayGerekli);
      if (guvenli) {
        const guvenliIcerik = stringify(guvenli);
        const guvenliOzet = icerikOzetiHesapla(guvenliIcerik);
        if (!this.onayliKaydet(guvenli, guvenliIcerik, guvenliOzet)) return this.kayitHatasi();
        this.sonGecerli = guvenli;
        this.sonOzet = guvenliOzet;
      }
    }

    if (this.sonGecerli && this.reddedilenOzet === ozet) {
      this.bekleyen = null;
      this.reddedilenDegisiklikler = fark.onayGerekli;
      return {
        durum: 'reddedildi_diskte_degisiklik', sonGecerli: this.sonGecerli, ozet,
        onayGerekli: fark.onayGerekli, serbestDegisiklikler: fark.serbest, mesaj: REDDEDILMIS_BANT_MESAJI,
      };
    }

    this.reddiTemizle();
    // Kart, onayın uygulayacağı her geçişi listeler (görülmeyen onaylanmaz).
    this.bekleyen = { yeni: veri, icerik, ozet, ...kartFarki(this.sonGecerli, veri, fark) };
    return {
      durum: 'onay_bekliyor', sonGecerli: this.sonGecerli, bekleyen: this.bekleyen,
      serbestDegisiklikler: fark.serbest, ...(depoHatasi ? { hatalar: [depoHatasi] } : {}),
    };
  }

  private reddiTemizle(): void {
    this.reddedilenOzet = null;
    this.reddedilenDegisiklikler = [];
  }

  private kabulEdilenYukleme(
    veri: OfisYaml, icerik: string, ozet: string, serbestDegisiklikler?: Degisiklik[],
  ): YuklemeSonucu {
    if (!this.onayliKaydet(veri, icerik, ozet)) return this.kayitHatasi();
    this.sonGecerli = veri;
    this.sonOzet = ozet;
    this.bekleyen = null;
    this.reddiTemizle();
    return { durum: 'hazir', veri, ozet, ...(serbestDegisiklikler ? { serbestDegisiklikler } : {}) };
  }

  bekleyenOnayiKabulEt(beklenenOzet: string): boolean {
    const bekleyen = this.bekleyen;
    if (!bekleyen || bekleyen.ozet !== beklenenOzet) return false;
    try {
      if (icerikOzetiHesapla(readFileSync(this.dosyaYolu, 'utf8')) !== beklenenOzet) return false;
    } catch {
      return false;
    }
    return this.kabulEdilenYukleme(bekleyen.yeni, bekleyen.icerik, bekleyen.ozet).durum === 'hazir';
  }

  /** Ret geri alınır (onaylı kayıt retsiz yazılır); diskteki değişiklik sonraki yüklemede yeniden karta gelir. */
  reddiGeriAl(ozet: string): boolean {
    if (this.bekleyen || this.reddedilenOzet !== ozet || !this.onayli || this.onayliIcerik === null || this.onayliOzet === null) return false;
    if (!this.onayliKaydet(this.onayli, this.onayliIcerik, this.onayliOzet)) return false;
    this.reddiTemizle();
    return true;
  }

  bekleyenOnayiReddet(): boolean {
    if (!this.bekleyen) return false;
    const reddedilen = this.bekleyen;
    if (this.onayli && this.onayliIcerik !== null && this.onayliOzet !== null &&
        !this.onayliKaydet(this.onayli, this.onayliIcerik, this.onayliOzet, reddedilen.ozet)) return false;
    this.bekleyen = null;
    this.reddedilenOzet = reddedilen.ozet;
    this.reddedilenDegisiklikler = reddedilen.onayGerekli;
    return true;
  }
}
