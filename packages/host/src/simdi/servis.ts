import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type {
  OfisYaml, SimdiDurumParams, SimdiDurumSonucu, SimdiOturumu, SimdiSureci, SimdiSurecKaynagi,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import type { OlayYazici } from '../olayYazici.js';
import { pidKaydiOku, type PidKaydi } from '../orkestrasyon/surecKaydi.js';
import type { M5BildirimBaglami } from '../ortamlar/coolify/saglik.js';
import type { OrtamlarServisi } from '../ortamlar/coolify/servis.js';
import { varsayilanCalistirici, type KomutCalistirici } from '../surec/gozlem.js';
import { kosuBaglari, oturumlariBagla, uygulamalariBagla, type ProjeKoku, type SurecCercevesi } from './baglar.js';
import { SimdiIsBildirimleri } from './bildirim.js';
import { eslesenUygulamalar } from './coolifyEsleme.js';
import { bekleyenOnaySayisi, calisanlariOku, kosuPidleriniOku, kotalariOku, kurumKullanimiOku, proclariOku } from './depo.js';
import { kaynakTopla, kaynaklariGozle, type KaynakGozlemi } from './kaynak.js';
import { ataBul, portlariGozle, surecAnahtari, surecleriGozle } from './surecler.js';

const PORT_MS = 10_000;
const HATA_MAX_MS = 300_000;
/** `now.updated` imzasında yok sayılan, her gözlemde değişen alanlar (canlı tur bulgu 16). */
const OYNAK_ALANLAR: ReadonlySet<string> = new Set(['observedAt', 'portObservedAt', 'uptimeMs', 'eventCursor', 'kaynak']);

export interface SimdiSecenekleri {
  db: Db;
  etkin: () => OfisYaml | null;
  kosularDizini: string;
  ortamlar?: Pick<OrtamlarServisi, 'coolifyDurumu' | 'tik'>;
  yazici?: Pick<OlayYazici, 'yaz'>;
  bildirim?: M5BildirimBaglami;
  saat?: () => number;
  calistir?: KomutCalistirici;
  uid?: number;
  projeYolu?: (id: string, yol: string) => string;
  pidOku?: (runId: string) => Promise<PidKaydi | null>;
}

function yerelYol(yol: string): string {
  return resolve(yol === '~' ? homedir() : yol.startsWith('~/') ? join(homedir(), yol.slice(2)) : yol);
}

export function simdiServisiKur(s: SimdiSecenekleri): SimdiServisi {
  return new SimdiServisi(s);
}

export class SimdiServisi {
  readonly #saat: () => number;
  readonly #calistir: KomutCalistirici;
  readonly #uid: number;
  readonly #bildirim: SimdiIsBildirimleri | undefined;
  readonly #pidOku: (id: string) => Promise<PidKaydi | null>;
  readonly #g: SurecCercevesi = { ps: null, psZamani: null, psEski: false, portlar: null, portZamani: null, portEski: false };
  #pidKayitlari = new Map<string, PidKaydi>();
  #sonPsDeneme: number | null = null;
  #sonPortDeneme: number | null = null;
  #psHata = 0;
  #portHata = 0;
  #yerel: Promise<boolean> | undefined;
  #tik: Promise<boolean> | undefined;
  #sonlanan: SimdiOturumu[] = [];
  #ziyaretciler = new Map<string, { saglayici: string; projeId: string | null }>();
  #kaynak: KaynakGozlemi | null = null;
  #kaynakZamani: number | null = null;
  #sonImza: string | null = null;
  /** Gömülü terminal PTY'lerinin PID'leri: bunlar ve alt süreçleri ziyaretçi sayılmaz. */
  #terminalPidleri: () => ReadonlySet<number> = () => new Set();

  constructor(private readonly s: SimdiSecenekleri) {
    this.#saat = s.saat ?? Date.now;
    this.#calistir = s.calistir ?? varsayilanCalistirici();
    this.#uid = s.uid ?? process.getuid?.() ?? -1;
    this.#pidOku = s.pidOku ?? (id => pidKaydiOku(s.kosularDizini, id));
    if (s.bildirim) this.#bildirim = new SimdiIsBildirimleri(s.db, s.bildirim);
  }

  #kokler(veri: OfisYaml | null): ProjeKoku[] {
    return Object.entries(veri?.projeler ?? {}).flatMap(([id, p]) => p.yol
      ? [{ id, kurumId: p.kurum, kok: this.s.projeYolu?.(id, p.yol) ?? yerelYol(p.yol) }] : [])
      .sort((a, b) => b.kok.length - a.kok.length);
  }

  #psAraligi(gorunur: boolean, veri: OfisYaml | null): number {
    return (gorunur ? veri?.simdi?.psGorunurSn ?? 5 : veri?.simdi?.psArkaPlanSn ?? 30) * 1000;
  }

  async #yereliTopla(gorunur: boolean): Promise<boolean> {
    const simdi = this.#saat();
    const veri = this.s.etkin();
    const aralik = this.#psAraligi(gorunur, veri);
    const g = this.#g;
    const psGerekli = this.#sonPsDeneme === null
      || simdi - this.#sonPsDeneme >= Math.min(Math.max(aralik, HATA_MAX_MS), aralik * 2 ** this.#psHata);
    if (psGerekli) {
      this.#sonPsDeneme = simdi;
      const pidler = kosuPidleriniOku(this.s.db);
      const [ps, kayitlar] = await Promise.all([
        surecleriGozle(this.#calistir, this.#uid).catch(() => null),
        Promise.all(pidler.map(async ({ id, pid, pgid }) => {
          if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) return null;
          const k = await this.#pidOku(id).catch(() => null);
          return k?.pid === pid && (pgid === null || k.pgid === pgid) ? [id, k] as const : null;
        })),
      ]);
      if (ps) {
        const onceki = g.ps === null ? [] : oturumlariBagla(g, this.#kokler(veri), [], kosuBaglari(g.ps, this.#pidKayitlari));
        this.#sonlanan = onceki.filter(o => {
          const yeni = ps.surecler.get(o.surec.pid);
          return !yeni || surecAnahtari(yeni) !== surecAnahtari(o.surec);
        }).map(o => ({ ...o, durum: 'sona_erdi', observedAt: this.#saat(), stale: false, eszamanliYazmaOlasiligi: false }));
        g.ps = ps;
        g.psZamani = this.#saat();
        this.#pidKayitlari = new Map(kayitlar.flatMap(k => k === null ? [] : [k]));
        this.#ziyaretcileriGuncelle(veri);
      }
      g.psEski = ps === null;
      this.#psHata = ps === null ? Math.min(6, this.#psHata + 1) : 0;
      if (ps) await this.#kaynakTopla(veri, simdi);
    }
    const surecler = g.ps?.surecler;
    const portGerekli = surecler !== undefined && !g.psEski && (this.#sonPortDeneme === null
      || simdi - this.#sonPortDeneme >= Math.min(HATA_MAX_MS, PORT_MS * 2 ** this.#portHata));
    if (surecler && portGerekli) {
      this.#sonPortDeneme = simdi;
      const portlar = await portlariGozle(this.#calistir, this.#uid, surecler).catch(() => null);
      if (portlar) {
        g.portlar = portlar;
        g.portZamani = this.#saat();
      }
      g.portEski = portlar === null;
      this.#portHata = portlar === null ? Math.min(6, this.#portHata + 1) : 0;
    }
    return psGerekli || portGerekli;
  }

  /** M13 CPU/bellek: yalnız ofis ÇALIŞTIR grupları ve tanınan (ofis/dış) CLI süreçleri ölçülür. */
  async #kaynakTopla(veri: OfisYaml | null, simdi: number): Promise<void> {
    const g = this.#g;
    if (g.ps === null) return;
    const kokler = this.#kokler(veri);
    const sahipler = kosuBaglari(g.ps, this.#pidKayitlari);
    const calisanlar = calisanlariOku(this.s.db, veri);
    const hedef = [
      ...uygulamalariBagla({ ...g, portlar: null }, proclariOku(this.s.db), kokler, sahipler, calisanlar, veri, simdi)
        .flatMap(a => a.surecler),
      ...oturumlariBagla(g, kokler, calisanlar, sahipler).map(o => o.surec),
    ];
    this.#kaynak = hedef.length === 0 ? new Map() : await kaynaklariGozle(this.#calistir, hedef).catch(() => null);
    this.#kaynakZamani = this.#kaynak === null ? null : this.#saat();
  }

  /**
   * M7 ziyaretçi (plan §20.5): ofis dışında açılmış claude/codex/agy CLI süreci görülünce
   * `ziyaretci.geldi`, kapanınca `ziyaretci.gitti`. Yük yalnız sağlayıcı ve (eşleşirse) proje; PID/argv/klasör yok.
   */
  #ziyaretcileriGuncelle(veri: OfisYaml | null): void {
    const g = this.#g;
    if (g.ps === null || this.s.yazici === undefined) return;
    const ps = g.ps;
    const terminal = this.#terminalPidleri();
    const gomulu = (pid: number): boolean => {
      const s = ps.surecler.get(pid);
      return terminal.has(pid) || (s !== undefined && ataBul(s, ps.surecler, a => terminal.has(a.pid) ? true : undefined) === true);
    };
    const disarida = oturumlariBagla(g, this.#kokler(veri), [], kosuBaglari(g.ps, this.#pidKayitlari))
      .filter(o => o.kapsam === 'dis' && o.durum === 'acik' && !gomulu(o.surec.pid));
    const simdi = this.#saat();
    const yeni = new Map(disarida.map(o => [surecAnahtari(o.surec), { saglayici: o.saglayici, projeId: o.projeId }] as const));
    const yaz = (type: 'ziyaretci.geldi' | 'ziyaretci.gitti', z: { saglayici: string; projeId: string | null }): void => {
      try {
        this.s.yazici?.yaz({ type, ts: simdi, saglayici: z.saglayici, ...(z.projeId === null ? {} : { projeId: z.projeId }) });
      } catch {
        // Olay yazılamazsa gözlem sürer.
      }
    };
    for (const [anahtar, z] of this.#ziyaretciler) if (!yeni.has(anahtar)) yaz('ziyaretci.gitti', z);
    for (const [anahtar, z] of yeni) if (!this.#ziyaretciler.has(anahtar)) yaz('ziyaretci.geldi', z);
    this.#ziyaretciler = yeni;
  }

  /** Gömülü terminal PID kaynağını bağlar (baslat/terminal.ts). */
  terminalPidleriBagla(kaynak: () => ReadonlySet<number>): void {
    this.#terminalPidleri = kaynak;
  }

  gozle(gorunur = false): Promise<boolean> {
    this.#yerel ??= this.#yereliTopla(gorunur).finally(() => { this.#yerel = undefined; });
    return this.#yerel;
  }

  /** Zamanlayıcı ve görünürlük değişimi aynı tiki paylaşır. */
  tik(gorunur = false): Promise<boolean> {
    this.#tik ??= Promise.all([this.gozle(gorunur), this.s.ortamlar?.tik() ?? false])
      .then(([yerel, ortam]) => {
        const simdi = this.#saat();
        this.#bildirim?.tik(simdi);
        const yazici = this.s.yazici;
        if (yazici !== undefined && (yerel || ortam) && this.#degisti()) yazici.yaz({ type: 'now.updated', ts: simdi });
        return yerel || ortam;
      })
      .finally(() => { this.#tik = undefined; });
    return this.#tik;
  }

  /**
   * Boş ofiste her tik olay tablosuna satır yazmasın: görünür durum (zaman ve CPU/bellek hariç) önceki
   * yayından farklı değilse `now.updated` yazılmaz. Şu An paneli görünürken zaten kendi aralığıyla yeniler.
   */
  #degisti(): boolean {
    let imza: string;
    try {
      imza = JSON.stringify(this.durum(), (anahtar, deger: unknown) => (OYNAK_ALANLAR.has(anahtar) ? undefined : deger));
    } catch {
      return true;
    }
    if (imza === this.#sonImza) return false;
    this.#sonImza = imza;
    return true;
  }

  /** Ölçüm varsa `kaynak` eklenir; eski gözlem (ps eski) kaynak taşımaz. */
  #kaynakli<T extends { kaynak?: SimdiSurecKaynagi | null | undefined }>(r: T, surecler: readonly SimdiSureci[]): T {
    const k = this.#g.psEski ? null : kaynakTopla(surecler, this.#kaynak, this.#kaynakZamani);
    return k === null ? r : { ...r, kaynak: k };
  }

  durum(f: SimdiDurumParams = {}): SimdiDurumSonucu {
    const simdi = this.#saat();
    const veri = this.s.etkin();
    const kurumId = f.kurumId ?? (f.projeId ? veri?.projeler?.[f.projeId]?.kurum : undefined);
    const kokler = this.#kokler(veri);
    const g = {
      ...this.#g, psEski: this.#g.psEski || (this.#g.psZamani !== null
        && simdi - this.#g.psZamani > this.#psAraligi(false, veri) * 2),
      portEski: this.#g.portEski || (this.#g.portZamani !== null && simdi - this.#g.portZamani > PORT_MS * 2),
    };
    const calisanlar = calisanlariOku(this.s.db, veri);
    const aktif = new Set(kosuPidleriniOku(this.s.db).map(k => k.id));
    const sahipler = kosuBaglari(g.ps, new Map([...this.#pidKayitlari].filter(([id]) => aktif.has(id))));
    for (const [pid, runId] of sahipler) {
      const s = g.ps?.surecler.get(pid);
      const c = calisanlar.find(k => k.runId === runId);
      if (g.ps && s && c) c.ustRunId = ataBul(s, g.ps.surecler, a => sahipler.get(a.pid)) ?? null;
    }
    const eslesir = (r: { kurumId: string | null; projeId: string | null }): boolean =>
      (kurumId === undefined || r.kurumId === kurumId) && (f.projeId === undefined || r.projeId === f.projeId);
    const employees = calisanlar.filter(c => eslesir(c) && (f.calisanId === undefined || c.calisanId === f.calisanId));
    const runIdleri = new Set(employees.map(c => c.runId));
    const calisanaAit = (r: { runId: string | null }): boolean =>
      f.calisanId === undefined || (r.runId !== null && runIdleri.has(r.runId));
    let hesaplar: Set<string> | null = null;
    if (kurumId !== undefined || f.projeId !== undefined || f.calisanId !== undefined) {
      hesaplar = new Set(employees.flatMap(c => c.hesapId === null ? [] : [c.hesapId]));
      if (f.calisanId !== undefined) {
        for (const c of veri?.calisanlar ?? []) if (c.id === f.calisanId) hesaplar.add(c.hesap);
      } else {
        for (const [id, p] of Object.entries(veri?.projeler ?? {})) {
          if (p.sorumlu && eslesir({ kurumId: p.kurum, projeId: id })) hesaplar.add(p.sorumlu.hesap);
        }
      }
    }
    const projeCoolify = f.projeId === undefined ? undefined : veri?.projeler?.[f.projeId]?.canli?.coolify;
    const paneller = this.s.ortamlar?.coolifyDurumu(kurumId) ?? [];
    const deployments = f.projeId === undefined ? paneller : paneller.filter(p => p.panelId === projeCoolify?.panel).map(p => ({
      ...p, uygulamalar: eslesenUygulamalar(p, projeCoolify),
    }));
    return {
      observedAt: simdi, eventCursor: this.s.db.get<{ id: number }>('SELECT COALESCE(MAX(id), 0) AS id FROM event')?.id ?? 0,
      employees,
      sessions: [...oturumlariBagla(g, kokler, calisanlar, sahipler), ...this.#sonlanan]
        .filter(r => eslesir(r) && calisanaAit(r)).map(o => this.#kaynakli(o, o.durum === 'acik' ? [o.surec] : [])),
      applications: uygulamalariBagla(g, proclariOku(this.s.db), kokler, sahipler, calisanlar, veri, simdi)
        .filter(r => eslesir(r) && calisanaAit(r)).map(a => this.#kaynakli(a, a.source === 'proc' ? a.surecler : [])),
      deployments, quotas: kotalariOku(this.s.db, veri, simdi, hesaplar),
      bekleyenOnay: bekleyenOnaySayisi(this.s.db, f), kurumKullanimi: kurumKullanimiOku(this.s.db, kurumId),
    };
  }
}
