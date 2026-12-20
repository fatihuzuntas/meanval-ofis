// Gömülü terminalin telefon görünümü için içeriksiz durum: canlı oturumlar bellekte (onay bekleme dahil), biten
// oturumlar DB'den. Terminal baytı, prompt, başlık, konu adı ve araç girdisi burada hiç tutulmaz. Proje adı
// (`etiket`) yalnız push metni için dinleyiciye gider, `oturumlar()` çıktısına girmez. RC adresi yalnız bellekte.
import type { TerminalHassasiyeti, TerminalHedef, TerminalKancaOlayi } from '@ofis/contracts';
import type { TerminalDepo } from './depo.js';
import {
  bosMesgul, durdurKosuluTutar, gorunumAnahtari, mesgulGirdi, mesgulGorunumu, mesgulOlay, mesgulOturumBasi, mesgulTeslimBekle,
  teslimDoldu, donguBitti, type DurdurKosulu,
  ACIK_ARAC_BILDIRIM_MS, DONGU_SESSIZLIK_MS, SON_OLAY_BILDIRIM_MS, TESLIM_BEKLEME_MS,
  type AcikArac, type MesgulEtki, type MesgulHal, type MesgulKaydi,
} from './mobilMesgul.js';
import { CIKTI_ARDISIK_SANIYE, CIKTI_ESIK_BAYT, CIKTI_SUSTUR_MS, gonderenGirdi, kanitSifirla, onayiCozenGirdi } from './mobilGirdi.js';
import type {
  TerminalDinleyici, TerminalMobilDegisimi, TerminalMobilKaynagi, TerminalMobilOturumu, TerminalYazilabilirlik,
} from './mobilTipler.js';
import { UzakAdresTarayici } from './uzakAdres.js';

export type {
  TerminalDinleyici, TerminalMobilDegisimi, TerminalMobilDurum, TerminalMobilKaynagi, TerminalMobilOturumu,
  TerminalYazilabilirlik,
} from './mobilTipler.js';

export interface TerminalMobilDurumuSecenekleri {
  depo: Pick<TerminalDepo, 'liste'>;
  saat: () => number;
  acilistaKesilen: number;
  /** Zamanlayıcı (testte elle); iptal döndürür. Varsayılan setTimeout + unref. */
  sonra?: (ms: number, fn: () => void) => () => void;
}

export { CIKTI_ARDISIK_SANIYE, CIKTI_ESIK_BAYT, CIKTI_SUSTUR_MS, ciktiKanitiSarmala, onayiCozenGirdi } from './mobilGirdi.js';

const gercekSonra = (ms: number, fn: () => void): (() => void) => {
  const t = setTimeout(fn, ms);
  t.unref();
  return () => { clearTimeout(t); };
};

interface CanliKayit {
  hedef: TerminalHedef;
  hassasiyet: TerminalHassasiyeti;
  uzaktan: boolean;
  baslangic: number;
  guncellendi: number;
  onayBolumu: number;
  onayda: boolean;
  /** Açık onayın araç adı: yalnız aynı adlı aracın PostToolUse'u çözer (paralel araç çözmesin). */
  onayAraci: string | undefined;
  /** PTY'ye yazılan Enter sayısı (iş girişi paste ile Enter arasında Mac'ten Enter basıldı mı). */
  enter: number;
  /** SessionStart görüldü (güven diyaloğu geçildi). */
  hazir: boolean;
  /** Tur bitti (Stop ya da kesme), kullanıcının yanıtı bekleniyor. */
  yanitta: boolean;
  /** Yalnız RC'li oturumda tutulur. */
  adres: UzakAdresTarayici | undefined;
  /** Kancanın son SessionStart kimliği; eski oturumun geç SessionEnd'i yeni onayı çözmesin. */
  sessionId?: string;
  /**
   * Çıktı kanıtı: pencereler `pencereBas`'tan (PR anı ya da yeniden çizim + susturma) başlayan 1 sn'lik dilimler.
   * Bu andan önceki çıktı sayılmaz. `pencere` açık dilimin sırası (-1: yok), `ardisik` biten eşik üstü dilimler.
   */
  pencereBas: number;
  pencere: number;
  pencereBayt: number;
  ardisik: number;
  mesgul: MesgulKaydi;
  /** Son bildirimin taşıdığı olay anı (yalnız sonOlay ilerleyince seyrek bildirim). */
  sonBildirilenOlay: number;
  teslimIptal: (() => void) | undefined;
  donguIptal: (() => void) | undefined;
  /** Duyuru sayacı kurulan en eski açık araç. */
  duyuruAraci: AcikArac | undefined;
  duyuruIptal: (() => void) | undefined;
}

