// Zincir (plan §11.2): bağımlı 1-4 adım, paralel yok. Adım n bitince raporu en çok 4000 karakterle,
// güvenilmez sarmalayıcıda n+1'in talimatına girer. Adım hatasında zincir durur; "Kaldığı yerden"
// (`gorev.devamEt`) bitmemiş ilk adımı yeniden kuyruğa alır, bitince zincir kendiliğinden sürer.
// Son adımın görev sonunu motor yazar; ara adımların hatasını zincir yazar. Sağlayıcı değişmez.
import { randomUUID } from 'node:crypto';
import {
  GOREV_HATA_KODLARI as K, redact, SaglayiciIdSemasi,
  type GmAdimOzeti, type GmKaynagi, type GmSonucu, type GorevDurumu, type KosuNedeni, type OfisYaml, type Olay, type RouterPlani,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { AdimSatiri } from './depo.js';
import type { AdimSonu } from './motor.js';
import { kayitliPlanOku, oncekiRaporKirp, zincirTalimati, type KayitliPlan } from './plan.js';
import type { OrkestraServisi } from './servis.js';

export interface ZincirSecenekleri {
  servis: OrkestraServisi;
  db: Db;
  olayYaz: (o: Olay) => void;
  saat?: () => number;
  log?: (satir: string) => void;
  idUret?: () => string;
  /** Finans çalışanına adım düşen görev ilk kayıttan `ozel` olur. */
  etkin?: () => OfisYaml | null;
}

export interface ZincirGirdisi {
  prompt: string;
  ekler?: string[];
  plan: RouterPlani;
  kaynak: GmKaynagi;
  /** `gm.planOnayi: true` → plan kartı onay bekler; değilse kendiliğinden başlar. */
  onayBekle: boolean;
  routerCagrisi: number;
}

type GorevSonucu = Extract<GmSonucu, { tur: 'gorev' }>;

export class Zincir {
  readonly #o: ZincirSecenekleri;
  readonly #saat: () => number;

  constructor(o: ZincirSecenekleri) {
    this.#o = o;
    this.#saat = o.saat ?? Date.now;
    o.servis.adimSonuDinle((a) => this.#adimSonu(a).catch(() => this.#log('zincir adımı ilerletilemedi')));
  }

  #log(satir: string): void {
    this.#o.log?.(satir);
  }

  #olay(o: Olay): void {
    try {
      this.#o.olayYaz(o);
    } catch {
      this.#log('zincir olayı yazılamadı');
    }
  }

  get #depo() {
    return this.#o.servis.depo;
  }

  #finansli(plan: RouterPlani): boolean {
    const calisanlar = this.#o.etkin?.()?.calisanlar ?? [];
    return plan.adimlar.some((a) => calisanlar.find((c) => c.id === a.birim)?.mcpProfili === 'finans');
  }

  /** Görev + tüm adım satırları (bekliyor) + plan JSON; onay gerekmiyorsa ilk adım kuyruğa girer. */
  async olustur(g: ZincirGirdisi): Promise<GorevSonucu> {
    const gorevId = this.#o.idUret?.() ?? randomUUID();
    const ilk = g.plan.adimlar[0];
    if (ilk === undefined) throw new IpcHatasi('gecersiz_istek', 'Plan boş');
    const kayit: KayitliPlan = { ...g.plan, kaynak: g.kaynak };
    const durum: GorevDurumu = g.onayBekle ? 'plan_bekliyor' : 'suruyor';
    await this.#o.servis.ekler.goreveBagla(gorevId, g.ekler, (ek) => {
      this.#o.db.tx(() => {
        this.#depo.gorevEkle(gorevId, redact(g.prompt), ilk.birim, this.#saat(), this.#finansli(g.plan) ? 'ozel' : ek && 'ozel');
        ek?.bagla();
        this.#depo.gorevDurumu(gorevId, durum);
        this.#depo.planYaz(gorevId, JSON.stringify(kayit));
        g.plan.adimlar.forEach((a, i) => {
          this.#depo.adimEkle(this.#o.idUret?.() ?? randomUUID(), gorevId, a.birim, a.proje ?? null, redact(a.gorev), i, 'bekliyor');
        });
      });
    });
    this.#olay({
      type: 'gorev.olustu', ts: this.#saat(), gorevId, calisanId: ilk.birim,
      ...(ilk.proje === undefined ? {} : { projeId: ilk.proje }), durum,
    });
    if (g.kaynak === 'router') this.#olay({
      type: 'plan.hazir', ts: this.#saat(), gorevId, hedefCalisanId: ilk.birim,
      adimlar: g.plan.adimlar.map(a => ({ calisanId: a.birim })),
    });
    if (!g.onayBekle) await this.#adimBaslat(gorevId, 0, null);
    return this.ozet(gorevId, g.routerCagrisi);
  }

  /** Plan kartı: onay → ilk adım başlar; ret → görev iptal. */
  async onayla(gorevId: string, onay: boolean): Promise<GorevSonucu> {
    const gorev = this.#depo.gorev(gorevId);
    if (gorev === undefined || this.#plan(gorevId) === null) throw new IpcHatasi(K.gorevYok, 'Plan bulunamadı');
    if (onay) this.#o.servis.ekler.gorevIcinDogrula(gorevId);
    // Koşullu geçiş (D7 zincir.ts:98): iki pencere aynı planı onaylasa da yalnız biri sahiplenir.
    const yeni: GorevDurumu = onay ? 'suruyor' : 'iptal';
    const aldi = this.#o.db.run("UPDATE task SET status = ? WHERE id = ? AND status = 'plan_bekliyor'", yeni, gorevId).changes === 1;
    if (!aldi) throw new IpcHatasi(K.devamEdilemez, 'Plan onay beklemiyor');
    if (onay) {
      await this.#adimBaslat(gorevId, 0, null);
    } else {
      this.#olay({ type: 'gorev.iptal', ts: this.#saat(), gorevId, calisanId: gorev.target, durum: 'iptal', neden: 'iptal' });
    }
    return this.ozet(gorevId, 0);
  }

  #plan(gorevId: string): KayitliPlan | null {
    return kayitliPlanOku(this.#depo.plan(gorevId));
  }

  /** Adımı (gerekirse önceki raporla) kuyruğa alır; başlatılamazsa görev `hata` olur ve hata yükselir. */
  async #adimBaslat(gorevId: string, idx: number, oncekiRapor: string | null): Promise<void> {
    const plan = this.#plan(gorevId);
    const a = plan?.adimlar[idx];
    let adim = this.#depo.adimlar(gorevId)[idx];
    if (a === undefined || adim === undefined) throw new IpcHatasi(K.gorevYok, 'Zincir adımı bulunamadı');
    if (oncekiRapor !== null) {
      const kirpik = oncekiRaporKirp(oncekiRapor);
      this.#depo.adimGirdisi(adim.id, zincirTalimati(redact(a.gorev), kirpik), kirpik);
      adim = this.#depo.adim(adim.id) ?? adim;
    }
    try {
      await this.#o.servis.adimKuyrugaAl(gorevId, adim, { yetenek: a.yetenek, diskBekle: true });
    } catch (e) {
      this.#durdur(gorevId, adim, 'hata', 'hata');
      throw e;
    }
  }

  #durdur(gorevId: string, adim: AdimSatiri, durum: 'hata' | 'iptal', neden: KosuNedeni): void {
    const gorev = this.#depo.gorev(gorevId);
    // Koşan adımın iptalinde servis görevi önceden `iptal` yapar; olay koşu bitince burada bir kez yazılır.
    if (gorev === undefined || (gorev.status === durum && durum !== 'iptal')) return;
    this.#depo.gorevDurumu(gorevId, durum);
    this.#olay({
      type: durum === 'iptal' ? 'gorev.iptal' : 'gorev.hata', ts: this.#saat(), gorevId, adimId: adim.id,
      calisanId: adim.employee_id, ...(adim.project_id === null ? {} : { projeId: adim.project_id }), durum, neden,
    });
  }

  async #adimSonu(s: AdimSonu): Promise<void> {
    if (this.#plan(s.gorevId) === null || s.durum === 'limit_bekliyor') return;
    const adimlar = this.#depo.adimlar(s.gorevId);
    const i = adimlar.findIndex((a) => a.id === s.adimId);
    const adim = adimlar[i];
    // Son adımın görev sonunu motor yazar; yalnız adımın en son koşusu sayılır.
    if (adim === undefined || i === adimlar.length - 1 || this.#depo.sonKosu(adim.id)?.id !== s.runId) return;
    if (s.durum !== 'bitti') {
      this.#durdur(s.gorevId, adim, s.durum === 'iptal' ? 'iptal' : 'hata', s.neden);
      return;
    }
    if (this.#depo.gorev(s.gorevId)?.status !== 'suruyor') return;
    // Ara adım seçenekli soru sorup durduysa zincir ilerlemez: görev biter, kullanıcının yanıtı bu adıma gider (yanitla).
    if (s.soru === true) {
      this.#depo.gorevDurumu(s.gorevId, 'bitti');
      this.#olay({
        type: 'gorev.bitti', ts: this.#saat(), gorevId: s.gorevId, adimId: adim.id, calisanId: adim.employee_id,
        ...(adim.project_id === null ? {} : { projeId: adim.project_id }), durum: 'bitti', neden: s.neden,
      });
      return;
    }
    const hedef = adimlar[i + 1];
    if (hedef) this.#olay({
      type: 'adim.devir', ts: this.#saat(), gorevId: s.gorevId, adimId: s.adimId, runId: s.runId,
      calisanId: adim.employee_id, hedefCalisanId: hedef.employee_id,
    });
    await this.#adimBaslat(s.gorevId, i + 1, s.rapor);
  }

  /** Görev kartı: adım başına çalışan/sağlayıcı/yetenek/koşu/sıra (kimlik ve durum; prompt yok). */
  ozet(gorevId: string, routerCagrisi: number, kaynakVarsayilan: GmKaynagi = 'kime', tekYetenek: string | null = null): GorevSonucu {
    const gorev = this.#depo.gorev(gorevId);
    if (gorev === undefined) throw new IpcHatasi(K.gorevYok, 'Görev bulunamadı');
    const plan = this.#plan(gorevId);
    const adimlar: GmAdimOzeti[] = this.#depo.adimlar(gorevId).map((a, i) => {
      const kosu = this.#depo.sonKosu(a.id);
      const pa = plan?.adimlar[i];
      const saglayici = SaglayiciIdSemasi.safeParse(kosu?.provider ?? pa?.profilId);
      return {
        idx: a.idx, calisanId: a.employee_id, projeId: a.project_id,
        saglayici: saglayici.success ? saglayici.data : 'demo',
        yetenek: pa?.yetenek ?? tekYetenek, kosuId: kosu?.id ?? null,
        sira: kosu === undefined ? null : this.#o.servis.kuyrukSirasi(kosu.id),
        durum: kosu?.status ?? 'bekliyor',
      };
    });
    return {
      tur: 'gorev', gorevId, kaynak: plan?.kaynak ?? kaynakVarsayilan, durum: gorev.status,
      ozet: plan === null ? null : redact(plan.ozet), adimlar, routerCagrisi,
    };
  }
}
