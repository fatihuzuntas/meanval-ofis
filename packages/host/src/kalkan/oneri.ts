import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import {
  EylemKartiYukuSemasi, EylemOnerisiSemasi, redact, redactDerin,
  type EylemKartiYuku, type EylemOnerisi, type EylemSonucu,
} from '@ofis/contracts';
import { surecBaslat } from '../adapters/ortak/surecGrubu.js';
import type { Db } from '../db.js';
import type { DepoBekcisi } from '../git/bekci.js';
import { onayliPushYurut, PUSH_ONAY_DEGISTI, pushOnayiHazirla, type PushHedefi, type PushOnayi } from '../git/push.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OlayYazici } from '../olayYazici.js';
import { degerlendir, pushIcerir, type KalkanKarari } from './karar.js';
import { gercekYolKapsamDisi } from './yollar.js';

const BLOK = /^[ \t]*```ofis-oneri[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gm;
const BILESIK = /[;|&`\n]|\$\(/;
const PUSH_HEDEFI = /^([a-z\d][a-z\d._/-]{0,199}) +([a-z\d][a-z\d._/-]{0,199})$/i;
const KART_SINIRI = 20;
const KOMUT_SURESI_MS = 120_000;
const PUSH_ONAY_TURU = 'proposal_push_onay';

export function pushHedefi(hedef: string): PushHedefi | undefined {
  const [, uzak, dal] = PUSH_HEDEFI.exec(hedef) ?? [];
  return uzak && dal ? { uzak, dal } : undefined;
}

export function raporOnerileri(rapor: string): EylemOnerisi[] {
  const sonuc: EylemOnerisi[] = [];
  for (const eslesme of rapor.matchAll(BLOK)) {
    if (sonuc.length === KART_SINIRI) break;
    const ham = eslesme[1];
    if (ham === undefined || ham.length > 4096) continue;
    try {
      const veri: unknown = JSON.parse(ham);
      const oneri = EylemOnerisiSemasi.safeParse(veri);
      if (oneri.success) sonuc.push(oneri.data);
    } catch {
      // Bozuk blok kart açmaz.
    }
  }
  return sonuc;
}

export function reddenOneri(karar: KalkanKarari, komut?: unknown): EylemOnerisi {
  const neden = 'Kalkan reddetti: ' + karar.ozet.slice(0, 460);
  if (karar.tur === 'git.push' && typeof komut === 'string') {
    const hedef = /^git +push +(.+)$/.exec(komut.trim())?.[1];
    if (hedef && pushHedefi(hedef)) {
      return { tur: 'git.push', hedef, neden: 'Koşuda reddedilen git push.' };
    }
  }
  if (karar.tur !== 'git.push' && !karar.izinVerilemez && typeof komut === 'string' &&
      komut === redact(komut) && !/coolify/i.test(komut)) {
    const oneri = EylemOnerisiSemasi.safeParse({ tur: 'komut', komut, neden });
    if (oneri.success) return oneri.data;
  }
  return { tur: 'bilgi', neden };
}

function komutGuvenliMi(komut: string): boolean {
  const yasaklar = [
    ['--no', 'verify'].join('-'), ['dangerously', 'skip', 'permissions'].join('-'),
    ['bypass', 'Permissions'].join(''), ['dangerously', 'bypass', 'approvals', 'and', 'sandbox'].join('-'),
  ];
  return !pushIcerir(komut) && komut === redact(komut) && !yasaklar.some(yasak => komut.includes(yasak));
}

function komutKapsamdaMi(komut: string, cwd: string): boolean {
  const arac = { ad: 'Bash', girdi: { command: komut } };
  const kapsam = { cwd, ekDizinler: [], kalkan: true, erisim: 'tam' } as const;
  const karar = degerlendir(arac, kapsam);
  return !karar?.izinVerilemez && !gercekYolKapsamDisi(arac, kapsam);
}

function temizOneri(oneri: EylemOnerisi, cwd: string): EylemOnerisi {
  const ayiklanan = redactDerin(oneri);
  if (oneri.tur === 'git.push' && (!pushHedefi(oneri.hedef) || redact(oneri.hedef) !== oneri.hedef) ||
      oneri.tur === 'deploy' && redact(oneri.hedef) !== oneri.hedef ||
      oneri.tur === 'komut' && (!komutGuvenliMi(oneri.komut) || !komutKapsamdaMi(oneri.komut, cwd))) {
    return { tur: 'bilgi', neden: 'Yürütülebilir öneri doğrulanamadı.' };
  }
  return EylemOnerisiSemasi.parse(ayiklanan);
}

export interface OneriKosu {
  cwd: string;
  task_id: string;
  project_id: string | null;
  provider: string;
  status: string;
}
export function kosuGetir(db: Db, runId: string): OneriKosu | undefined {
  return db.get<OneriKosu>(`
    SELECT run.cwd, run.provider, run.status, step.task_id, step.project_id
    FROM run JOIN step ON step.id = run.step_id WHERE run.id = ?
  `, runId);
}

interface OneriSatiri {
  id: string;
  run_id: string;
  task_id: string;
  project_id: string | null;
  status: string;
  payload_json: string;
}

export interface OneriSecenekleri {
  db: Db;
  yazici: OlayYazici;
  bekci?: DepoBekcisi;
  panelUrl?: (hedef: string, projeId: string | null) => string | undefined;
  saat?: () => number;
  kuyruguUyandir?: () => void;
}

const EYLEM_DEPOLARI = new WeakMap<Db, Set<string>>();

export function eylemDepoyuTutuyor(db: Db, cwd: string): boolean {
  return EYLEM_DEPOLARI.get(db)?.has(cwd) ?? false;
}

/** Depoyu tutan başka yazar (gömülü terminal yuvası, terminal/yuva.ts): onaylı eylem orada yürümez. */
const DIS_TUTUCULAR = new WeakMap<Db, (cwd: string) => boolean>();

export function depoTutucuBagla(db: Db, tutuyor: (cwd: string) => boolean): void {
  DIS_TUTUCULAR.set(db, tutuyor);
}

export class OneriServisi {
  readonly #saat: () => number;
  readonly #calisanlar = new Map<string, Promise<EylemSonucu>>();
  readonly #depolar: Set<string>;
  readonly #kosuDepolari = new Map<string, string>();
  #kapali = false;

  constructor(private readonly s: OneriSecenekleri) {
    this.#saat = s.saat ?? Date.now;
    this.#depolar = EYLEM_DEPOLARI.get(s.db) ?? new Set<string>();
    EYLEM_DEPOLARI.set(s.db, this.#depolar);
  }

  kosuBasladi(runId: string, cwd: string): void {
    const depo = realpathSync(cwd);
    if (this.#depolar.has(depo)) throw new IpcHatasi('depo_mesgul', 'Bu klasörde onaylı eylem sürüyor');
    this.#kosuDepolari.set(runId, depo);
  }

  kosuBitti(runId: string): void {
    this.#kosuDepolari.delete(runId);
  }

  async ekle(runId: string, oneriler: readonly EylemOnerisi[]): Promise<void> {
    const kosu = kosuGetir(this.s.db, runId);
    if (this.#kapali || !kosu || oneriler.length === 0) return;
    const goruldu = new Set<string>();
    const satirlar = this.s.db.all<{ payload_json: string; result: string | null }>(
      'SELECT payload_json, result FROM proposal WHERE run_id = ?', runId);
    for (const satir of satirlar) {
      if (satir.result?.includes(PUSH_ONAY_DEGISTI)) continue;
      try {
        goruldu.add(this.#anahtar(kartOku(satir.payload_json).oneri));
      } catch {
        // Eski kart biçimi yeni kartların yazımını engellemez.
      }
    }
    let kartSayisi = satirlar.length;
    for (const ham of oneriler) {
      if (kartSayisi >= KART_SINIRI || this.#kapali) break;
      const oneri = temizOneri(ham, kosu.cwd);
      const anahtar = this.#anahtar(oneri);
      if (goruldu.has(anahtar)) continue;
      goruldu.add(anahtar);
      const kart: EylemKartiYuku = {
        oneri: oneri.tur === 'komut' ? { ...oneri, neden: oneri.neden.slice(0, 460) + ' Süre sınırı 120 saniye.' } : oneri,
        bilesik: oneri.tur === 'komut' && BILESIK.test(oneri.komut),
      };
      let pushOnayi: PushOnayi | undefined;
      if (oneri.tur === 'git.push') {
        const hedef = pushHedefi(oneri.hedef);
        if (!hedef) continue;
        try {
          const hazir = await pushOnayiHazirla(kosu.cwd, hedef, this.s.bekci);
          const push = hazir.kart;
          pushOnayi = hazir.onay;
          kart.push = {
            ...push, nedenler: push.nedenler.map(n => redact(n)), uyarilar: push.uyarilar.map(u => redact(u)),
            atifli: push.atifli.map(a => ({
              sha: a.sha, bulgular: a.bulgular.map(b => ({ ...b, eslesme: redact(b.eslesme) })),
            })),
          };
        } catch {
          kart.push = { ...hedef, izin: false, commitSayisi: 0, atifli: [], uyarilar: [], nedenler: ['Git ön denetimi tamamlanamadı'] };
        }
      }
      if (this.#kapali) return;
      kartSayisi += 1;
      const eylemId = randomUUID();
      this.s.yazici.onayYaz({
        type: 'eylem.onerildi', ts: this.#saat(), runId, gorevId: kosu.task_id, eylemId, tur: oneri.tur,
        ...(kosu.project_id ? { projeId: kosu.project_id } : {}), durum: 'acik', kart,
      }, db => {
        db.run(`INSERT INTO proposal (id, task_id, run_id, kind, project_id, payload_json, status)
          VALUES (?, ?, ?, ?, ?, ?, 'acik')`, eylemId, kosu.task_id, runId, oneri.tur, kosu.project_id, JSON.stringify(kart));
        if (pushOnayi) {
          db.run('INSERT INTO env_snapshot (kind, target, observed_at, data_json) VALUES (?, ?, ?, ?)',
            PUSH_ONAY_TURU, eylemId, this.#saat(), JSON.stringify(pushOnayi));
        }
      });
    }
  }

  reddet(eylemId: string): EylemSonucu {
    const satir = this.#acikSatir(eylemId);
    return this.#bitir(satir, { eylemId, durum: 'reddedildi' }, 'acik');
  }

  yurut(eylemId: string): Promise<EylemSonucu> {
    const satir = this.#acikSatir(eylemId);
    const kart = kartOku(satir.payload_json);
    const kosu = kosuGetir(this.s.db, satir.run_id);
    if (!kosu) throw new IpcHatasi('kosu_yok', 'Önerinin koşusu bulunamadı');
    const yazan = kart.oneri.tur === 'git.push' || kart.oneri.tur === 'komut';
    const cwd = yazan ? realpathSync(kosu.cwd) : kosu.cwd;
    if (yazan) {
      if (this.#depolar.has(cwd) || [...this.#kosuDepolari.values()].includes(cwd) || DIS_TUTUCULAR.get(this.s.db)?.(cwd) === true) {
        throw new IpcHatasi('depo_mesgul', 'Bu klasörde koşu veya onaylı eylem sürüyor');
      }
      this.s.bekci?.dogrula(cwd);
      if (this.s.db.get(`SELECT 1 FROM run WHERE cwd IN (?, ?) AND status IN ('basliyor','calisiyor','onay_bekliyor')`, kosu.cwd, cwd)) {
        throw new IpcHatasi('depo_mesgul', 'Bu klasörde ajan koşusu sürüyor');
      }
    }
    // Yürütme başladıktan sonra çökme olursa aynı eylem ikinci kez başlatılmaz.
    const alindi = this.s.db.run(`UPDATE proposal SET status = 'hata', result = ?, decided_at = ?
      WHERE id = ? AND status = 'acik'`, 'Yürütmenin sonucu henüz bilinmiyor.', this.#saat(), eylemId);
    if (!alindi.changes) throw new IpcHatasi('eylem_kapali', 'Öneri daha önce yanıtlandı');
    if (yazan) this.#depolar.add(cwd);
    const calisma = this.#yurut(kart, satir, cwd).then(
      async sonuc => {
        this.#bitir(satir, sonuc, 'hata');
        if (sonuc.durum === 'hata' && sonuc.cikti === PUSH_ONAY_DEGISTI) await this.ekle(satir.run_id, [kart.oneri]);
        return sonuc;
      },
      () => this.#bitir(satir, { eylemId, durum: 'hata', cikti: 'Eylem yürütülemedi.' }, 'hata'),
    ).finally(() => {
      this.#calisanlar.delete(eylemId);
      if (yazan) {
        this.#depolar.delete(cwd);
        this.s.kuyruguUyandir?.();
      }
    });
    this.#calisanlar.set(eylemId, calisma);
    return calisma;
  }

  async kapat(): Promise<void> {
    this.#kapali = true;
    await Promise.allSettled(this.#calisanlar.values());
  }

  #anahtar(o: EylemOnerisi): string {
    if (o.tur === 'git.push' || o.tur === 'deploy') return o.tur + ':' + o.hedef;
    return o.tur === 'komut' ? o.tur + ':' + o.komut : o.tur + ':' + o.neden;
  }

  #acikSatir(id: string): OneriSatiri {
    if (this.#kapali) throw new IpcHatasi('eylem_kapali', 'Öneri servisi kapanıyor');
    const satir = this.s.db.get<OneriSatiri>('SELECT * FROM proposal WHERE id = ?', id);
    if (!satir) throw new IpcHatasi('eylem_yok', 'Öneri bulunamadı');
    if (satir.status !== 'acik') throw new IpcHatasi('eylem_kapali', 'Öneri daha önce yanıtlandı');
    return satir;
  }

  #bitir(s: OneriSatiri, sonuc: EylemSonucu, onceki: 'acik' | 'hata'): EylemSonucu {
    const ts = this.#saat();
    this.s.yazici.onayYaz({
      type: `eylem.${sonuc.durum}`, ts, runId: s.run_id, gorevId: s.task_id,
      eylemId: sonuc.eylemId, durum: sonuc.durum,
    }, db => {
      const yazilan = db.run('UPDATE proposal SET status = ?, result = ?, decided_at = ? WHERE id = ? AND status = ?',
        sonuc.durum, JSON.stringify(sonuc), ts, s.id, onceki);
      if (!yazilan.changes) throw new IpcHatasi('eylem_kapali', 'Öneri daha önce yanıtlandı');
      db.run('DELETE FROM env_snapshot WHERE kind = ? AND target = ?', PUSH_ONAY_TURU, s.id);
    });
    return sonuc;
  }

  async #yurut(kart: EylemKartiYuku, s: OneriSatiri, cwd: string): Promise<EylemSonucu> {
    const eylemId = s.id;
    const o = kart.oneri;
    if (o.tur === 'bilgi') return { eylemId, durum: 'yurutuldu' };
    if (o.tur === 'deploy') {
      const url = this.s.panelUrl?.(o.hedef, s.project_id);
      const adres = url ? new URL(url) : undefined;
      if (!adres || adres.protocol !== 'https:' || adres.username || adres.password || redact(adres.href) !== adres.href) {
        return { eylemId, durum: 'hata', cikti: 'Onaylı Coolify panel adresi bulunamadı.' };
      }
      return { eylemId, durum: 'yurutuldu', panelUrl: adres.href };
    }
    if (o.tur === 'git.push') {
      const hedef = pushHedefi(o.hedef);
      if (!hedef || kart.push?.izin !== true) return { eylemId, durum: 'hata', cikti: 'Git ön denetimi push izni vermedi.' };
      const kayit = this.s.db.get<{ data_json: string }>(
        'SELECT data_json FROM env_snapshot WHERE kind = ? AND target = ?', PUSH_ONAY_TURU, eylemId);
      const onay = kayit && pushOnayiOku(kayit.data_json);
      if (!onay) return { eylemId, durum: 'hata', cikti: PUSH_ONAY_DEGISTI };
      const sonuc = await onayliPushYurut(cwd, hedef, { onay, ...(this.s.bekci ? { bekci: this.s.bekci } : {}) });
      return { eylemId, durum: sonuc.ok ? 'yurutuldu' : 'hata', cikti: redact(sonuc.ok ? sonuc.cikti : sonuc.neden).slice(0, 8000) };
    }
    if (!komutGuvenliMi(o.komut) || !komutKapsamdaMi(o.komut, cwd)) throw new Error('Komut doğrulanamadı');
    let cikti = '';
    const sonuc = await surecBaslat({
      bin: '/bin/sh', args: ['-c', o.komut], cwd, stdin: '', zamanAsimiMs: KOMUT_SURESI_MS,
      onSatir(satir) { cikti = (cikti + satir + '\n').slice(-8000); },
    }).bitti;
    return {
      eylemId, durum: sonuc.kod === 0 && sonuc.neden === 'cikti' ? 'yurutuldu' : 'hata',
      cikti: redact((sonuc.neden === 'zamanAsimi' ? 'Eylem 120 saniye sınırında durduruldu.\n' : '') +
        cikti + sonuc.stderrSon + (sonuc.hata ?? '')).slice(0, 8000),
    };
  }
}

function kartOku(json: string): EylemKartiYuku {
  return EylemKartiYukuSemasi.parse(JSON.parse(json));
}

function pushOnayiOku(json: string): PushOnayi | undefined {
  const o: unknown = JSON.parse(json);
  if (typeof o === 'object' && o !== null && 'sha' in o && 'ref' in o && 'adresOzeti' in o &&
      typeof o.sha === 'string' && typeof o.ref === 'string' && typeof o.adresOzeti === 'string') {
    return { sha: o.sha, ref: o.ref, adresOzeti: o.adresOzeti };
  }
}
