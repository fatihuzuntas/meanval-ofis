// Telefon onay kartları ve PIN oturumu (mobil-uygulama §5, §11). Ayrı oturum ve jeton deposu, Telegram
// ile ortak PIN özeti ve yanlış deneme sayacı (aynı env_snapshot satırı). Kart kaynakları ve uygulama yolu
// Telegram onay köprüsüyle aynı servislerdir; jeton eylemden ÖNCE tüketilir. Çevrimdışı Onayla yürümez.
// PIN oturumu onu açan cihaza bağlıdır; yeni eşleme ya da cihaz iptali oturumu kapatır. Onay kararları PIN oturumu
// istemez (Kullanıcının kararı, 26 Kas 2026): eşli telefonun imzalı zarfı, tek kullanımlık jeton ve telefonun kendi kilidi
// yeter. ÇALIŞTIR iki adımlıdır: `calistir.iste` jetonlu `calistir` kartı açar, süreç o kartın onayıyla başlar.
import { redact, type OfisYaml } from '@ofis/contracts';
import type { MacYuk, OnayKarti, SonucKodu, TelYuk } from '@ofis/mobil-protokol';
import type { CalistirServisi } from '../calistir/servis.js';
import { CalistirHatasi } from '../calistir/yonetici.js';
import type { Db } from '../db.js';
import type { KalkanServisi } from '../kalkan/servis.js';
import type { GmRouter } from '../orkestrasyon/router.js';
import { onayListesi } from '../orkestrasyon/uzlastirma.js';
import { ONAY_JETONU_OMRU_MS, OnayJetonDeposu, type OnayJetonKaydi, type OnayKartTuru } from '../telegram/onayJetonu.js';
import type { CoolifyKartlari } from '../telegram/onayKoprusu.js';
import { coolifyKarti, kalkanKarti, planKarti, uzaktanKarti, type Kart } from '../telegram/onayKartlari.js';
import { TelegramOturumu } from '../telegram/oturum.js';
import { uzaktanIstekKarar } from '../telegram/uzaktanIstekler.js';
import { profilCoz, profilListesi, profilSun, type KimlikCevirici } from './anliklar.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';

type OnayKarar = Extract<TelYuk, { tur: 'onay.karar' }>;
type CalistirIste = Extract<TelYuk, { tur: 'calistir.iste' }>;
type OturumDurumYuku = Extract<MacYuk, { tur: 'oturum.durum' }>;
type MobilKartTuru = OnayKartTuru | 'calistir';
type MobilKart = Omit<Kart, 'tur'> & { tur: MobilKartTuru; bitis?: number };

/** Telefondan istenmiş, onay bekleyen ÇALIŞTIR (bellek içi; host yeniden başlayınca düşer). */
interface CalistirIstegi {
  projeId: string;
  profil: string;
  bitis: number;
}

const TUR_BASINA = 12;
const AYRINTI = 1000;
const CALISTIR_EN_COK = 10;
const PROFIL_ONBELLEK = 300;
const KAPALI_KODLARI = new Set(['onay_kapali', 'uzaktan_istek_yok', 'gorev_yok', 'devam_edilemez', 'kart_yok', 'kart_kapali']);
const ETKI: Record<MobilKartTuru, OnayKarti['etki']> = {
  kalkan: 'yuksek', plan: 'orta', uzaktan: 'yuksek', coolify: 'yuksek', calistir: 'yuksek',
};

export interface OnayServisleri {
  gm: Pick<GmRouter, 'onayla'>;
  calistir: Pick<CalistirServisi, 'profiller' | 'baslat' | 'uzaktanHazirlik' | 'uzaktanIstekler'>;
  kalkan: Pick<KalkanServisi, 'onayCoz'>;
  coolify?: CoolifyKartlari;
}

export interface MobilOnaylarKurulumu {
  db: Db;
  servisler: () => OnayServisleri | null;
  etkin: () => OfisYaml | null;
  kayitModu: { readonly acik: boolean; readonly rev: number };
  kimlik: KimlikCevirici;
  /** Telegram ile aynı PIN özeti (`ofis.telegram.pin`). */
  pinOzetiOku: () => string | null | Promise<string | null>;
  /** PIN kilidi kuruldu (Mac bildirimi, Telegram'la ortak). */
  kilitlendi?: () => void;
  saat: () => number;
  log: (satir: string) => void;
}

