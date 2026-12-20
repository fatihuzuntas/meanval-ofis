// Telefon → Mac zarf işleme (mobil-uygulama §4, §11): cihaz etkin mi → zarfAc (şema, imza, zaman, çöz,
// yük şeması, yük sınıfı süresi) → tekrar → aynı islemId kayıtlıysa kayıtlı sonuç → `isleniyor` (yeniden
// yürütülebilir türlerde şifreli zarfla) kalıcı yazılır → `teslim` → tür izin listesiyle işleyici → sonuç
// kalıcı yazılır → `islem.sonuc`. Hiçbir tür genel RPC geçidi açmaz. Başlık sınıf taşımadığından uyanış
// kümesi (uyanisKuyrugu.ts, bütün sayfalar) önce tüm zarfları açar, sonra yük türüne göre sıralar. Açılışta yarım
// kalan işlem `kurtar` ile döner.
import {
  protokolHatasiMi, TEKRAR_SAKLAMA_EK_MS, tekrarDenetle, TUR_SINIFI, ZarfSemasi, zarfAc, SAAT_MS,
  type SonucKodu, type TelYuk, type TelYukTuru, type Zarf, type ZarfBaslik,
} from '@ofis/mobil-protokol';
import type { MacAnahtarlari } from './anahtarlar.js';
import type { MobilDepo } from './depo.js';

export interface IslemBaglami {
  cihazId: string;
  /** Zarfın üretildiği an (telefon saati). */
  zaman: number;
  /** Uyanış/kuyruk boşaltmasında geldi (ya da köprü canlı olmadan önce üretildi). */
  cevrimdisi: boolean;
  /** Önceki host örneğinde yarım kalan işlem yeniden yürütülüyor. */
  kurtarma?: { alindi: number; yetkili: boolean };
}

/** Yan etkisi tespit edilebilir ya da revizyonla korunan türler: içerik kalıcı yazılır, açılışta yeniden yürür. */
// `gorev.ekle`/`gorev.sil` bilerek yok: Google'da tekrar anahtarı olmadığından yarım kalan işlem `belirsiz` döner.
// `is.ek`: son parçanın yinelemesi ek deposunda idempotenttir (ekler/yukleme.ts `tekrar`).
export const KURTARILABILIR: ReadonlySet<string> = new Set([
  'is.gonder', 'is.ek', 'hatirlatma.eylem', 'not.tamamla', 'not.ertele', 'push.abone', 'gorev.tamamla', 'gorev.guncelle',
]);

export interface KurtarmaSatiri {
  islemId: string;
  zarfJson: string;
  alindi: number;
  yetkili: boolean;
}

export interface IslemSonucu {
  durum: 'tamam' | 'ret' | 'belirsiz';
  kod?: SonucKodu;
  mesaj?: string;
  gorevId?: string;
  oturum?: { durum: 'acik' | 'kapali' | 'kilitli'; bitis: number | null };
}

export type GidenSonuc = IslemSonucu | (Omit<IslemSonucu, 'durum'> & { durum: 'zaten' });

export interface GelenSecenekleri {
  depo: MobilDepo;
  anahtarlar: () => Promise<MacAnahtarlari | null>;
  saat: () => number;
  isTtlSaat: () => number;
  /** Köprünün son canlı geçiş anı (çevrimdışı onay kuralı). */
  canliAni: () => number | null;
  isle: (yuk: TelYuk, b: IslemBaglami) => Promise<IslemSonucu>;
  sonucGonder: (islemId: string, sonuc: GidenSonuc) => Promise<void>;
  teslim: (idler: string[]) => void;
  log: (satir: string) => void;
}

/**
 * Boşaltma önceliği: kişisel → anlık → iş iptali → fotoğraf parçası → iş ve durdurma (geliş sırası) → eşitle. İptal, aynı uyanış
 * kümesindeki hedef işten önce işlenir: Mac uykudayken gönderilip iptal edilen iş GM'e hiç verilmez. Parçalar işten
 * önce: canlı iletilen iş zarfı sayfadaki parçalarından önce kümeye girse de ekleri hazır bulur.
 */
