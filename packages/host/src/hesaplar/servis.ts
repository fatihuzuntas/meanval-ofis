// Ek hesap servisi (plan §9.1-§9.2, M10). Boş ofis sıfır iş: yoklama yalnız `ekle` sonrası başlar.
// Limitte otomatik hesap değişimi YOK; hesap ataması yalnız `calisan.hesapAta` ile elle yapılır.
// Uygulama OAuth token'ını okumaz; ~/.claude ve ~/.codex'e yazmaz (testle kanıtlı).
// Hesaplar ekranı: `liste` süreç başlatmaz; bağlantı testi yalnız CLI durum komutu/`agy models`, sonucu bellekte.
import { lstat, rm, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { GOREV_HATA_KODLARI as K, HESAP_HATA_KODLARI as H, redact } from '@ofis/contracts';
import type {
  EkHesapSaglayicisi, HesapBaglantiSonucu, HesapBaglantiTestParams, HesapDurumu, HesapEkleParams, HesapEkleSonucu,
  HesapEtiketDuzenleParams, HesapEtiketDuzenleSonucu, HesapKaldirParams, HesapKaldirSonucu, HesapKayitListesiSonucu,
  Olay, OfisYaml,
} from '@ofis/contracts';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OfisYamlBagi } from '../showcase/bag.js';
import { hesapDiziniKur, hesapDiziniSil, hesapDizini, HESAP_KIMLIGI, kimlikAyir, komutDosyaYolu } from './dizin.js';
import { girisDurumu, girisVarMi, resmiCikis, varsayilanHesapKomutu, type HesapKomutu } from './giris.js';
import { girisKomutuYaz } from './komut.js';
import { bagiHazirla, hesabiKullananlar, hesapEtiketiYaz, hesapKaydiEkle, hesapKaydiSil } from './kayit.js';
import {
  agyDurumundan, etiketGorunumu, girisDurumundan, hesapEviCoz, sureyleSinirla, type BaglantiDegerlendirmesi,
} from './baglanti.js';

export interface HesapServisSecenekleri {
  veriDizini: string;
  /** Kullanıcının ev dizini (paylaşılan kurulum kaynağı `<ev>/.claude`). */
  ev: string;
  bag: OfisYamlBagi | null;
  /** runtime.json'dan mutlak ikili yolu; bulunamazsa null. */
  ikili: (saglayici: EkHesapSaglayicisi) => string | null;
  komut?: HesapKomutu;
  olayYaz?: (o: Olay) => void;
  saat?: () => number;
  /** Giriş yoklama aralığı (varsayılan 5 sn) ve en uzun bekleme (15 dk). */
  yoklamaAraMs?: number;
  yoklamaEnCokMs?: number;
  /** Hesabı kullanan kuyrukta/süren/limitte bekleyen koşu var mı (orkestra DB'si). */
  kosudaMi?: (hesapId: string) => boolean;
  /** agy tokensız yoklaması (`agy models`); verilmezse agy bağlantısı `ikili_yok`. */
  agyYokla?: (hesapId: string) => Promise<HesapDurumu>;
  /** Bağlantı testinin servis düzeyi üst sınırı (varsayılan 30 sn). */
  baglantiZamanAsimiMs?: number;
}

type YamlHesabi = NonNullable<OfisYaml['hesaplar']>[number];
const YANIT_YOK: BaglantiDegerlendirmesi = { durum: 'denetlenemedi', neden: 'yanit_yok' };

/** Test sonucu kimlik+sağlayıcı+klasöre bağlıdır; yapılandırmada biri değişince eski sonuç geçersizdir. */
function testImzasi(h: { id: string; saglayici: string; home: string }): string {
  return JSON.stringify([h.id, h.saglayici, h.home]);
}

export class HesapServisi {
  readonly #o: HesapServisSecenekleri;
  readonly #komut: HesapKomutu;
  readonly #saat: () => number;
  readonly #yoklamalar = new Map<string, NodeJS.Timeout>();
  /** Anahtar `testImzasi`; aynı kimliğin eski sağlayıcı/klasör sonucu yeni kayda karışmaz. */
  readonly #sonTestler = new Map<string, HesapBaglantiSonucu>();
  readonly #surenTestler = new Map<string, Promise<HesapBaglantiSonucu>>();
  #sira: Promise<unknown> = Promise.resolve();
  #kapali = false;