/** Onay beklemesini bitiren olaylar (araç sonucu, tur sonu, yeni prompt, oturum sonu). */
const COZEN = new Set<TerminalKancaOlayi['olay']>(['PostToolUse', 'PostToolUseFailure', 'Stop', 'UserPromptSubmit', 'SessionEnd']);
/** DB'den taranan son satır sayısı (biten oturumlar için). */
const DB_TARAMA = 200;
/** acilis.ts BASLANGIC_BOYUTU sütunu; ilk resize'a dek adres tarayıcısı bununla kırma arar. */
const ACILIS_SUTUNU = 120;
/** Tur başlatan olaylar: yanıt beklemesi biter. */
const TUR_BASLATAN = new Set<TerminalKancaOlayi['olay']>(['UserPromptSubmit', 'PreToolUse']);

export class TerminalMobilDurumu implements TerminalDinleyici, TerminalMobilKaynagi {
  readonly acilistaKesilen: number;
  readonly #s: TerminalMobilDurumuSecenekleri;
  readonly #canli = new Map<string, CanliKayit>();
  readonly #dinleyiciler = new Set<(d: TerminalMobilDegisimi) => void>();
  /** Süreç boyunca artan onay bölümü sayacı (aynı termId'nin yeniden açılışında da tekrar etmez). */
  #bolum: number;
  readonly #sonra: (ms: number, fn: () => void) => () => void;
  /** Toplu işlemde ertelenen durum bildirimleri (olay başına tek bildirim). */
  #ertelenen: Set<string> | undefined;

  constructor(s: TerminalMobilDurumuSecenekleri) {
    this.#s = s;
    this.acilistaKesilen = s.acilistaKesilen;
    this.#bolum = Math.max(0, Math.trunc(s.saat()));
    this.#sonra = s.sonra ?? gercekSonra;
  }