function hataKodu(h: unknown): string | null {
  const kod = typeof h === 'object' && h !== null ? (h as { kod?: unknown }).kod : undefined;
  return typeof kod === 'string' ? kod : null;
}

/** YAML profilleri başta: opak `profil-N` yaml sırasında sabit kalır, algılananlar sona eklenir. */
function yamlOnce(liste: readonly string[], yaml: readonly string[]): string[] {
  const bas = yaml.filter((x) => liste.includes(x));
  return [...bas, ...liste.filter((x) => !bas.includes(x))];
}

export class MobilOnaylar {
  readonly #k: MobilOnaylarKurulumu;
  readonly oturum: TelegramOturumu;
  readonly jetonlar: OnayJetonDeposu<MobilKartTuru>;
  /** `tur:hedefId:karar` → canlı jeton (liste yenilenince aynı jeton yeniden kullanılır). */
  readonly #canli = new Map<string, string>();
  /** calistir.iste islemId → onay bekleyen istek. */
  readonly #istekler = new Map<string, CalistirIstegi>();
  /** Açık PIN oturumunun sahibi cihaz (oturum başka cihaza geçmez). */
  #oturumCihazi: string | null = null;
  /**
   * projeId → servisin son algıladığı profil sırası (telefona sunulan opak `profil-N` buna göredir).
   * `yaml` izi değişince (ofis.yaml'da profil eklenip silinince) kayıt geçersizdir.
   */
  readonly #gorulenProfiller = new Map<string, { yaml: string; liste: string[] }>();
  /** Telefona bildirilmiş kartlar (`tur:hedefId`); "Onay bekliyor" push'u yalnız yeni kartta. */
  #bildirilen = new Set<string>();

  constructor(k: MobilOnaylarKurulumu) {
    this.#k = k;
    this.oturum = new TelegramOturumu({
      db: k.db, pinOzetiOku: k.pinOzetiOku, saat: k.saat, kilitlendi: () => k.kilitlendi?.(),
    });
    this.jetonlar = new OnayJetonDeposu<MobilKartTuru>({ saat: k.saat });
  }

  /** Servisin bu proje için son algıladığı profiller (YAML dışı profiller dahil); hiç sorulmadıysa undefined. */
  bilinenProfiller(projeId: string): readonly string[] | undefined {
    const kayit = this.#gorulenProfiller.get(projeId);
    return kayit !== undefined && kayit.yaml === this.#yamlProfilleri(projeId).join('\n') ? kayit.liste : undefined;
  }

