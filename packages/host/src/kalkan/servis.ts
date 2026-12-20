import { redact, type EylemOnerisi, type KosuSonucu, type KosuTanimi } from '@ofis/contracts';
import { KancaOnayKapisi, OTOMATIK_ONAY_PENCERESI_MS, type KancaOnayKarti } from '../git/kancaOnay.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { DisEylemTuru } from './desenler.js';
import { kosuGetir, OneriServisi, pushHedefi, raporOnerileri, reddenOneri, type OneriSecenekleri } from './oneri.js';
import type { KalkanKarari } from './karar.js';
import { kabukParcalari } from './kabuk.js';
import { disRetler, disRetOnerisi, KARTLI_TASIYICILAR } from './disRet.js';

type OnayDurumu = 'izin' | 'ret' | 'expired';
type BekleyenOnay = {
  runId: string;
  gorevId: string;
  kaynak: 'claude' | 'git';
  tamamla: (durum: OnayDurumu) => void;
};

export interface KalkanServisiSecenekleri extends OneriSecenekleri {
  kayitModuAcik?: () => boolean;
}

class KalkanServisi {
  readonly oneriler: OneriServisi;
  readonly gitKapisi: KancaOnayKapisi;
  readonly #saat: () => number;
  readonly #bekleyenler = new Map<string, BekleyenOnay>();
  readonly #retler = new Map<string, EylemOnerisi[]>();
  readonly #gitIzinleri = new Map<string, { hedef: string | null; ts: number }>();
  #kapali = false;

  constructor(private readonly s: KalkanServisiSecenekleri) {
    this.#saat = s.saat ?? Date.now;
    this.oneriler = new OneriServisi(s);
    this.gitKapisi = new KancaOnayKapisi({
      saat: this.#saat,
      kartAc: kart => this.#gitKartiAc(kart),
      kartKapandi: (kart, neden) => {
        if (neden === 'baglanti_koptu') this.#gitRet(kart);
        this.#bitirOnay(kart.onayId, 'expired');
      },
    });
  }