  acildi(o: { termId: string; hedef: TerminalHedef; hassasiyet: TerminalHassasiyeti; uzaktan: boolean; baslangic: number }): void {
    this.#canli.set(o.termId, {
      hedef: o.hedef, hassasiyet: o.hassasiyet, uzaktan: o.uzaktan, baslangic: o.baslangic, guncellendi: o.baslangic,
      onayBolumu: this.#bolum, onayda: false, onayAraci: undefined, enter: 0, hazir: false, yanitta: false,
      adres: o.uzaktan ? new UzakAdresTarayici(ACILIS_SUTUNU) : undefined, pencereBas: 0, pencere: -1, pencereBayt: 0, ardisik: 0,
      mesgul: bosMesgul(), sonBildirilenOlay: o.baslangic,
      teslimIptal: undefined, donguIptal: undefined, duyuruAraci: undefined, duyuruIptal: undefined,
    });
    this.#durumBildir(o.termId);
  }

  /** Enter turu başlatır (yanıt beklemesi biter); tek Esc turu keser (yanıt beklenir). */
  girdi(termId: string, veri: string): void {
    const tur = veri === '\x1b' ? 'esc' : gonderenGirdi(veri) ? 'enter' : undefined;
    this.#toplu(termId, (k) => {
      if (tur === 'enter') k.enter += 1;
      // Meşgul hâli yanıt bayrağı değişmeden önce okunur.
      if (tur !== undefined) this.#etki(termId, k, mesgulGirdi(k.mesgul, tur, hal(k)));
      // Önce yanıt bayrağı: onay çözülürse tek bildirim doğru durumla gider.
      if (tur !== undefined) this.#yanit(termId, tur === 'esc');
      if (onayiCozenGirdi(veri)) this.#coz(termId);
      else this.boyut(termId);
    });
  }

  /** İş girişi (isGirisi.ts): 'mesaj' Enter'dan hemen önce, 'kesme' metinsiz durdurda Esc'ten sonra. */
  teslimBekle(termId: string, neden: 'mesaj' | 'kesme'): void {
    this.#toplu(termId, (k) => { this.#etki(termId, k, mesgulTeslimBekle(k.mesgul, neden, hal(k))); });
  }

  /** Yazılan Enter sayısı (isGirisi.ts paste öncesi ve Enter öncesi karşılaştırır); canlı değilse undefined. */
  enterSayaci(termId: string): number | undefined {
    return this.#canli.get(termId)?.enter;
  }

  /** Cep'in "Kes ve işlet" koşulu hâlâ geçerli mi: aynı açık araç ya da döngü sürüyor, onay ve yanıt beklemesi yok. */
  durdurKosuluTutar(termId: string, kosul: DurdurKosulu): boolean {
    const k = this.#canli.get(termId);
    return k !== undefined && durdurKosuluTutar(k.mesgul, hal(k), kosul);
  }

  /** Canlı terminale iş yazılabilir mi (isGirisi.ts). */
  yazilabilirlik(termId: string): TerminalYazilabilirlik {
    const k = this.#canli.get(termId);
    if (k === undefined) return 'yok';
    if (k.onayda) return 'onayda';
    return k.hazir ? 'hazir' : 'hazirDegil';
  }

  adres(termId: string): string | undefined {
    return this.#canli.get(termId)?.adres?.adres;
  }

  /**
   * PTY çıktısı: bayt sayısı onay bekleyen bölümde çıktı kanıtını besler; `veri` yalnız RC'li oturumda adres
   * tarayıcısından geçer (bellekte, kuyruk 4 KB).
   */
  cikti(termId: string, bayt: number, veri?: string | Uint8Array): void {
    const k = this.#canli.get(termId);
    if (k !== undefined && veri !== undefined) k.adres?.ekle(veri);
    if (k === undefined || !k.onayda) return;
    const an = this.#s.saat();
    if (an < k.pencereBas) return;
    const w = Math.floor((an - k.pencereBas) / 1000);
    if (w !== k.pencere) {
      // Açık pencere bitti: eşik üstüyse zincire eklenir, değilse zincir kopar.
      if (k.pencere >= 0) k.ardisik = k.pencereBayt >= CIKTI_ESIK_BAYT ? k.ardisik + 1 : 0;
      if (k.ardisik >= CIKTI_ARDISIK_SANIYE) { this.#coz(termId); return; }
      // Arada çıktısız pencere kaldıysa zincir kopar.
      if (w > k.pencere + 1) k.ardisik = 0;
      k.pencere = w;
      k.pencereBayt = 0;
    }
    k.pencereBayt += bayt;
  }

  /** Boyut değişimi ya da çözmeyen girdi: ekran yeniden çizilir, bir süre çıktı kanıt sayılmaz. */
  boyut(termId: string, sutun?: number): void {
    const k = this.#canli.get(termId);
    if (k?.adres !== undefined && sutun !== undefined) k.adres.sutun = sutun;
    if (k === undefined || !k.onayda) return;
    kanitSifirla(k, this.#s.saat() + CIKTI_SUSTUR_MS);
  }

  kapandi(termId: string, durum: 'bitti' | 'guvenReddi', kullanici: boolean): void {
    const k = this.#canli.get(termId);
    if (k === undefined) return;
    this.#canli.delete(termId);
    sayaclariIptal(k);
    const etiket = etiketi(k.hedef);
    this.#yay({
      tur: 'kapandi', termId, durum, kullanici, hassasiyet: k.hassasiyet, baslangic: k.baslangic,
      ...(etiket === undefined ? {} : { etiket }),
    });
  }

  /** Kanca olayı: onay beklemesi, hazır sinyali ve yanıt beklemesi (Stop → girer, tur başlatan → çıkar) izlenir. */
  olay(termId: string, olay: TerminalKancaOlayi): void {
    this.#toplu(termId, (k, an) => { this.#olayIsle(termId, k, olay, an); });
  }

  #olayIsle(termId: string, k: CanliKayit, olay: TerminalKancaOlayi, an: number): void {
    if (olay.olay === 'SessionStart') {
      // İlk açılış ya da yeni oturum (/clear, /resume): CLI girdi bekler; aynı oturum (compact) meşguldü.
      const ilk = !k.hazir || olay.sessionId !== k.sessionId;
      // Yeni oturum (/clear, /resume): önceki turun sırası, aracı, döngüsü ve teslim sayacı taşınmaz.
      if (k.hazir && ilk) { Object.assign(k.mesgul, bosMesgul()); sayaclariIptal(k); }
      k.sessionId = olay.sessionId;
      k.hazir = true;
      mesgulOturumBasi(k.mesgul, an, ilk);
      return;
    }
    // /clear ya da /resume sonrası eski oturumun geç SessionEnd'i yeni oturumun onayını çözmez.
    if (olay.olay === 'SessionEnd' && k.sessionId !== undefined && olay.sessionId !== k.sessionId) return;
    this.#etki(termId, k, mesgulOlay(k.mesgul, olay, an));
    if (olay.olay === 'PermissionRequest') {
      // Her istek kanıtı sıfırlar, diyalog çizimi 1 sn susturulur; önceki aracın çıktısı bu onayın kanıtı olmaz.
      kanitSifirla(k, this.#s.saat() + CIKTI_SUSTUR_MS);
      if (k.onayda) return;
      this.#bolum += 1;
      k.onayda = true;
      k.onayAraci = olay.aracAdi;
      k.onayBolumu = this.#bolum;
      k.guncellendi = this.#s.saat();
      this.#durumBildir(termId);
      return;
    }
    if (TUR_BASLATAN.has(olay.olay)) this.#yanit(termId, false);
    if (!COZEN.has(olay.olay)) return;
    const arac = olay.olay === 'PostToolUse' || olay.olay === 'PostToolUseFailure';
    if (!arac || k.onayAraci === undefined || olay.aracAdi === undefined || olay.aracAdi === k.onayAraci) this.#coz(termId);
  }

  /** Toplu işlem: telefona görünen meşgul alanı değişirse guncellendi ilerler; bildirimler tek seferde gider. */
  #toplu(termId: string, fn: (k: CanliKayit, an: number) => void): void {
    const k = this.#canli.get(termId);
    if (k === undefined) return;
    const an = this.#s.saat();
    const once = gorunumAnahtari(k.mesgul, an);
    const disaridaki = this.#ertelenen;
    const ertelenen = disaridaki ?? new Set<string>();
    this.#ertelenen = ertelenen;
    try {
      fn(k, an);
      this.#duyuruKur(termId, k);
      if (!this.#canli.has(termId)) return;
      if (gorunumAnahtari(k.mesgul, an) !== once) {
        k.guncellendi = an;
        ertelenen.add(termId);
      } else if (!ertelenen.has(termId) && (k.mesgul.sonOlay ?? 0) - k.sonBildirilenOlay >= SON_OLAY_BILDIRIM_MS) {
        // Yalnız son olay anı ilerledi: seyrek bildirim, guncellendi değişmez.
        ertelenen.add(termId);
      }
    } finally {
      this.#ertelenen = disaridaki;
      if (disaridaki === undefined) for (const t of ertelenen) this.#durumBildir(t);
    }
  }

  /** Saf kuralların etkisi: yanıt bayrağı, teslim ve döngü sayaçları. */
  #etki(termId: string, k: CanliKayit, e: MesgulEtki): void {
    if (e.teslim !== undefined) {
      k.teslimIptal?.();
      k.teslimIptal = undefined;
      if (e.teslim !== 'iptal') {
        const { izli } = e.teslim;
        k.teslimIptal = this.#sonra(TESLIM_BEKLEME_MS, () => {
          k.teslimIptal = undefined;
          if (this.#canli.get(termId) === k) this.#toplu(termId, (kk) => { teslimDoldu(kk.mesgul, izli); this.#yanit(termId, true); });
        });
      }
    }
    if (e.dongu !== undefined) {
      k.donguIptal?.();
      k.donguIptal = undefined;
      if (e.dongu === 'kur') this.#donguKur(termId, k, DONGU_SESSIZLIK_MS);
    }
    if (e.yanitta !== undefined) this.#yanit(termId, e.yanitta);
  }

  /**
   * Döngü sessizlik sayacı: son kanca olayından DONGU_SESSIZLIK_MS geçince döngü biter; arada olay geldiyse kalan
   * süreyle yeniden kurulur. Açık araç varken bitmez (uzun araç sessizdir); son araç kapanınca mesgulOlay yeniden kurar.
   */
  #donguKur(termId: string, k: CanliKayit, ms: number): void {
    k.donguIptal = this.#sonra(ms, () => {
      k.donguIptal = undefined;
      if (this.#canli.get(termId) !== k || !k.mesgul.dongude || k.mesgul.araclar.length > 0) return;
      const kalan = (k.mesgul.sonOlay ?? 0) + DONGU_SESSIZLIK_MS - this.#s.saat();
      if (kalan > 0) { this.#donguKur(termId, k, kalan); return; }
      this.#toplu(termId, (kk) => { donguBitti(kk.mesgul); this.#yanit(termId, true); });
    });
  }

  /** En eski açık araç değişince duyuru sayacı yeniden kurulur; dolunca telefon `acikArac` görür. */
  #duyuruKur(termId: string, k: CanliKayit): void {
    const eski = k.mesgul.araclar[0];
    if (eski === k.duyuruAraci) return;
    k.duyuruIptal?.();
    k.duyuruIptal = undefined;
    k.duyuruAraci = eski;
    if (eski === undefined || !this.#canli.has(termId)) return;
    const kalan = eski.baslangic + ACIK_ARAC_BILDIRIM_MS - this.#s.saat();
    if (kalan <= 0) return;
    k.duyuruIptal = this.#sonra(kalan, () => {
      k.duyuruIptal = undefined;
      if (this.#canli.get(termId) !== k || k.mesgul.araclar[0] !== eski) return;
      k.guncellendi = this.#s.saat();
      this.#durumBildir(termId);
    });
  }

  oturumlar(esik: number, sinir: number): TerminalMobilOturumu[] {
    const sonuc = new Map<string, TerminalMobilOturumu>();
    let satirlar: ReturnType<TerminalDepo['liste']>;
    try { satirlar = this.#s.depo.liste({ sinir: DB_TARAMA }); } catch { satirlar = []; }
    for (const r of satirlar) {
      if (r.durum !== 'bitti' && r.durum !== 'kesildi') continue;
      const guncellendi = r.bitis ?? r.sonEtkinlik;
      if (guncellendi < esik || this.#canli.has(r.termId)) continue;
      sonuc.set(r.termId, {
        termId: r.termId, hedefTur: r.hedefTur, ...(r.hedefTur === 'proje' ? { projeId: r.hedefId } : {}),
        hassasiyet: r.hassasiyet, durum: r.durum, baslangic: r.baslangic, guncellendi, uzaktan: false,
      });
    }
    for (const termId of this.#canli.keys()) {
      const o = this.#oturum(termId);
      if (o !== undefined) sonuc.set(termId, o);
    }
    return [...sonuc.values()].sort((a, b) => b.guncellendi - a.guncellendi).slice(0, Math.max(0, sinir));
  }

  dinle(fn: (d: TerminalMobilDegisimi) => void): () => void {
    this.#dinleyiciler.add(fn);
    return () => { this.#dinleyiciler.delete(fn); };
  }

  /** Yanıt beklemesi değişince bildirir (onay beklerken görünür durum onayBekliyor kalır). */
  #yanit(termId: string, yanitta: boolean): void {
    const k = this.#canli.get(termId);
    if (k === undefined || k.yanitta === yanitta) return;
    k.yanitta = yanitta;
    // Toplu işlemde bildirim ertelenir.
    k.guncellendi = this.#s.saat();
    if (!k.onayda) this.#durumBildir(termId);
  }

  #coz(termId: string): void {
    const k = this.#canli.get(termId);
    if (k === undefined || !k.onayda) return;
    k.onayda = false;
    k.guncellendi = this.#s.saat();
    this.#durumBildir(termId);
  }

  #oturum(termId: string): TerminalMobilOturumu | undefined {
    const k = this.#canli.get(termId);
    if (k === undefined) return undefined;
    return {
      termId, hedefTur: k.hedef.tur, ...(k.hedef.tur === 'proje' ? { projeId: k.hedef.projeId } : {}),
      hassasiyet: k.hassasiyet, durum: k.onayda ? 'onayBekliyor' : k.yanitta || (k.hazir && k.mesgul.acilisBosta) ? 'yanitBekliyor' : 'calisiyor', baslangic: k.baslangic,
      guncellendi: k.guncellendi, uzaktan: k.uzaktan, ...mesgulGorunumu(k.mesgul, this.#s.saat()),
    };
  }

  #durumBildir(termId: string): void {
    if (this.#ertelenen !== undefined) { this.#ertelenen.add(termId); return; }
    const k = this.#canli.get(termId);
    const oturum = this.#oturum(termId);
    if (k === undefined || oturum === undefined) return;
    k.sonBildirilenOlay = Math.max(k.sonBildirilenOlay, k.mesgul.sonOlay ?? 0);
    const etiket = etiketi(k.hedef);
    this.#yay({ tur: 'durum', oturum, onayBolumu: k.onayBolumu, ...(etiket === undefined ? {} : { etiket }) });
  }

  #yay(d: TerminalMobilDegisimi): void {
    for (const fn of this.#dinleyiciler) {
      try { fn(d); } catch { /* dinleyici hatası akışı bozmaz */ }
    }
  }
}

const hal = (k: CanliKayit): MesgulHal => ({ hazir: k.hazir, onayda: k.onayda, yanitta: k.yanitta });

function sayaclariIptal(k: CanliKayit): void {
  for (const iptal of [k.teslimIptal, k.donguIptal, k.duyuruIptal]) iptal?.();
  k.teslimIptal = undefined;
  k.donguIptal = undefined;
  k.duyuruIptal = undefined;
}

/** Push etiketi: proje hedefinde proje adı, kişiselde konu adı. */
function etiketi(hedef: TerminalHedef): string | undefined {
  if (hedef.tur !== 'proje') return hedef.konu;
  const ad = hedef.ad.trim();
  return ad.length > 0 ? ad : hedef.projeId;
}