function oncelik(tur: TelYukTuru): number {
  if (tur === 'is.iptal') return 2;
  // Durdurma işle aynı kovada: aynı partideki önceki yanıttan (gönderen sırası) sonra işlenir, boşa gitmez.
  if (tur === 'is.durdur') return 4;
  if (tur === 'is.ek') return 3;
  const sinif = TUR_SINIFI[tur];
  return sinif === 'kisisel' ? 0 : sinif === 'anlik' ? 1 : sinif === 'is' ? 4 : 5;
}

/** Aynı öncelikte aynı gönderenin zarfları üretim sırasıyla (`sira`); kümeye giriş sırası canlı iletimde bozulabilir. */
function sirala(x: { a: Acilmis; i: number; o: number }, y: { a: Acilmis; i: number; o: number }): number {
  if (x.o !== y.o) return x.o - y.o;
  if (x.a.baslik.gonderen === y.a.baslik.gonderen) return x.a.baslik.sira - y.a.baslik.sira;
  return x.i - y.i;
}

/** Açılmış (henüz tekrar denetlenmemiş) zarf. */
interface Acilmis {
  zarf: Zarf;
  baslik: ZarfBaslik;
  cihazId: string;
  yuk: TelYuk;
}

/** Kayıtlı sonuç JSON'u (hassas veri taşımaz). */
function kayitCoz(json: string | null): Omit<IslemSonucu, 'durum'> {
  if (json === null) return {};
  try {
    const h = JSON.parse(json) as { kod?: SonucKodu; mesaj?: string; gorevId?: string };
    return {
      ...(h.kod === undefined ? {} : { kod: h.kod }),
      ...(h.mesaj === undefined ? {} : { mesaj: h.mesaj }),
      ...(h.gorevId === undefined ? {} : { gorevId: h.gorevId }),
    };
  } catch {
    return {};
  }
}

function zarfKimligi(ham: unknown): string | null {
  const id = typeof ham === 'object' && ham !== null ? (ham as { id?: unknown }).id : undefined;
  return typeof id === 'string' && /^[A-Za-z0-9_-]{22}$/.test(id) ? id : null;
}

export class GelenIsleyici {
  readonly #s: GelenSecenekleri;
  #kuyruk: Promise<void> = Promise.resolve();

  constructor(s: GelenSecenekleri) {
    this.#s = s;
  }