  claudeOnayAc(t: KosuTanimi, id: string, karar: KalkanKarari, komut: unknown, coz: (izin: boolean) => void): void {
    this.#onayAc(t.runId, id, karar.tur, karar.ozet, 'claude', durum => {
      if (durum === 'izin' && karar.tur === 'git.push' && typeof komut === 'string' &&
          !/[;|&`\n$()<>]/.test(komut)) {
        const [sozler] = kabukParcalari(komut);
        const [git, push, ...args] = sozler ?? [];
        if (git === 'git' && push === 'push') {
          const hedef = pushHedefi(args.filter(a => a !== '-u' && a !== '--set-upstream').join(' '));
          if (hedef || args.length === 0) {
            this.#gitIzinleri.set(t.runId, { hedef: hedef ? hedef.uzak + ' ' + hedef.dal : null, ts: this.#saat() });
          }
        }
      }
      coz(durum === 'izin');
    });
  }

  claudeOnayKapat(id: string): void {
    this.#bitirOnay(id, 'expired');
  }

  ret(t: KosuTanimi, karar: KalkanKarari, komut?: unknown): void {
    if (t.kalkan && !this.#kapali) this.#retEkle(t.runId, reddenOneri(karar, komut));
  }

  onayCoz(onayId: string, izin: boolean): { onayId: string; durum: OnayDurumu } {
    if (!this.#bekleyenler.has(onayId)) throw new IpcHatasi('onay_kapali', 'Bekleyen onay bulunamadı');
    if (izin && this.s.kayitModuAcik?.()) throw new IpcHatasi('kayit_modu', 'Eylem ayrıntıları kayıt modunda gizli');
    const durum = izin ? 'izin' : 'ret';
    this.#bitirOnay(onayId, durum);
    return { onayId, durum };
  }

  eylemYurut(eylemId: string) {
    if (this.s.kayitModuAcik?.()) throw new IpcHatasi('kayit_modu', 'Eylem ayrıntıları kayıt modunda gizli');
    return this.oneriler.yurut(eylemId);
  }

  async kosuBitti(t: KosuTanimi, sonuc: KosuSonucu): Promise<void> {
    this.gitKapisi.kosuBitti(t.runId);
    this.#gitIzinleri.delete(t.runId);
    for (const [id, b] of this.#bekleyenler) if (b.runId === t.runId) this.#bitirOnay(id, 'expired');
    const retler = this.#retler.get(t.runId) ?? [];
    this.#retler.delete(t.runId);
    if (t.erisim === 'aracsiz' || sonuc.durum === 'iptal' || this.#kapali) return;
    // agy/Codex'in reddettiği dış eylem (push, deploy, yayın) kalkandan bağımsız karta dönüşür (§7.5).
    const disKartlar = await this.#disRetKartlari(t, sonuc);
    if (!t.kalkan) {
      if (disKartlar.length > 0) await this.oneriler.ekle(t.runId, disKartlar);
      return;
    }
    const rapor = raporOnerileri(sonuc.rapor);
    if (rapor.length === 0 && retler.length === 0 && disKartlar.length === 0 && sonuc.reddedilenler.length !== 0) {
      // Taşıyıcının özeti eksik olabilir; komut olarak yürütülmez.
      retler.push({ tur: 'bilgi', neden: 'Sağlayıcı bir araç çağrısını reddetti.' });
    }
    await this.oneriler.ekle(t.runId, [...retler, ...disKartlar, ...rapor]);
  }

  async #disRetKartlari(t: KosuTanimi, sonuc: KosuSonucu): Promise<EylemOnerisi[]> {
    const saglayici = kosuGetir(this.s.db, t.runId)?.provider;
    if (saglayici === undefined || !KARTLI_TASIYICILAR.has(saglayici)) return [];
    const kartlar: EylemOnerisi[] = [];
    for (const d of disRetler(sonuc.reddedilenler, t.cwd).slice(0, 20)) kartlar.push(await disRetOnerisi(d, t.cwd));
    return kartlar;
  }

  async kapat(): Promise<void> {
    this.#kapali = true;
    this.gitKapisi.kapat();
    for (const id of this.#bekleyenler.keys()) this.#bitirOnay(id, 'expired');
    this.#retler.clear();
    this.#gitIzinleri.clear();
    await this.oneriler.kapat();
  }

  #onayAc(runId: string, onayId: string, tur: DisEylemTuru, hamOzet: string, kaynak: BekleyenOnay['kaynak'],
    tamamla: BekleyenOnay['tamamla']): void {
    const kosu = kosuGetir(this.s.db, runId);
    if (this.#kapali || !kosu || !['basliyor', 'calisiyor', 'onay_bekliyor'].includes(kosu.status)) {
      throw new IpcHatasi('kosu_yok', 'Onay için etkin koşu bulunamadı');
    }
    const ts = this.#saat();
    const ozet = redact(hamOzet).slice(0, 2000);
    this.#bekleyenler.set(onayId, { runId, gorevId: kosu.task_id, kaynak, tamamla });
    try {
      this.s.yazici.onayYaz({
        type: 'onay.bekliyor', ts, runId, gorevId: kosu.task_id, onayId, tur, ozet, durum: 'bekliyor',
      }, db => {
        db.run(`INSERT INTO approval (id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at)
          VALUES (?, ?, ?, 'dis_eylem', ?, ?, ?, 'bekliyor', ?)`, onayId, runId, kosu.task_id, tur, ozet,
        JSON.stringify({ kaynak }), ts);
        if (kaynak === 'git') db.run("UPDATE run SET status = 'onay_bekliyor' WHERE id = ? AND status = 'calisiyor'", runId);
      });
    } catch (e) {
      this.#bekleyenler.delete(onayId);
      throw e;
    }
    if (kaynak === 'git') this.s.kuyruguUyandir?.();
  }

  #bitirOnay(onayId: string, durum: OnayDurumu): void {
    const b = this.#bekleyenler.get(onayId);
    if (!b) return;
    const ts = this.#saat();
    try {
      this.s.yazici.onayYaz({
        type: durum === 'expired' ? 'onay.suresiDoldu' : 'onay.cozuldu',
        ts, runId: b.runId, gorevId: b.gorevId, onayId, durum,
      }, db => {
        const sonuc = db.run("UPDATE approval SET status = ?, resolved_at = ? WHERE id = ? AND status = 'bekliyor'",
          durum, ts, onayId);
        if (!sonuc.changes) throw new IpcHatasi('onay_kapali', 'Bekleyen onay bulunamadı');
        if (b.kaynak === 'git') db.run(`UPDATE run SET status = 'calisiyor' WHERE id = ? AND status = 'onay_bekliyor'
          AND NOT EXISTS (SELECT 1 FROM approval WHERE run_id = ? AND status = 'bekliyor')`, b.runId, b.runId);
      });
    } catch (e) {
      // Geçici DB hatasında RPC yeniden denenebilir. Geçersizleşen araç serbest kalmaz.
      if (durum !== 'expired') throw e;
    }
    this.#bekleyenler.delete(onayId);
    b.tamamla(durum);
    if (b.kaynak === 'git') this.s.kuyruguUyandir?.();
  }

  #gitKartiAc(kart: KancaOnayKarti): void {
    const { istek, runId, onayId } = kart;
    const hedef = gitKancaHedefi(kart);
    const onceki = this.#gitIzinleri.get(runId);
    this.#gitIzinleri.delete(runId);
    if (onceki && hedef && (onceki.hedef === null || onceki.hedef === hedef) && this.#saat() - onceki.ts <= OTOMATIK_ONAY_PENCERESI_MS) {
      this.gitKapisi.karar(onayId, true);
      return;
    }
    const ayrinti = istek.refler.map(r => r.uzakRef).join(', ') + (istek.silme ? ' (uzak dal silme)' : '');
    this.#onayAc(runId, onayId, 'git.push', `Git push · ${istek.uzak} · ${ayrinti}`, 'git', durum => {
      if (durum === 'ret') this.#gitRet(kart);
      this.gitKapisi.karar(onayId, durum === 'izin');
    });
  }

  #gitRet(kart: KancaOnayKarti): void {
    const hedef = gitKancaHedefi(kart);
    this.#retEkle(kart.runId, hedef ? { tur: 'git.push', hedef, neden: 'Git kapısı gönderimi durdurdu.' }
      : { tur: 'bilgi', neden: 'Git kapısı gönderimi durdurdu.' });
  }

  #retEkle(runId: string, oneri: EylemOnerisi): void {
    const retler = this.#retler.get(runId) ?? [];
    if (retler.length < 20) retler.push(oneri);
    this.#retler.set(runId, retler);
  }
}

function gitKancaHedefi(kart: KancaOnayKarti): string | undefined {
  const { refler, uzak, silme } = kart.istek;
  const ref = refler[0];
  if (!silme && refler.length === 1 && ref && ref.yerelRef === ref.uzakRef && ref.yerelRef.startsWith('refs/heads/')) {
    const hedef = uzak + ' ' + ref.yerelRef.slice('refs/heads/'.length);
    const dogru = pushHedefi(hedef);
    if (dogru) return dogru.uzak + ' ' + dogru.dal;
  }
  return undefined;
}

export function kalkanServisiKur(sec: KalkanServisiSecenekleri): KalkanServisi {
  return new KalkanServisi(sec);
}
export type { KalkanServisi };
