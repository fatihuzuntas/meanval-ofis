// Yetenekli genel müdür (plan §11.1, §23.3, §16 M6). Sıra:
// 1) Kime seçiliyse doğrudan görev — router çağrısı 0.
// 2) Açık yetenek seçiliyse etkin yetenek kaydı + GM rotasıyla 0 token yönlendirme.
// 3) Belirsiz işte araçsız Claude Haiku planı (tools: [], maxTurns: 1, settingSources: []); bozuk/geçersiz
//    plan bir kez düzeltilir, yine olmazsa kullanıcıya açılır. Claude GM hesabı limitli/ofisDur üstündeyse
//    GM kapalıdır. Limitte hiçbir otomatik hesap/sağlayıcı değişimi yoktur; değişim yalnız tıklamayla (Kime).
import { randomUUID } from 'node:crypto';
import {
  GmPlanlaParamsSemasi, GmPlanOnaylaParamsSemasi, GOREV_HATA_KODLARI,
  type GmPlanlaParams, type GmSonucu, type KosuOlayi, type KosuTanimi, type OfisYaml, type Olay, type YetenekListeSonucu,
} from '@ofis/contracts';
import { SORU_SISTEM_ISTEMI } from '@ofis/mobil-protokol';
import type { z } from 'zod';
import type { AdaptorKaydi } from '../baslat/adaptorler.js';
import type { Db } from '../db.js';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import { HEDEF_SISTEM_TALIMATI, hedefAyristir, hedefIstemi, type HedefOnerisi } from '../terminal/secim.js';
import { ozelDizinHazirla } from '../yollar.js';
import { claudeEsikleri } from './kota.js';
import {
  birimler, GM_SISTEM_TALIMATI, gmYetenekleri, planAyristir, planDogrula, planProjeleriniCoz, routerIstemi,
  type Birim, type YetenekHaritasi,
} from './plan.js';
import type { OrkestraServisi } from './servis.js';
import { gunBaslangici, gunlukTavanAsildi } from './tavan.js';
import { Zincir } from './zincir.js';

export const GM_MODELI = 'haiku';

export interface RouterSecenekleri {
  servis: OrkestraServisi;
  zincir: Zincir;
  etkin: () => OfisYaml | null;
  adaptorler: AdaptorKaydi;
  /** Etkin yetenek kaydı (YetenekServisi.liste). */
  yetenekListe: () => Promise<YetenekListeSonucu>;
  /** Boş, yazılmayan çalışma dizini (araçsız profil hiçbir şey okumaz/yazmaz). */
  calismaDizini: string;
  /** GM'nin Claude hesabı; varsayılan: `tur: yonetim` Claude çalışanının hesabı, yoksa ilk Claude hesabı. */
  gmHesabi?: (veri: OfisYaml | null) => string | null;
  model?: string;
  maxBudgetUsd?: number;
  saat?: () => number;
}

export type KapaliNeden = Extract<GmSonucu, { tur: 'gm_kapali' }>['neden'];
type Tur = { durum: 'tamam'; rapor: string; girdi: number; cikti: number } | { durum: 'limitli' } | { durum: 'hata' };
type KosEk = { ekTalimat: string; zamanAsimiDk: number; on: string; yay?: (o: KosuOlayi) => void; sinyal?: AbortSignal };
export type SoruYanitSonucu = { durum: 'tamam'; girdi: number; cikti: number } | { durum: 'limitli' | 'hata' };

export function varsayilanGmHesabi(veri: OfisYaml | null): string | null {
  const yonetim = veri?.calisanlar?.find((c) => c.tur === 'yonetim' && c.saglayici === 'claude');
  return yonetim?.hesap ?? veri?.hesaplar?.find((h) => h.saglayici === 'claude')?.id ?? null;
}

export class GmRouter {
  readonly #o: RouterSecenekleri;
  #cagri = 0;

  constructor(o: RouterSecenekleri) {
    this.#o = o;
  }

  /** Bu süreçte yapılan router (Haiku) çağrısı sayısı. */
  get cagriSayisi(): number {
    return this.#cagri;
  }