  /** Canlı gelen tek zarf (sıraya alınır). */
  zarf(ham: unknown, cevrimdisi = false): Promise<void> {
    return this.#sirala(async () => {
      const a = await this.#ac(ham);
      if (a !== null) await this.#yurut(a, cevrimdisi);
    });
  }

  /** Uyanış kümesi (tüm sayfalar): hepsi açılır, yük önceliğiyle, aynı öncelikte geliş sırasıyla tek tek yürür. */
  parti(hamlar: readonly unknown[]): Promise<void> {
    return this.#sirala(async () => {
      const acilanlar: { a: Acilmis; i: number; o: number }[] = [];
      const gorulen = new Set<string>();
      for (const [i, h] of hamlar.entries()) {
        // Aynı zarf hem sayfada hem canlı iletimde gelebilir: tek kez işlenir.
        const id = zarfKimligi(h);
        if (id !== null && gorulen.has(id)) continue;
        if (id !== null) gorulen.add(id);
        const a = await this.#ac(h);
        if (a !== null) acilanlar.push({ a, i, o: oncelik(a.yuk.tur) });
      }
      acilanlar.sort(sirala);
      for (const { a } of acilanlar) await this.#yurut(a, true);
    });
  }

  /**
   * Önceki örnekte `isleniyor` kalan, içeriği kalıcı işlem: zarf yeniden açılır (imza, süre) ve tekrar/aynı
   * denetimi atlanarak yürür; işleyici `kurtarma` bağlamıyla yan etkinin olup olmadığına bakar. Açılamazsa `belirsiz`.
   */
  kurtar(k: KurtarmaSatiri): Promise<void> {
    return this.#sirala(async () => {
      let ham: unknown = null;
      try {
        ham = JSON.parse(k.zarfJson);
      } catch {
        // bozuk kayıt: belirsiz
      }
      const a = ham === null ? null : await this.#ac(ham);
      if (a === null || a.yuk.islemId !== k.islemId) {
        const kayit = { durum: 'belirsiz' as const, kod: 'belirsiz' as const };
        this.#s.depo.gelenBitir(k.islemId, 'belirsiz', JSON.stringify(kayit), null, this.#s.saat());
        await this.#sonucIlet(k.islemId, kayit);
        return;
      }
      this.#s.log('mobil köprü: yarım kalan işlem yeniden yürütülüyor');
      await this.#isleVeBitir(a, { cihazId: a.cihazId, zaman: a.zarf.zaman, cevrimdisi: true, kurtarma: { alindi: k.alindi, yetkili: k.yetkili } });
    });
  }

  /** Kuyruğun boşalmasını bekler. */
  bekle(): Promise<void> {
    return this.#kuyruk;
  }

  #sirala(is: () => Promise<void>): Promise<void> {
    const sonuc = this.#kuyruk.then(is);
    this.#kuyruk = sonuc.catch(() => this.#s.log('mobil köprü: gelen zarf işlenemedi'));
    return this.#kuyruk;
  }

  /** Kalıcı sonucu iletir; gönderim hatası kuyruğu durdurmaz (sonuç DB'de, yeniden teslimde yinelenir). */
  async #sonucIlet(islemId: string, sonuc: GidenSonuc): Promise<void> {
    try {
      await this.#s.sonucGonder(islemId, sonuc);
    } catch {
      this.#s.log('mobil köprü: işlem sonucu gönderilemedi');
    }
  }

  /** Şema, cihaz, imza, zaman, çözme, yük şeması ve süre; geçmeyen zarf teslim edilip düşer (null). */
  async #ac(ham: unknown): Promise<Acilmis | null> {
    const sema = ZarfSemasi.safeParse(ham);
    if (!sema.success) {
      const id = zarfKimligi(ham);
      if (id !== null) this.#s.teslim([id]);
      this.#s.log('mobil köprü: geçersiz zarf reddedildi');
      return null;
    }
    const z = sema.data;
    const cihaz = z.yon === 'tm' ? this.#s.depo.cihaz(z.gonderen) : null;
    if (cihaz === null || cihaz.durum !== 'etkin') {
      // İptal/bilinmeyen cihazın zarfı işlenmez; röle kuyruğunda kalmasın.
      this.#s.teslim([z.id]);
      this.#s.log('mobil köprü: etkin olmayan cihazdan zarf reddedildi');
      return null;
    }
    const anahtar = await this.#s.anahtarlar();
    if (anahtar === null) return null;
    let acik: Awaited<ReturnType<typeof zarfAc>>;
    try {
      acik = await zarfAc(z, {
        aliciXGizli: anahtar.x.gizli, aliciXAcik: anahtar.x.acik, gonderenEdAcik: cihaz.edPub, simdi: this.#s.saat(),
        ttlSiniri: { is: this.#s.isTtlSaat() * SAAT_MS },
      });
    } catch (hata) {
      this.#s.teslim([z.id]);
      this.#s.log(`mobil köprü: zarf reddedildi (${protokolHatasiMi(hata) ? hata.kod : 'bilinmiyor'})`);
      if (protokolHatasiMi(hata, 'zaman_disi') && hata.islemId !== undefined) await this.#suresiDoldu(z, cihaz.id, hata.islemId);
      return null;
    }
    if (acik.baslik.yon !== 'tm' || !('islemId' in acik.yuk)) {
      this.#s.teslim([z.id]);
      return null;
    }
    return { zarf: z, baslik: acik.baslik, cihazId: cihaz.id, yuk: acik.yuk as TelYuk };
  }

  /** Süresi dolmuş (imzası geçerli) yük: bir kez `ret suresi_doldu` olarak kaydedilip bildirilir. */
  async #suresiDoldu(z: Zarf, cihazId: string, islemId: string): Promise<void> {
    if (this.#s.depo.gelen(islemId) !== null) return;
    const kayit = { durum: 'ret' as const, kod: 'suresi_doldu' as const };
    this.#s.depo.gelenSonucla({ islemId, cihazId, tur: 'suresi_doldu' }, 'ret', JSON.stringify(kayit), this.#s.saat());
    this.#s.depo.goruldu({ id: z.id, gonderen: z.gonderen, sira: z.sira, saklaBitis: z.bitis + TEKRAR_SAKLAMA_EK_MS });
    await this.#sonucIlet(islemId, kayit);
  }

  async #yurut(a: Acilmis, partide: boolean): Promise<void> {
    const { zarf: z, yuk } = a;
    const tekrar = await tekrarDenetle(this.#s.depo.tekrar, a.baslik);
    if (tekrar === 'tekrar') {
      this.#s.teslim([z.id]);
      this.#s.log('mobil köprü: zarf reddedildi (tekrar)');
      return;
    }
    const zarfBilgi = { id: z.id, gonderen: z.gonderen, sira: z.sira, saklaBitis: z.bitis + TEKRAR_SAKLAMA_EK_MS };
    const onceki = this.#s.depo.gelen(yuk.islemId);
    if (tekrar === 'ayni' || onceki !== null) {
      if (tekrar !== 'ayni') this.#s.depo.goruldu(zarfBilgi);
      this.#s.teslim([z.id]);
      // Süren işlem yeniden yürütülmez; bitmiş işlemin kayıtlı sonucu yinelenir. Yalnız başarı `zaten` olur:
      // ret/belirsiz kendi durumuyla döner (telefon reddi başarı sanmasın).
      if (onceki !== null && onceki.durum !== 'isleniyor') {
        const durum = onceki.durum === 'tamam' ? 'zaten' : onceki.durum;
        await this.#sonucIlet(yuk.islemId, { ...kayitCoz(onceki.sonucJson), durum });
      }
      return;
    }
    // Kalıcı kayıt (görüldü + isleniyor + yeniden yürütülebilir içerik) SONRA teslim; GM çağrısı teslimden sonra.
    const simdi = this.#s.saat();
    const icerik = KURTARILABILIR.has(yuk.tur) ? JSON.stringify(z) : null;
    this.#s.depo.gelenBaslat({ islemId: yuk.islemId, cihazId: a.cihazId, tur: yuk.tur, zarf: zarfBilgi, zarfJson: icerik }, simdi);
    this.#s.teslim([z.id]);
    const canliAni = this.#s.canliAni();
    await this.#isleVeBitir(a, { cihazId: a.cihazId, zaman: z.zaman, cevrimdisi: partide || canliAni === null || z.zaman < canliAni });
  }

  async #isleVeBitir(a: Acilmis, baglam: IslemBaglami): Promise<void> {
    const { yuk } = a;
    let sonuc: IslemSonucu;
    try {
      sonuc = await this.#s.isle(yuk, baglam);
    } catch {
      sonuc = { durum: 'belirsiz', kod: 'belirsiz' };
    }
    const kayit = {
      durum: sonuc.durum,
      ...(sonuc.kod === undefined ? {} : { kod: sonuc.kod }),
      ...(sonuc.mesaj === undefined ? {} : { mesaj: sonuc.mesaj }),
      ...(sonuc.gorevId === undefined ? {} : { gorevId: sonuc.gorevId }),
    };
    this.#s.depo.gelenBitir(yuk.islemId, sonuc.durum, JSON.stringify(kayit), sonuc.gorevId ?? null, this.#s.saat());
    await this.#sonucIlet(yuk.islemId, sonuc);
  }
}