  constructor(o: HesapServisSecenekleri) {
    this.#o = o;
    this.#komut = o.komut ?? varsayilanHesapKomutu;
    this.#saat = o.saat ?? Date.now;
    const mevcut = o.bag?.etkinYapilandirma()?.hesaplar;
    if (mevcut !== undefined) {
      // Ekleme ve kaldırma, açılıştaki ayırma başarısız olursa yeniden dener.
      void this.#kilitli(() => this.#mevcutKimlikleriAyir(mevcut)).catch(() => undefined);
    }
  }

  /** Yazan işlemler (ekle/kaldır) sıralı: kimlik üretimi ve yaml yazımı yarışmaz. */
  #kilitli<T>(is: () => Promise<T>): Promise<T> {
    const sonuc = this.#sira.then(is, is);
    this.#sira = sonuc.catch(() => undefined);
    return sonuc;
  }

  #olay(hesapId: string, durum: 'hazir' | 'oturumYok'): void {
    this.#o.olayYaz?.({ type: 'hesap.durum', ts: this.#saat(), hesapId, durum });
  }

  async #mevcutKimlikleriAyir(hesaplar: readonly { id: string; saglayici: string; home: string }[]): Promise<void> {
    for (const { id, saglayici, home } of hesaplar) {
      if ((saglayici !== 'claude' && saglayici !== 'codex') || !HESAP_KIMLIGI.test(id) || id.includes('..')) continue;
      if (resolve(home) === resolve(hesapDizini(this.#o.veriDizini, saglayici, id))) {
        await kimlikAyir(this.#o.veriDizini, saglayici, id);
      }
    }
  }

  /** Hiç ayrılmamış kimlik: kayıtta, diskte ve ayrılmış kimlik kaydında olmayan ilk sıra. */
  async #yeniKimlik(saglayici: EkHesapSaglayicisi, mevcut: ReadonlySet<string>): Promise<string> {
    const var_ = (yol: string) => lstat(yol).then(() => true, () => false);
    for (let n = 1; n < 1000; n += 1) {
      const id = `${saglayici}-ek${n}`;
      if (mevcut.has(id) || await var_(hesapDizini(this.#o.veriDizini, saglayici, id))) continue;
      if (await kimlikAyir(this.#o.veriDizini, saglayici, id)) return id;
    }
    throw new IpcHatasi('hesap_limiti', 'Ek hesap sayısı sınırı doldu');
  }

  ekle(p: HesapEkleParams): Promise<HesapEkleSonucu> {
    return this.#kilitli(async () => {
      // Şema yalnız claude|codex kabul eder; savunma amaçlı (agy tek hesap, plan §9.1).
      if ((p.saglayici as string) === 'agy') throw new IpcHatasi(H.agyTek, 'agy tek hesaptır');
      const { bag, veri } = bagiHazirla(this.#o.bag);
      const bin = this.#o.ikili(p.saglayici);
      if (bin === null) throw new IpcHatasi(H.ikiliYok, `${p.saglayici} ikilisi bulunamadı`);
      await this.#mevcutKimlikleriAyir(veri.hesaplar ?? []);
      const id = await this.#yeniKimlik(p.saglayici, new Set((veri.hesaplar ?? []).map((h) => h.id)));
      const komutYolu = komutDosyaYolu(this.#o.veriDizini, p.saglayici, id);
      const { dizin } = await hesapDiziniKur({ veri: this.#o.veriDizini, ev: this.#o.ev, saglayici: p.saglayici, id });
      try {
        await girisKomutuYaz(komutYolu, p.saglayici, bin, dizin);
        await hesapKaydiEkle(bag, { id, saglayici: p.saglayici, etiket: p.etiket, home: dizin });
      } catch (e) {
        await rm(komutYolu, { force: true }).catch(() => undefined);
        await hesapDiziniSil(this.#o.veriDizini, p.saglayici, id).catch(() => false);
        throw e;
      }
      this.#olay(id, 'oturumYok');
      this.#yoklamaBaslat(id, p.saglayici, bin, dizin);
      return { hesapId: id, saglayici: p.saglayici, komutDosyasi: komutYolu, durum: 'girisBekliyor' as const };
    });
  }

  /** Tek seferlik giriş yoklaması (CLI durum komutu; token okunmaz). Yoksa `hesap_yok`. */
  async girisYokla(hesapId: string): Promise<boolean> {
    const { veri } = bagiHazirla(this.#o.bag);
    const h = this.#yonetilen(veri.hesaplar?.find((x) => x.id === hesapId));
    const bin = this.#o.ikili(h.saglayici);
    return bin !== null && girisVarMi(this.#komut, h.saglayici, bin, h.home);
  }

  #yoklamaBaslat(id: string, saglayici: EkHesapSaglayicisi, bin: string, dizin: string): void {
    this.#yoklamaDurdur(id);
    const ara = this.#o.yoklamaAraMs ?? 5000;
    const enCok = this.#o.yoklamaEnCokMs ?? 15 * 60_000;
    const bas = this.#saat();
    const tik = (): void => {
      void girisVarMi(this.#komut, saglayici, bin, dizin).then((var_) => {
        if (this.#kapali || !this.#yoklamalar.has(id)) return;
        if (var_) {
          this.#yoklamalar.delete(id);
          this.#olay(id, 'hazir');
        } else if (this.#saat() - bas > enCok) {
          this.#yoklamalar.delete(id);
        } else {
          this.#yoklamalar.set(id, setTimeout(tik, ara).unref());
        }
      });
    };
    this.#yoklamalar.set(id, setTimeout(tik, ara).unref());
  }

  #yoklamaDurdur(id: string): void {
    const t = this.#yoklamalar.get(id);
    if (t !== undefined) clearTimeout(t);
    this.#yoklamalar.delete(id);
  }

  /** Yalnız uygulamanın oluşturduğu ek hesap (home = hesap klasörümüz); varsayılan hesap korumalıdır. */
  #yonetilen(h: { id: string; saglayici: string; home: string } | undefined): {
    id: string; saglayici: EkHesapSaglayicisi; home: string;
  } {
    if (h === undefined) throw new IpcHatasi(K.hesapYok, 'Hesap bulunamadı');
    if (h.saglayici !== 'claude' && h.saglayici !== 'codex') throw new IpcHatasi(H.korumali, 'Bu hesap kaldırılamaz');
    let beklenen: string;
    try {
      beklenen = hesapDizini(this.#o.veriDizini, h.saglayici, h.id);
    } catch {
      throw new IpcHatasi(H.korumali, 'Bu hesap uygulama tarafından oluşturulmadı');
    }
    if (resolve(h.home) !== resolve(beklenen)) throw new IpcHatasi(H.korumali, 'Bu hesap uygulama tarafından oluşturulmadı');
    return { id: h.id, saglayici: h.saglayici, home: beklenen };
  }

  #yonetilenMi(h: { id: string; saglayici: string; home: string }): boolean {
    try {
      this.#yonetilen(h);
      return true;
    } catch {
      return false;
    }
  }

  /** Hesaplar ekranı listesi: eşzamanlı, süreç başlatmaz; klasör yolu dönmez. */
  liste(): HesapKayitListesiSonucu {
    const hesaplar = this.#o.bag?.etkinYapilandirma()?.hesaplar ?? [];
    return {
      hesaplar: hesaplar.map((h) => ({
        hesapId: h.id, saglayici: h.saglayici, etiket: etiketGorunumu(h.etiket), varsayilan: h.home === 'varsayilan',
        yonetilen: this.#yonetilenMi(h), baglanti: this.#sonTestler.get(testImzasi(h)) ?? null,
      })),
    };
  }


  /** Etiket düzenleme: varsayılan/korumalı hesap ve agy dahil her hesapta; boş = kaldır. */
  etiketDuzenle(p: HesapEtiketDuzenleParams): Promise<HesapEtiketDuzenleSonucu> {
    return this.#kilitli(async () => {
      const { veri } = bagiHazirla(this.#o.bag);
      if (veri.hesaplar?.some((h) => h.id === p.hesapId) !== true) throw new IpcHatasi(K.hesapYok, 'Hesap bulunamadı');
      if (redact(p.etiket) !== p.etiket) throw new IpcHatasi(H.etiketGecersiz, 'Etiket sır gibi görünen bir değer içeremez');
      const etiket = p.etiket === '' ? null : p.etiket;
      await hesapEtiketiYaz(this.#o.bag, p.hesapId, etiket);
      return { hesapId: p.hesapId, etiket };
    });
  }

  /** Bağlantı testi: aynı hesaba eşzamanlı istekler tek sürece iner; yazma kuyruğunu beklemez. */
  async baglantiTest(p: HesapBaglantiTestParams): Promise<HesapBaglantiSonucu> {
    const { veri } = bagiHazirla(this.#o.bag);
    const h = veri.hesaplar?.find((x) => x.id === p.hesapId);
    if (h === undefined) throw new IpcHatasi(K.hesapYok, 'Hesap bulunamadı');
    const imza = testImzasi(h);
    const suren = this.#surenTestler.get(imza);
    if (suren !== undefined) return suren;
    const ms = this.#o.baglantiZamanAsimiMs ?? 30_000;
    const is = sureyleSinirla(this.#baglantiDenetle(h).catch(() => YANIT_YOK), ms, YANIT_YOK)
      .then(({ durum, neden }): HesapBaglantiSonucu => {
        const sonuc = { hesapId: h.id, saglayici: h.saglayici, durum, neden, testZamani: this.#saat() };
        if (!this.#kapali) this.#sonTestler.set(imza, sonuc);
        return sonuc;
      })
      .finally(() => this.#surenTestler.delete(imza));
    this.#surenTestler.set(imza, is);
    return is;
  }

  async #baglantiDenetle(h: YamlHesabi): Promise<BaglantiDegerlendirmesi> {
    if (h.saglayici === 'agy') {
      const yokla = this.#o.agyYokla;
      if (yokla === undefined) return { durum: 'denetlenemedi', neden: 'ikili_yok' };
      return agyDurumundan((await yokla(h.id)).durum);
    }
    const bin = this.#o.ikili(h.saglayici);
    if (bin === null) return { durum: 'denetlenemedi', neden: 'ikili_yok' };
    const ev = hesapEviCoz(h.home, this.#o.ev);
    if (ev === null) return { durum: 'denetlenemedi', neden: 'dizin_yok' };
    // Olmayan dizinde CLI çalıştırılmaz (CLI dizini oluşturabilir).
    if (ev.dizin !== undefined && !(await stat(ev.dizin).then((b) => b.isDirectory(), () => false))) {
      return { durum: 'denetlenemedi', neden: 'dizin_yok' };
    }
    return girisDurumundan(await girisDurumu(this.#komut, h.saglayici, bin, ev.dizin));
  }

  kaldir(p: HesapKaldirParams): Promise<HesapKaldirSonucu> {
    return this.#kilitli(async () => {
      const { bag, veri } = bagiHazirla(this.#o.bag);
      const h = this.#yonetilen(veri.hesaplar?.find((x) => x.id === p.hesapId));
      if (hesabiKullananlar(veri, h.id).length > 0) {
        throw new IpcHatasi(H.kullanimda, 'Hesabı kullanan çalışan var; önce elle başka hesap ata');
      }
      if (this.#o.kosudaMi?.(h.id) === true) {
        throw new IpcHatasi(H.kullanimda, 'Hesabı kullanan kuyrukta ya da süren koşu var; bitmesini bekle');
      }
      await this.#mevcutKimlikleriAyir(veri.hesaplar ?? []);
      let cikisYapildi = false;
      if (p.mod === 'cikisVeSil') {
        const bin = this.#o.ikili(h.saglayici);
        if (bin === null) throw new IpcHatasi(H.ikiliYok, `${h.saglayici} ikilisi bulunamadı; çıkış yapılamadı`);
        // Durum doğrulanamazsa (zaman aşımı vb.) çıkış atlanmaz: hesap ve klasör korunur.
        const ilk = await girisDurumu(this.#komut, h.saglayici, bin, h.home);
        if (ilk === 'bilinmiyor') throw new IpcHatasi(H.cikisBasarisiz, 'Oturum durumu doğrulanamadı; klasör silinmedi');
        if (ilk === 'acik') {
          await resmiCikis(this.#komut, h.saglayici, bin, h.home);
          if (await girisDurumu(this.#komut, h.saglayici, bin, h.home) !== 'kapali') {
            throw new IpcHatasi(H.cikisBasarisiz, 'Resmi çıkış tamamlanamadı; klasör silinmedi');
          }
          cikisYapildi = true;
        }
      }
      this.#yoklamaDurdur(h.id);
      await hesapKaydiSil(bag, h.id);
      for (const [imza, t] of this.#sonTestler) if (t.hesapId === h.id) this.#sonTestler.delete(imza);
      await rm(komutDosyaYolu(this.#o.veriDizini, h.saglayici, h.id), { force: true }).catch(() => undefined);
      let klasorSilindi = false;
      if (p.mod === 'cikisVeSil') {
        try {
          klasorSilindi = await hesapDiziniSil(this.#o.veriDizini, h.saglayici, h.id);
        } catch {
          throw new IpcHatasi(H.klasorSilinemedi, 'Hesap kaydı kaldırıldı ama klasör silinemedi');
        }
      }
      return { hesapId: h.id, mod: p.mod, cikisYapildi, klasorSilindi };
    });
  }

  durdur(): void {
    this.#kapali = true;
    for (const id of [...this.#yoklamalar.keys()]) this.#yoklamaDurdur(id);
  }
}