  /**
   * `planOnayiZorla` (oturumsuz telefon işi): Kime/yetenek kısayolu atlanır, plan yapılandırmadan bağımsız
   * onay bekler; hiçbir adım plan kartı onaylanmadan başlamaz.
   */
  async planla(p: GmPlanlaParams, ek: { planOnayiZorla?: boolean } = {}): Promise<GmSonucu> {
    const { servis, zincir } = this.#o;
    servis.ekler.yuklemeleriDogrula(p.ekler);
    const yine = p.yineDeCalistir === undefined ? {} : { yineDeCalistir: p.yineDeCalistir };
    if (ek.planOnayiZorla === true) {
      const veri = this.#o.etkin();
      return this.#routerla(p, veri, gmYetenekleri(await this.#o.yetenekListe()), birimler(veri), true);
    }
    if (p.calisanId !== undefined) {
      const r = await servis.olustur({
        calisanId: p.calisanId, prompt: p.prompt, ekler: p.ekler, ...yine,
        ...(p.projeId === undefined ? {} : { projeId: p.projeId }), ...(p.yetenek === undefined ? {} : { yetenek: p.yetenek }),
      });
      return zincir.ozet(r.gorevId, 0, 'kime', p.yetenek ?? null);
    }
    const veri = this.#o.etkin();
    const harita = gmYetenekleri(await this.#o.yetenekListe());
    const b = birimler(veri);
    if (p.yetenek !== undefined) return this.#yetenekle(p, harita, b, yine);
    return this.#routerla(p, veri, harita, b);
  }

  /** Açık yetenek: rota sırasıyla hazır sağlayıcının ilk uygun birimi (0 token). */
  async #yetenekle(p: GmPlanlaParams, harita: YetenekHaritasi, b: Map<string, Birim>, yine: { yineDeCalistir?: boolean }): Promise<GmSonucu> {
    const id = p.yetenek ?? '';
    const desteksiz = harita.desteksiz.get(id);
    if (desteksiz !== undefined) return { tur: 'desteklenmiyor', yetenek: id, ...desteksiz, routerCagrisi: 0 };
    const y = harita.kullanilabilir.get(id);
    if (y === undefined) {
      return { tur: 'kullanici', neden: 'yetenek_yok', hatalar: ['Yetenek hazır değil ya da GM rotasında yok; Kime ile elle seç.'], routerCagrisi: 0 };
    }
    const adaylar = yetenekBirimleri([...b.values()], y.saglayicilar, p.projeId);
    if (adaylar.length === 0) {
      return { tur: 'kullanici', neden: 'birim_yok', hatalar: ['Bu yeteneğin sağlayıcısında uygun çalışan yok; Kime ile elle seç.'], routerCagrisi: 0 };
    }
    // D8 router.ts:178: aday çalışanın sabit profili yetenek kapısından (kalkan, ayrı hesap dizini) geçmezse
    // sıradaki aday denenir; kapı `servis.olustur` içinde, DB yazımından önce çalışır.
    let kapiReddi: string | null = null;
    for (const birim of adaylar) {
      try {
        const r = await this.#o.servis.olustur({
          calisanId: birim.id, prompt: p.prompt, yetenek: id, ekler: p.ekler, ...yine,
          ...(p.projeId === undefined || birim.sorumluProje !== null ? {} : { projeId: p.projeId }),
        });
        return this.#o.zincir.ozet(r.gorevId, 0, 'yetenek', id);
      } catch (e) {
        if (!(e instanceof IpcHatasi) || e.kod !== GOREV_HATA_KODLARI.yetenekHazirDegil) throw e;
        kapiReddi = e.message;
      }
    }
    return { tur: 'kullanici', neden: 'yetenek_yok', hatalar: [(kapiReddi ?? 'Yetenek hazır değil').slice(0, 300)], routerCagrisi: 0 };
  }

  #kapali(veri: OfisYaml | null): KapaliNeden | null {
    const hesap = (this.#o.gmHesabi ?? varsayilanGmHesabi)(veri);
    if (hesap === null) return 'hesap_yok';
    if (this.#o.adaptorler.al('claude') === null) return 'saglayici_yok';
    const kota = this.#o.servis.kota;
    if (!kota.uygunMu(hesap)) return 'limitli';
    const haftalik = kota.haftalik(hesap);
    if (haftalik !== null && haftalik >= claudeEsikleri(veri).ofisDur) return 'ofis_dur';
    const saat = this.#o.saat ?? Date.now;
    if (gunlukTavanAsildi(veri, this.#o.servis.depo.harcama('claude', gunBaslangici(saat())))) return 'gunluk_tavan';
    return null;
  }

  async #routerla(p: GmPlanlaParams, veri: OfisYaml | null, harita: YetenekHaritasi, b: Map<string, Birim>, onayZorla = false): Promise<GmSonucu> {
    const kapali = this.#kapali(veri);
    if (kapali !== null) return { tur: 'gm_kapali', neden: kapali, routerCagrisi: 0 };
    if (harita.kullanilabilir.size === 0) {
      return { tur: 'kullanici', neden: 'yetenek_yok', hatalar: ['Hazır yetenek yok; yetenekleri yokla ya da Kime ile elle seç.'], routerCagrisi: 0 };
    }
    const hesap = (this.#o.gmHesabi ?? varsayilanGmHesabi)(veri) ?? '';
    const baglam = { birimler: b, yetenekler: harita, ekAdedi: p.ekler?.length ?? 0, ...(p.projeId === undefined ? {} : { projeId: p.projeId }) };
    const dogrulama = { birimler: b, yetenekler: harita, saglayiciVar: (s: 'claude' | 'codex' | 'agy') => this.#o.adaptorler.al(s) !== null };
    let hatalar: string[] = [];
    let cagri = 0;
    for (let deneme = 0; deneme < 2; deneme += 1) {
      this.#o.servis.ekler.kayitModunuDogrula(baglam.ekAdedi);
      cagri += 1;
      const tur = await this.#kos(hesap, routerIstemi(p.prompt, baglam, hatalar), { ekTalimat: GM_SISTEM_TALIMATI, zamanAsimiDk: 2, on: 'gm' });
      if (tur.durum === 'limitli') {
        this.#o.servis.kota.limitIsaretle(hesap, null);
        return { tur: 'kullanici', neden: 'router_hata', hatalar: ['GM hesabı limitte; Kime ile elle seç.'], routerCagrisi: cagri };
      }
      if (tur.durum === 'hata') return { tur: 'kullanici', neden: 'router_hata', hatalar: ['Plan alınamadı; Kime ile elle seç.'], routerCagrisi: cagri };
      const ayr = planAyristir(tur.rapor);
      hatalar = ayr.ok ? planDogrula(ayr.plan, dogrulama) : ayr.hatalar;
      if (ayr.ok && hatalar.length === 0) {
        return this.#o.zincir.olustur({
          prompt: p.prompt, plan: planProjeleriniCoz(ayr.plan, b), kaynak: 'router', onayBekle: onayZorla || veri?.gm?.planOnayi === true, routerCagrisi: cagri,
          ...(p.ekler === undefined ? {} : { ekler: p.ekler }),
        });
      }
    }
    return { tur: 'kullanici', neden: 'gecersiz_plan', hatalar: hatalar.slice(0, 20), routerCagrisi: cagri };
  }

  /**
   * Cep sorusu kapısı (Mac-önce yol): GM kapalılık koşulları + haftalık kullanım tasarruf eşiğinde ise
   * 'ofis_dur' (API yedeği varken telefon soruları iş kotasını yemez). Limitte hesap değişmez.
   */
  soruKapisi(): KapaliNeden | null {
    const veri = this.#o.etkin();
    const kapali = this.#kapali(veri);
    if (kapali !== null) return kapali;
    const hesap = (this.#o.gmHesabi ?? varsayilanGmHesabi)(veri) ?? '';
    const haftalik = this.#o.servis.kota.haftalik(hesap);
    return haftalik !== null && haftalik >= claudeEsikleri(veri).tasarrufEsigi ? 'ofis_dur' : null;
  }

  /** Cep sorusunu araçsız Claude (GM hesabı, haiku, tek tur) ile yanıtlar; metin hiçbir yere yazılmaz. */
  async soruYanitla(g: { istem: string; sinyal: AbortSignal; parca: (metin: string) => void }): Promise<SoruYanitSonucu> {
    const hesap = (this.#o.gmHesabi ?? varsayilanGmHesabi)(this.#o.etkin());
    if (hesap === null) return { durum: 'hata' };
    let metinVar = false;
    const tur = await this.#kos(hesap, g.istem, {
      ekTalimat: SORU_SISTEM_ISTEMI, zamanAsimiDk: 1, on: 'soru', sinyal: g.sinyal,
      yay: (o) => {
        if (o.type !== 'text' || o.text.length === 0 || g.sinyal.aborted) return;
        metinVar = true;
        g.parca(o.text);
      },
    });
    if (tur.durum === 'limitli') {
      this.#o.servis.kota.limitIsaretle(hesap, null);
      return { durum: 'limitli' };
    }
    if (tur.durum === 'hata' || g.sinyal.aborted) return { durum: 'hata' };
    // Metin olayı gelmediyse son rapor tek parça olarak gider.
    if (!metinVar && tur.rapor.length > 0) g.parca(tur.rapor);
    return { durum: 'tamam', girdi: tur.girdi, cikti: tur.cikti };
  }

  /**
   * Terminal hedef önerisi: `planla`dan bağımsız, görev/zincir açmaz. GM kapalılık koşulları aynıdır;
   * araçsız tek tur yalnız kayıtlı projelerden ya da kişisel konudan seçer. Limitte hesap değişmez.
   */
  async hedefOner(soru: string): Promise<HedefOnerisi> {
    const veri = this.#o.etkin();
    const kapali = this.#kapali(veri);
    if (kapali !== null) return { durum: 'kapali', neden: kapali };
    const hesap = (this.#o.gmHesabi ?? varsayilanGmHesabi)(veri) ?? '';
    const tur = await this.#kos(hesap, hedefIstemi(soru, veri), { ekTalimat: HEDEF_SISTEM_TALIMATI, zamanAsimiDk: 1, on: 'hedef' });
    if (tur.durum === 'limitli') {
      this.#o.servis.kota.limitIsaretle(hesap, null);
      return { durum: 'kapali', neden: 'limitli' };
    }
    if (tur.durum === 'hata') return { durum: 'hata' };
    return hedefAyristir(tur.rapor, veri);
  }

  /** Araçsız Claude çağrısı (intake çıkarımıyla aynı profil); kota gözlemi yazılır, koşu kaydı yok. */
  async #kos(hesapId: string, istem: string, ek: KosEk): Promise<Tur> {
    const adaptor = this.#o.adaptorler.al('claude');
    if (adaptor === null) return { durum: 'hata' };
    this.#cagri += 1;
    const tanim: KosuTanimi = {
      runId: `${ek.on}-${randomUUID()}`, calisanId: 'gm', hesapId, cwd: this.#o.calismaDizini, ekDizinler: [],
      model: this.#o.model ?? GM_MODELI, effort: 'low', erisim: 'aracsiz', kalkan: false,
      prompt: istem, ekTalimat: ek.ekTalimat,
      tavan: { maxTurns: 1, zamanAsimiDk: ek.zamanAsimiDk, ...(this.#o.maxBudgetUsd === undefined ? {} : { maxBudgetUsd: this.#o.maxBudgetUsd }) },
    };
    try {
      await ozelDizinHazirla(this.#o.calismaDizini);
      if (ek.sinyal?.aborted === true) return { durum: 'hata' };
      let girdi = 0;
      let cikti = 0;
      const t = adaptor.baslat(tanim, (o) => {
        if (o.type === 'rate_limit') this.#o.servis.kota.kosuGozlemi(o);
        if (o.type === 'usage') { girdi += o.in; cikti += o.out; }
        ek.yay?.(o);
      });
      const durdur = (): void => { void t.iptal(); };
      ek.sinyal?.addEventListener('abort', durdur, { once: true });
      const s = await t.bitti.finally(() => ek.sinyal?.removeEventListener('abort', durdur));
      if (s.durum === 'limitli') return { durum: 'limitli' };
      if (s.durum !== 'tamam') return { durum: 'hata' };
      return { durum: 'tamam', rapor: s.rapor, girdi: s.kullanim?.in ?? girdi, cikti: s.kullanim?.out ?? cikti };
    } catch {
      return { durum: 'hata' };
    }
  }

  onayla(gorevId: string, onay: boolean): Promise<GmSonucu> {
    return this.#o.zincir.onayla(gorevId, onay);
  }
}

/** Rota sırasıyla tüm adaylar: her sağlayıcıda önce seçili projenin sorumlusu, sonra uyan rol çalışanları. */
export function yetenekBirimleri(liste: readonly Birim[], saglayicilar: readonly string[], projeId: string | undefined): Birim[] {
  const sonuc: Birim[] = [];
  for (const s of saglayicilar) {
    const aday = liste.filter((b) => b.saglayici === s && !b.yonetim);
    const sorumlu = projeId === undefined ? undefined : aday.find((b) => b.sorumluProje === projeId);
    if (sorumlu !== undefined) sonuc.push(sorumlu);
    sonuc.push(...aday.filter((b) => b.sorumluProje === null && (projeId === undefined ? !b.projeZorunlu : b.projeler.includes(projeId))));
  }
  return sonuc;
}

/** Rota sırasıyla ilk aday (kota/limit ve yetenek kapısı bakılmaz). */
export function yetenekBirimi(liste: readonly Birim[], saglayicilar: readonly string[], projeId: string | undefined): Birim | null {
  return yetenekBirimleri(liste, saglayicilar, projeId)[0] ?? null;
}

export interface RouterKurulumu {
  servis: OrkestraServisi;
  db: Db;
  olayYaz: (o: Olay) => void;
  etkin: () => OfisYaml | null;
  adaptorler: AdaptorKaydi;
  yetenekListe: () => Promise<YetenekListeSonucu>;
  calismaDizini: string;
  gmHesabi?: (veri: OfisYaml | null) => string | null;
  saat?: () => number;
  log?: (satir: string) => void;
}

/**
 * Eski router kayıtlarının onarımı: proje sorumlusu adımında boş kalan `project_id` etkin yapılandırmadaki
 * sorumlu projesiyle doldurulur. Rol adımlarına dokunulmaz; yapılandırma yoksa işlem yok. Değişen satır sayısı.
 */
export function sorumluAdimlariniOnar(db: Db, veri: OfisYaml | null): number {
  let n = 0;
  for (const b of birimler(veri).values()) {
    if (b.sorumluProje === null) continue;
    n += db.run('UPDATE step SET project_id = ? WHERE employee_id = ? AND project_id IS NULL', b.sorumluProje, b.id).changes;
  }
  return n;
}

/** Kompozisyon (LEAD: baslat'ta orkestra servisinden sonra çağrılır, `gmMetotlariKaydet` ile bağlanır). */
export function routerKur(k: RouterKurulumu): { router: GmRouter; zincir: Zincir } {
  sorumluAdimlariniOnar(k.db, k.etkin());
  const zincir = new Zincir({
    servis: k.servis, db: k.db, olayYaz: k.olayYaz, etkin: k.etkin,
    ...(k.saat === undefined ? {} : { saat: k.saat }), ...(k.log === undefined ? {} : { log: k.log }),
  });
  const router = new GmRouter({
    servis: k.servis, zincir, etkin: k.etkin, adaptorler: k.adaptorler, yetenekListe: k.yetenekListe,
    calismaDizini: k.calismaDizini, ...(k.gmHesabi === undefined ? {} : { gmHesabi: k.gmHesabi }),
    ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  return { router, zincir };
}

function kaydet<T>(sunucu: IpcSunucusu, ad: 'gm.planla' | 'gm.planOnayla', sema: z.ZodType<T>, is: (p: T) => unknown): void {
  sunucu.metotKaydet(ad, (params) => {
    const p = sema.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    return is(p.data);
  }, { roller: ['ui'] });
}

export function gmMetotlariKaydet(sunucu: IpcSunucusu, router: GmRouter): void {
  kaydet(sunucu, 'gm.planla', GmPlanlaParamsSemasi, (p) => router.planla(p));
  kaydet(sunucu, 'gm.planOnayla', GmPlanOnaylaParamsSemasi, (p) => router.onayla(p.gorevId, p.onay));
}
