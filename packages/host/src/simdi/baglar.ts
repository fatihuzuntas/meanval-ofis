import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  ProcDurumSemasi, redact, type OfisYaml, type SimdiCalisani, type SimdiOturumu, type SimdiSureci, type SimdiUygulamasi,
} from '@ofis/contracts';
import type { PidKaydi } from '../orkestrasyon/surecKaydi.js';
import type { ProcSatiri } from './depo.js';
import { ataBul, surecAnahtari, type GozlenenSurec, type PortGozlemi, type PsGozlemi } from './surecler.js';

export interface SurecCercevesi {
  ps: PsGozlemi | null;
  psZamani: number | null;
  psEski: boolean;
  portlar: PortGozlemi | null;
  portZamani: number | null;
  portEski: boolean;
}
export interface ProjeKoku { id: string; kurumId: string; kok: string }

function surecKimligi(s: SimdiSureci): SimdiSureci {
  return { pid: s.pid, ppid: s.ppid, pgid: s.pgid, baslangic: s.baslangic };
}

function projeBul(kokler: readonly ProjeKoku[], cwd: string | undefined): ProjeKoku | undefined {
  if (!cwd || !isAbsolute(cwd)) return undefined;
  const dizin = resolve(cwd);
  return kokler.find(k => {
    const alt = relative(k.kok, dizin);
    return !isAbsolute(alt) && alt !== '..' && !alt.startsWith(`..${sep}`);
  });
}

function guvenliDizin(yol: string | undefined, proje: ProjeKoku | undefined): string | null {
  // Yapılandırılmış kökün kendisi gösterilir. Alt dizin ya da yabancı yoldaki sırlar taşınmaz.
  if (!yol || !proje || yol !== proje.kok || yol.length > 1000 || redact(yol) !== yol) return null;
  return yol;
}

export function kosuBaglari(ps: PsGozlemi | null, kayitlar: ReadonlyMap<string, PidKaydi>): Map<number, string> {
  if (!ps) return new Map();
  const sonuc = new Map<number, string>();
  for (const [runId, k] of kayitlar) {
    const s = ps.surecler.get(k.pid);
    if (s && s.pgid === k.pgid && s.baslangic === k.baslangicMs) sonuc.set(s.pid, runId);
  }
  return sonuc;
}

export function oturumlariBagla(g: SurecCercevesi, kokler: readonly ProjeKoku[], calisanlar: readonly SimdiCalisani[],
  sahipler: ReadonlyMap<number, string>): SimdiOturumu[] {
  if (!g.ps) return [];
  const { surecler, dizinler } = g.ps;
  const calisan = new Map(calisanlar.map(c => [c.runId, c]));
  const sonuc: SimdiOturumu[] = [];
  for (const s of surecler.values()) {
    const runId = sahipler.get(s.pid);
    const c = runId ? calisan.get(runId) : undefined;
    if (!runId && ataBul(s, surecler, ata => sahipler.get(ata.pid))) continue;
    const saglayici = c?.saglayici === 'demo' ? null : c?.saglayici ?? s.saglayici;
    if (saglayici === null || (runId && !c)) continue;
    // Paket sarmalayıcısı ile aynı sağlayıcının yerel ikilisi tek oturumdur.
    if (!runId && ataBul(s, surecler, ata => surecler.get(ata.pid)?.saglayici === saglayici ? true : undefined)) continue;
    const yol = dizinler.get(s.pid);
    const proje = projeBul(kokler, yol);
    sonuc.push({
      source: c ? 'kosu' : s.model ? 'argv-safe' : 'ps',
      confidence: c ? 'verified' : 'inferred', stale: g.psEski, observedAt: g.psZamani,
      kapsam: c ? 'ofis' : 'dis', runId: c?.runId ?? null, saglayici, surec: surecKimligi(s),
      cwd: guvenliDizin(yol, proje), projeId: c?.projeId ?? proje?.id ?? null,
      kurumId: c?.kurumId ?? proje?.kurumId ?? null, hesapId: c?.hesapId ?? null,
      model: c ? c.gercekModel : s.model, sessionId: c?.sessionId ?? null, durum: 'acik',
      eszamanliYazmaOlasiligi: !c && proje !== undefined && calisanlar.some(o => o.projeId === proje.id),
    });
  }
  return sonuc;
}