  #yamlProfilleri(projeId: string): string[] {
    const projeler = this.#k.etkin()?.projeler ?? {};
    return profilListesi(Object.hasOwn(projeler, projeId) ? projeler[projeId]?.calistir : undefined);
  }

  /** Telefona sunulan profil sırası: güncel önbellek, yoksa yaml sırası. */
  #profilSirasi(projeId: string): readonly string[] {
    return this.bilinenProfiller(projeId) ?? this.#yamlProfilleri(projeId);
  }

  #profilleriKaydet(projeId: string, yaml: readonly string[], liste: string[]): void {
    this.#gorulenProfiller.delete(projeId);
    this.#gorulenProfiller.set(projeId, { yaml: yaml.join('\n'), liste });
    for (const eski of this.#gorulenProfiller.keys()) {
      if (this.#gorulenProfiller.size <= PROFIL_ONBELLEK) break;
      this.#gorulenProfiller.delete(eski);
    }
  }

  oturumDurumu(kalanDeneme?: number): OturumDurumYuku {
    const d = this.oturum.durum();
    return {
      tur: 'oturum.durum', modRev: this.#k.kayitModu.rev, durum: d.durum, bitis: d.bitis,
      ...(kalanDeneme === undefined ? {} : { kalanDeneme }),
    };
  }

  #jeton(tur: MobilKartTuru, hedefId: string, karar: 'onayla' | 'reddet'): { jeton: string; bitis: number } {
    const anahtar = `${tur}:${hedefId}:${karar}`;
    const var_ = this.#canli.get(anahtar);
    const kayit = var_ === undefined ? null : this.jetonlar.bak(var_);
    if (var_ !== undefined && kayit !== null && kayit.bitis - this.#k.saat() > ONAY_JETONU_OMRU_MS / 2) {
      return { jeton: var_, bitis: kayit.bitis };
    }
    const jeton = this.jetonlar.uret(tur, hedefId, karar);
    this.#canli.set(anahtar, jeton);
    return { jeton, bitis: this.jetonlar.bak(jeton)?.bitis ?? this.#k.saat() + ONAY_JETONU_OMRU_MS };
  }

  #kartaCevir(k: MobilKart): OnayKarti {
    const metin = redact(k.metin);
    const [ilk = '', ...kalan] = metin.split('\n');
    const ayrinti = kalan.join('\n');
    const sigmaz = ayrinti.length > AYRINTI || ilk.length > 200 || metin !== k.metin;
    const ret = this.#jeton(k.tur, k.hedefId, 'reddet');
    const onay = k.yalnizRet || sigmaz ? null : this.#jeton(k.tur, k.hedefId, 'onayla');
    return {
      tur: k.tur, hedefId: k.hedefId.slice(0, 64), baslik: ilk.slice(0, 200), ayrinti: ayrinti.slice(0, AYRINTI),
      etki: ETKI[k.tur], bitis: Math.min(ret.bitis, onay?.bitis ?? ret.bitis, k.bitis ?? Infinity),
      ...(onay === null ? {} : { jetonOnayla: onay.jeton }), jetonReddet: ret.jeton,
    };
  }

  #kaynaklar(): Kart[][] {
    const s = this.#k.servisler();
    if (s === null) return [];
    const db = this.#k.db;
    const planlar = db.all<{ id: string }>("SELECT id FROM task WHERE status = 'plan_bekliyor' ORDER BY created_at, id");
    const guvenli = <T>(f: () => T[]): T[] => { try { return f(); } catch { return []; } };
    return [
      guvenli(() => onayListesi(db, false).onaylar.map((o) => kalkanKarti(o.onayId, o.tur, o.ozet))),
      guvenli(() => planlar.flatMap((p) => planKarti(db, p.id) ?? [])),
      guvenli(() => s.calistir.uzaktanIstekler.liste().map(uzaktanKarti)),
      guvenli(() => (s.coolify?.acikKartlar() ?? []).map(coolifyKarti)),
    ];
  }

  /** Onay bekleyen ÇALIŞTIR kartları (süresi dolan istek düşer). Kayıt modunda takma ad/opak kimlikle. */
  #calistirKartlari(): MobilKart[] {
    const simdi = this.#k.saat();
    const projeler = this.#k.etkin()?.projeler ?? {};
    const kartlar: MobilKart[] = [];
    for (const [istekId, i] of this.#istekler) {
      if (i.bitis <= simdi) {
        this.#istekler.delete(istekId);
        this.jetonlar.hedefKapat('calistir', istekId);
        continue;
      }
      const p = Object.hasOwn(projeler, i.projeId) ? projeler[i.projeId] : undefined;
      const ad = this.#k.kimlik.ad('proje', i.projeId, p?.ad ?? i.projeId);
      const profil = profilSun(this.#k.kayitModu, this.#profilSirasi(i.projeId), i.profil);
      kartlar.push({ tur: 'calistir', hedefId: istekId, metin: `ÇALIŞTIR: ${ad}\nProfil: ${profil}`, yalnizRet: false, bitis: i.bitis });
    }
    return kartlar;
  }

  /** Bekleyen kart sayısı (kayıt modunda da yalnız sayı). */
  sayi(): number {
    return this.#kaynaklar().reduce((n, g) => n + g.length, 0) + this.#calistirKartlari().length;
  }

  /** `onay.liste` kartları: kayıt modunda yalnız telefonun kendi ÇALIŞTIR istekleri (nötr metin). */
  kartlar(): OnayKarti[] {
    for (const [anahtar, jeton] of this.#canli) if (this.jetonlar.bak(jeton) === null) this.#canli.delete(anahtar);
    const gruplar: MobilKart[][] = this.#k.kayitModu.acik ? [this.#calistirKartlari()] : [this.#calistirKartlari(), ...this.#kaynaklar()];
    return gruplar.flatMap((g) => g.slice(0, TUR_BASINA).map((k) => this.#kartaCevir(k))).slice(0, 50);
  }

  /**
   * Listede telefona ilk kez giden kart var mı (telefonun kendi ÇALIŞTIR isteği sayılmaz). Kayıt modunda liste
   * eksik olduğundan izlenen küme değişmez.
   */
  yeniKartVar(kartlar: readonly OnayKarti[]): boolean {
    if (this.#k.kayitModu.acik) return false;
    const simdi = new Set(kartlar.filter((k) => k.tur !== 'calistir').map((k) => `${k.tur}:${k.hedefId}`));
    const yeni = [...simdi].some((a) => !this.#bildirilen.has(a));
    this.#bildirilen = simdi;
    return yeni;
  }

  /** Bu cihaz için açık PIN oturumu (dokunur: boşta sayacı yenilenir). */
  oturumGecerli(cihazId: string): boolean {
    return this.#oturumCihazi === cihazId && this.oturum.acikMi();
  }

  async oturumAc(pin: string, cihazId: string): Promise<{ sonuc: IslemSonucu; durum: OturumDurumYuku }> {
    // Başka cihazın oturumu devralınmaz: yeni giriş önce eskisini kapatır.
    if (this.#oturumCihazi !== null && this.#oturumCihazi !== cihazId) this.oturumKapat();
    let s: Awaited<ReturnType<TelegramOturumu['giris']>>;
    try {
      s = await this.oturum.giris(pin);
    } catch {
      this.#k.log('mobil PIN girişi denetlenemedi');
      return { sonuc: { durum: 'ret', kod: 'ic_hata' }, durum: this.oturumDurumu() };
    }
    const oturum = (): NonNullable<IslemSonucu['oturum']> => this.oturum.durum();
    switch (s.tur) {
      case 'acildi':
        this.#oturumCihazi = cihazId;
        return { sonuc: { durum: 'tamam', oturum: oturum() }, durum: this.oturumDurumu() };
      case 'yanlis':
        return { sonuc: { durum: 'ret', kod: 'pin_yanlis', oturum: oturum() }, durum: this.oturumDurumu(s.kalan) };
      case 'kilitli':
        this.#k.log('mobil PIN kilidi: çok fazla yanlış deneme');
        return { sonuc: { durum: 'ret', kod: 'pin_kilitli', oturum: oturum() }, durum: this.oturumDurumu(0) };
      case 'pin_yok':
        return { sonuc: { durum: 'ret', kod: 'pin_yok', oturum: oturum() }, durum: this.oturumDurumu() };
    }
  }

  oturumKapat(): IslemSonucu {
    this.oturum.cikis();
    this.#oturumCihazi = null;
    this.#canli.clear();
    this.#istekler.clear();
    this.jetonlar.temizle();
    return { durum: 'tamam', oturum: this.oturum.durum() };
  }

  async karar(yuk: OnayKarar, b: IslemBaglami): Promise<IslemSonucu> {
    const ret = (kod: SonucKodu, mesaj?: string): IslemSonucu => ({ durum: 'ret', kod, ...(mesaj === undefined ? {} : { mesaj }) });
    const k = this.jetonlar.bak(yuk.jeton);
    // Kayıt modunda yalnız telefonun kendi ÇALIŞTIR kartı karara açıktır.
    if (this.#k.kayitModu.acik && k?.tur !== 'calistir') return ret('kayit_modu');
    if (k === null || k.karar !== yuk.karar) return ret('jeton_gecersiz');
    // Mac kapalıyken basılan Onayla yürümez; jeton kalır (Reddet yürür).
    if (yuk.karar === 'onayla' && b.cevrimdisi) return ret('cevrimdisi_onay_yok');
    const s = this.#k.servisler();
    if (s === null) return ret('ic_hata');
    if (this.jetonlar.tuket(yuk.jeton) === null) return ret('jeton_gecersiz');
    try {
      return { durum: 'tamam', mesaj: await this.#uygula(s, k) };
    } catch (hata) {
      if (hata instanceof CalistirHatasi) return ret('calistir_hatasi', hata.kod);
      const kod = hataKodu(hata);
      if (kod === 'kayit_modu') return ret('kayit_modu');
      if (kod !== null && KAPALI_KODLARI.has(kod)) return ret('kart_kapali');
      this.#k.log(`mobil onay kararı uygulanamadı${kod === null ? '' : ` (${kod})`}`);
      return ret('ic_hata');
    }
  }

  async #uygula(s: OnayServisleri, k: OnayJetonKaydi<MobilKartTuru>): Promise<string> {
    const onay = k.karar === 'onayla';
    switch (k.tur) {
      case 'kalkan':
        s.kalkan.onayCoz(k.hedefId, onay);
        return onay ? 'İzin verildi' : 'Reddedildi';
      case 'plan':
        await s.gm.onayla(k.hedefId, onay);
        return onay ? 'Plan onaylandı' : 'Plan reddedildi';
      case 'uzaktan': {
        const r = await uzaktanIstekKarar(s.calistir.uzaktanIstekler, s.calistir, { istekId: k.hedefId, karar: k.karar },
          this.#k.kayitModu.acik);
        return r.durum;
      }
      case 'coolify':
        if (s.coolify === undefined) throw Object.assign(new Error('kart'), { kod: 'kart_kapali' });
        return (await s.coolify.karar(k.hedefId, onay)).durum;
      case 'calistir': {
        const istek = this.#istekler.get(k.hedefId);
        this.#istekler.delete(k.hedefId);
        if (istek === undefined || istek.bitis <= this.#k.saat()) throw Object.assign(new Error('kart'), { kod: 'kart_kapali' });
        if (!onay) return 'Reddedildi';
        // Masaüstüyle aynı yol: uzaktan doğrulama parametresi yok.
        await s.calistir.baslat(istek.projeId, istek.profil);
        return 'Başlatıldı';
      }
    }
  }

  /**
   * `/calistir` eşdeğeri, 1. adım: PIN oturumu gerekmez, çevrimdışı istek yürümez, profil tekse otomatik. Süreç başlatmaz;
   * tek kullanımlık jetonlu `calistir` kartı açar (başlatma `karar` ile).
   */
  async calistir(yuk: CalistirIste, b: IslemBaglami): Promise<IslemSonucu> {
    const ret = (kod: SonucKodu, mesaj?: string): IslemSonucu => ({ durum: 'ret', kod, ...(mesaj === undefined ? {} : { mesaj }) });
    if (b.cevrimdisi) return ret('cevrimdisi_onay_yok');
    const s = this.#k.servisler();
    if (s === null) return ret('ic_hata');
    const projeId = this.#k.kimlik.coz('proje', yuk.projeId);
    const projeler = this.#k.etkin()?.projeler;
    if (projeler === undefined || !Object.hasOwn(projeler, projeId)) return ret('proje_yok');
    const sunulan = this.#profilSirasi(projeId);
    const yaml = this.#yamlProfilleri(projeId);
    let profil: string | undefined;
    try {
      const liste = yamlOnce((await s.calistir.profiller(projeId)).profiller.map((p) => p.id), yaml);
      this.#profilleriKaydet(projeId, yaml, liste);
      if (yuk.profilId === undefined) {
        if (liste.length !== 1) return ret('calistir_hatasi', liste.length === 0 ? 'Profil yok' : 'Profil seç');
        profil = liste[0];
      } else {
        // Opak `profil-N` telefona sunulan sıraya göredir; yeni sırada başka profile denk geliyorsa yeniden seçtir.
        profil = profilCoz(this.#k.kayitModu, sunulan, yuk.profilId);
        if (profilCoz(this.#k.kayitModu, liste, yuk.profilId) !== profil) return ret('calistir_hatasi', 'Profil seç');
      }
      if (profil === undefined || !liste.includes(profil)) return ret('calistir_hatasi', 'Profil yok');
    } catch (hata) {
      return ret('calistir_hatasi', hata instanceof CalistirHatasi ? hata.kod : 'baslatilamadi');
    }
    this.#istekler.delete(yuk.islemId);
    this.#istekler.set(yuk.islemId, { projeId, profil, bitis: this.#k.saat() + ONAY_JETONU_OMRU_MS });
    for (const eski of this.#istekler.keys()) {
      if (this.#istekler.size <= CALISTIR_EN_COK) break;
      this.#istekler.delete(eski);
      this.jetonlar.hedefKapat('calistir', eski);
    }
    return { durum: 'tamam', mesaj: 'Onay bekliyor' };
  }
}