function portlariBirlestir(surecler: readonly SimdiSureci[], portlar: PortGozlemi | null): number[] {
  return [...new Set(surecler.flatMap(s => portlar?.get(surecAnahtari(s)) ?? []))].sort((a, b) => a - b);
}

function procUyeleri(p: ProcSatiri, tablo: ReadonlyMap<number, GozlenenSurec>): GozlenenSurec[] {
  if (p.pid_started_at === null || p.pid === null || p.pgid === null) return [];
  const lider = tablo.get(p.pid);
  if (!lider || lider.baslangic !== p.pid_started_at || lider.pgid !== p.pgid) return [];
  return [...tablo.values()].filter(s => (s.pgid === p.pgid && s.baslangic >= lider.baslangic) || ataBul(s, tablo, a => a.pid === lider.pid ? true : undefined));
}

export function uygulamalariBagla(g: SurecCercevesi, proc: readonly ProcSatiri[], kokler: readonly ProjeKoku[],
  sahipler: ReadonlyMap<number, string>, calisanlar: readonly SimdiCalisani[], veri: OfisYaml | null,
  simdi: number): SimdiUygulamasi[] {
  const tablo = g.ps?.surecler ?? new Map<number, GozlenenSurec>();
  const mesgul = new Set<number>();
  const sonuc: SimdiUygulamasi[] = [];
  const stale = g.psEski || g.portEski;
  for (const p of proc) {
    const uyeler = procUyeleri(p, tablo);
    const lider = uyeler.find(s => s.pid === p.pid);
    for (const u of uyeler) mesgul.add(u.pid);
    const d = ProcDurumSemasi.safeParse(p.status);
    sonuc.push({
      source: 'proc', confidence: uyeler.length ? 'verified' : 'unknown', observedAt: g.psZamani, stale,
      procId: p.id, projeId: p.project_id, kurumId: veri?.projeler?.[p.project_id]?.kurum ?? null, profilId: p.profile_id,
      baslatan: 'ofis', runId: null, surec: lider ? surecKimligi(lider) : null,
      surecler: uyeler.map(surecKimligi), durum: d.success ? d.data : null,
      actualPorts: portlariBirlestir(uyeler, g.portlar), portObservedAt: g.portZamani,
      portIliskisi: g.portlar && !g.portEski && !g.psEski && uyeler.length ? 'verified' : 'unknown',
      uptimeMs: uyeler.length && p.pid_started_at !== null ? Math.max(0, simdi - p.pid_started_at) : null,
    });
  }
  if (!g.ps || !g.portlar) return sonuc;
  const calisan = new Map(calisanlar.map(c => [c.runId, c]));
  for (const s of tablo.values()) {
    if (!s.webSureci || s.saglayici !== null || mesgul.has(s.pid)) continue;
    const actualPorts = g.portlar.get(surecAnahtari(s));
    if (!actualPorts?.length) continue;
    const runId = ataBul(s, tablo, a => sahipler.get(a.pid));
    const c = runId === undefined ? undefined : calisan.get(runId);
    if (runId !== undefined && !c) continue;
    const proje = projeBul(kokler, g.ps.dizinler.get(s.pid));
    if (!proje && !c) continue;
    sonuc.push({
      source: 'lsof', confidence: c ? 'verified' : 'inferred', observedAt: g.portZamani, stale,
      procId: null, projeId: c?.projeId ?? proje?.id ?? null, kurumId: c?.kurumId ?? proje?.kurumId ?? null, profilId: null,
      baslatan: c ? 'kosu' : 'dis', runId: c?.runId ?? null, surec: surecKimligi(s), surecler: [surecKimligi(s)],
      durum: null, actualPorts: [...actualPorts].sort((a, b) => a - b), portObservedAt: g.portZamani,
      portIliskisi: stale ? 'unknown' : 'verified', uptimeMs: Math.max(0, simdi - s.baslangic),
    });
  }
  return sonuc;
}
