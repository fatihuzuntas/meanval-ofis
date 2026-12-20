// Süreç yöneticisi (plan §5.3, §3.2 madde 6, §10.3 `proc`). Her uygulama kendi süreç grubunda
// (detached) çalışır, çıktısı doğrudan log dosyasına gider; host ölse de süreç ve log sürer.
// Sinyal yalnız pid + başlangıç zamanı doğrulanmış kendi grubumuza gider (kill(-pgid)).
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import type { CalistirProfili, PortCakismasi, ProcDurum, ProcDurumu } from '@ofis/contracts';
import type { Db } from '../db.js';
import {
  dinlenenPortlar, grupSahipligi, grupUyeleri, surecBaslangicMs, surecTablosu, varsayilanCalistirici,
  type GrupSahipligi, type KomutCalistirici,
} from '../surec/gozlem.js';
import { surecOrtami } from '../surec/ortam.js';
import { composeCagrisiBul, composeHedefiOku, composeHedefiOlustur, type ComposeHedefi } from './compose.js';
import { komutHazirla, SaglayiciKomutuHatasi, saglayiciKomutuMu } from './komut.js';
import { eskiLoglariBuda, logAc, logDondur } from './log.js';
import {
  gosterilenPort, HAZIRLIK_ARASI_MS, hazirMi, SAGLIK_ARASI_MS, sonrakiDurum, VARSAYILAN_ZAMAN_ASIMI_SN, yoklamaArasi,
  type HttpYoklayici,
} from './saglik.js';

interface ProcSatiri {
  id: string; project_id: string; profile_id: string;
  pid: number | null; pgid: number | null; pid_started_at: number | null; port: number | null;
  log_path: string; status: ProcDurum; started_at: number; ended_at: number | null; exit_code: number | null;
  compose_target?: string | null; // başlatmadaki compose hedefi (JSON); NULL = bilinmeyen eski kayıt
}

interface Izleme {
  profil: CalistirProfili | null;
  kok: string | null;
  dinlenen: number[];
  cakismalar: PortCakismasi[];
  cocuk?: ChildProcess;
  cikisKodu?: number | null;
  durduruluyor: boolean;
  yoklaniyor: boolean;
  zamanlayici?: NodeJS.Timeout;
}

export interface ProfilKaydi { kok: string; profil: CalistirProfili }

export interface YoneticiSecenekleri {
  db: Db;
  veriDizini: string;
  yokla: HttpYoklayici;
  /** ps/lsof çalıştırıcısı (salt okur). */
  calistir?: KomutCalistirici;
  /** `docker compose stop` için login kabuğu çalıştırıcısı. */
  kabukCalistir?: KomutCalistirici;
  /** Sahiplenilen sürecin profilini bulur (sağlık yolu, docker durdurma). */
  profilBul?: (projeId: string, profilId: string) => Promise<ProfilKaydi | null>;
  kabuk?: { yol: string; argumanlar: readonly string[] };
  ortam?: NodeJS.ProcessEnv;
  saat?: () => number;
  araliklar?: { hazirlik?: number; saglik?: number; durdurBekle?: number };
  degisti?: (d: ProcDurumu) => void;
  log?: (satir: string) => void;
}

export interface BaslatGirdisi {
  projeId: string; kok: string; profil: CalistirProfili; port: number | null; cakismalar: PortCakismasi[];
}

type HataKodu = 'zaten_calisiyor' | 'gecersiz_cwd' | 'bulunamadi' | 'sahiplik_dogrulanamadi' | 'plan_degisti' | 'hedef_bilinmiyor';

export class CalistirHatasi extends Error {
  constructor(readonly kod: HataKodu, mesaj: string, readonly procId?: string) {
    super(mesaj);
    this.name = 'CalistirHatasi';
  }
}

const AKTIF_SQL = "status NOT IN ('durdu','coktu')";
const bekle = (ms: number): Promise<void> => new Promise(c => setTimeout(c, ms));

/** Grupta süreç kalmadı mı (kill 0 yoklaması; sinyal göndermez). */
export function grupBosMu(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return false;
  } catch (hata) {
    return (hata as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

export class SurecYoneticisi {
  readonly #s: YoneticiSecenekleri;
  readonly #calistir: KomutCalistirici;
  readonly #izleme = new Map<string, Izleme>();
  /** Başlatılmakta olan (henüz `proc` satırı yazılmamış) proje+profil anahtarları. */
  readonly #baslayan = new Set<string>();
  readonly #ara: { hazirlik: number; saglik: number; durdurBekle: number };
  #kapali = false;

  constructor(s: YoneticiSecenekleri) {
    this.#s = s;
    this.#calistir = s.calistir ?? varsayilanCalistirici();
    this.#ara = {
      hazirlik: s.araliklar?.hazirlik ?? HAZIRLIK_ARASI_MS,
      saglik: s.araliklar?.saglik ?? SAGLIK_ARASI_MS,
      durdurBekle: s.araliklar?.durdurBekle ?? 5_000,
    };
  }

  #simdi(): number {
    return (this.#s.saat ?? Date.now)();
  }

  #satir(procId: string): ProcSatiri | undefined {
    return this.#s.db.acik ? this.#s.db.get<ProcSatiri>('SELECT * FROM proc WHERE id = ?', procId) : undefined;
  }

  /** Uygulamayı kendi süreç grubunda başlatır; log doğrudan dosyaya. */
  async baslat(g: BaslatGirdisi): Promise<ProcDurumu> {
    if (saglayiciKomutuMu(g.profil.komut)) throw new SaglayiciKomutuHatasi();
    const mevcut = this.#s.db.get<{ id: string }>(
      `SELECT id FROM proc WHERE project_id = ? AND profile_id = ? AND ${AKTIF_SQL}`, g.projeId, g.profil.id);
    if (mevcut !== undefined) throw new CalistirHatasi('zaten_calisiyor', 'Profil zaten çalışıyor', mevcut.id);
    // Denetim ile INSERT arasında await var (logAc): aynı profilin eşzamanlı ikinci başlatması burada kesilir.
    const anahtar = `${g.projeId}\0${g.profil.id}`;
    if (this.#baslayan.has(anahtar)) throw new CalistirHatasi('zaten_calisiyor', 'Profil zaten başlatılıyor');
    this.#baslayan.add(anahtar);
    try {
      return await this.#baslat(g);
    } finally {
      this.#baslayan.delete(anahtar);
    }
  }

  async #baslat(g: BaslatGirdisi): Promise<ProcDurumu> {
    const cwd = resolve(g.kok, g.profil.cwd ?? '.');
    const goreli = relative(g.kok, cwd);
    if (goreli.startsWith('..') || isAbsolute(goreli)) throw new CalistirHatasi('gecersiz_cwd', 'cwd proje kökü dışında');

    const simdi = this.#simdi();
    const { yol, fd } = await logAc(this.#s.veriDizini, g.projeId, g.profil.id, simdi);
    const envAdi = g.profil.port?.env ?? 'PORT';
    const env = surecOrtami(this.#s.ortam ?? process.env, { ek: g.port !== null ? { [envAdi]: String(g.port) } : {} });
    const kabuk = this.#s.kabuk ?? { yol: '/bin/zsh', argumanlar: ['-lc'] };
    let cocuk: ChildProcess;
    try {
      cocuk = spawn(kabuk.yol, [...kabuk.argumanlar, komutHazirla(g.profil, g.port)], {
        cwd, env, detached: true, stdio: ['ignore', fd, fd],
      });
    } finally {
      closeSync(fd);
    }
    const procId = randomUUID();
    const pid = cocuk.pid ?? null;
    this.#s.db.run(
      `INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at, ended_at, exit_code, compose_target)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?)`,
      procId, g.projeId, g.profil.id, pid, pid, g.port, yol, pid === null ? 'coktu' : 'basliyor', simdi, pid === null ? simdi : null,
      JSON.stringify(composeHedefiOlustur(g.kok, g.profil)),
    );
    const iz: Izleme = { profil: g.profil, kok: g.kok, dinlenen: [], cakismalar: g.cakismalar, cocuk, durduruluyor: false, yoklaniyor: false };
    this.#izleme.set(procId, iz);
    cocuk.once('error', () => { iz.cikisKodu ??= -1; });
    cocuk.once('exit', (kod, sinyal) => {
      iz.cikisKodu = kod ?? (sinyal !== null ? -1 : null);
      if (pid === null || grupBosMu(pid)) this.#bitti(procId);
    });
    cocuk.unref();
    if (pid !== null) {
      const baslangic = await surecBaslangicMs(pid, this.#calistir);
      if (baslangic !== null) this.#s.db.run('UPDATE proc SET pid_started_at = ? WHERE id = ?', baslangic, procId);
      this.#planla(procId, this.#ara.hazirlik);
    }
    void eskiLoglariBuda(dirname(yol), [yol]).catch(() => undefined);
    return this.#bildir(procId);
  }

  /** Host açılışında yarım `proc` satırlarını pid + başlangıç zamanıyla doğrulayıp sahiplenir. */
  async sahiplen(): Promise<number> {
    const satirlar = this.#s.db.all<ProcSatiri>(`SELECT * FROM proc WHERE ${AKTIF_SQL}`);
    if (satirlar.length === 0) return 0;
    const tablo = await surecTablosu(this.#calistir);
    let sayi = 0;
    for (const r of satirlar) {
      if (this.#izleme.has(r.id)) continue;
      const s = this.#sahiplik(tablo, r);
      if (s === 'bos' || s === 'yabanci') {
        this.#bitisYaz(r.id, 'coktu', null);
        this.#bildir(r.id);
        continue;
      }
      const kayit = await this.#s.profilBul?.(r.project_id, r.profile_id).catch(() => null) ?? null;
      this.#izleme.set(r.id, {
        profil: kayit?.profil ?? null, kok: kayit?.kok ?? null, dinlenen: [], cakismalar: [], durduruluyor: false, yoklaniyor: false,
      });
      const yeni: ProcDurum = s === 'bilinmiyor' ? 'sahipsiz' : r.status === 'sahipsiz' ? 'basliyor' : r.status;
      if (yeni !== r.status) this.#s.db.run('UPDATE proc SET status = ? WHERE id = ?', yeni, r.id);
      if (s === 'bizim') sayi++;
      this.#planla(r.id, 0);
      this.#bildir(r.id);
    }
    return sayi;
  }

  #sahiplik(tablo: Awaited<ReturnType<typeof surecTablosu>>, r: ProcSatiri): GrupSahipligi {
    if (r.pgid === null) return 'bos';
    if (r.pid_started_at === null) return grupBosMu(r.pgid) ? 'bos' : 'bilinmiyor';
    return grupSahipligi(tablo, r.pgid, r.pid_started_at);
  }

  /** Grubu SIGTERM → bekle → SIGKILL ile durdurur (docker'da önce `compose stop`). Yabancıya sinyal yok. */
  async durdur(procId: string): Promise<ProcDurumu> {
    const r = this.#satir(procId);
    if (r === undefined) throw new CalistirHatasi('bulunamadi', 'Süreç kaydı yok');
    // compose hedefi başlatmadaki kayıttan gelir, güncel profilden türetilmez; hedefsiz eski kayıtta
    // stop yok. Bitmiş `up -d`: konteynerler sürer → stop (kusur 39); eski kayıtta durdurma reddedilir.
    const hedef = composeHedefiOku(r.compose_target);
    if (r.status === 'durdu' || r.status === 'coktu') {
      if (hedef?.tur === 'compose' && hedef.ayrik) await this.#composeDurdur(hedef);
      const k = hedef === null ? this.#izleme.get(procId) ?? await this.#s.profilBul?.(r.project_id, r.profile_id).catch(() => null) : null;
      if (k?.profil && composeCagrisiBul(k.profil.komut)?.ayrik === true) throw new CalistirHatasi('hedef_bilinmiyor', 'Compose hedefi bilinmiyor', procId);
      return this.#durumYap(r);
    }
    const mevcutIz = this.#izleme.get(procId);
    const iz: Izleme = mevcutIz ?? { profil: null, kok: null, dinlenen: [], cakismalar: [], durduruluyor: false, yoklaniyor: false };
    iz.durduruluyor = true;
    if (hedef?.tur === 'compose') await this.#composeDurdur(hedef);
    const tablo = await surecTablosu(this.#calistir);
    const s = this.#sahiplik(tablo, r);
    if (s === 'bilinmiyor') {
      iz.durduruluyor = false;
      throw new CalistirHatasi('sahiplik_dogrulanamadi', 'Süreç sahipliği doğrulanamadı; sinyal gönderilmedi', procId);
    }
    if (mevcutIz === undefined) this.#izleme.set(procId, iz);
    if (s === 'bizim' && r.pgid !== null) await this.#grupSonlandir(r.pgid, r.pid_started_at ?? 0);
    this.#bitisYaz(procId, 'durdu', iz.cikisKodu ?? null);
    return this.#bildir(procId);
  }

  async #grupSonlandir(pgid: number, liderBaslangic: number): Promise<void> {
    const sinyal = (ad: NodeJS.Signals): void => {
      try { process.kill(-pgid, ad); } catch { /* grup zaten yok */ }
    };
    sinyal('SIGTERM');
    if (await this.#bosBekle(pgid, this.#ara.durdurBekle)) return;
    // SIGKILL öncesi sahiplik yeniden doğrulanır.
    if (grupSahipligi(await surecTablosu(this.#calistir), pgid, liderBaslangic) !== 'bizim') return;
    sinyal('SIGKILL');
    await this.#bosBekle(pgid, 2_000);
  }

  async #bosBekle(pgid: number, ms: number): Promise<boolean> {
    const son = Date.now() + ms;
    while (Date.now() < son) {
      if (grupBosMu(pgid)) return true;
      await bekle(50);
    }
    return grupBosMu(pgid);
  }

  /** Saklanan compose hedefi (algılanan ya da elle yazılmış `docker compose … up`) için `compose stop`. */
  async #composeDurdur(hedef: Extract<ComposeHedefi, { tur: 'compose' }>): Promise<void> {
    // Asla `down -v`: yalnız stop. Bayraklar konumsal argümanla geçer (kabuk enjeksiyonu yok; boşluklu yol korunur).
    const calistir = this.#s.kabukCalistir ?? varsayilanCalistirici(surecOrtami(this.#s.ortam ?? process.env), 60_000);
    await calistir('/bin/zsh', ['-lc', 'docker compose "$@" stop', 'zsh', ...hedef.genel], hedef.dizin).catch(() => undefined);
  }

  #bitisYaz(procId: string, durum: 'durdu' | 'coktu', kod: number | null): void {
    this.#s.db.run(`UPDATE proc SET status = ?, ended_at = COALESCE(ended_at, ?), exit_code = ? WHERE id = ? AND ${AKTIF_SQL}`,
      durum, this.#simdi(), kod, procId);
    const iz = this.#izleme.get(procId);
    if (iz) { clearTimeout(iz.zamanlayici); iz.dinlenen = []; }
  }

  #bitti(procId: string): void {
    if (this.#kapali || !this.#s.db.acik) return;
    const iz = this.#izleme.get(procId);
    const r = this.#satir(procId);
    if (r === undefined || r.status === 'durdu' || r.status === 'coktu' || iz?.durduruluyor) return;
    const kod = iz?.cikisKodu ?? null;
    this.#bitisYaz(procId, kod === 0 ? 'durdu' : 'coktu', kod);
    this.#bildir(procId);
  }

  #planla(procId: string, ms: number): void {
    const iz = this.#izleme.get(procId);
    if (iz === undefined || this.#kapali) return;
    clearTimeout(iz.zamanlayici);
    // Geçici hata (ps, log okuma) zinciri koparmaz: süreç hâlâ izleniyorsa gecikmeli yeni yoklama.
    iz.zamanlayici = setTimeout(() => void this.yokla(procId).catch(() => {
      this.#s.log?.('çalıştır yoklaması başarısız');
      if (this.#izleme.get(procId) === iz && !iz.durduruluyor) this.#planla(procId, this.#ara.hazirlik);
    }), ms).unref();
  }

  /** Tek sağlık/yaşam yoklaması (testte doğrudan çağrılabilir). */
  async yokla(procId: string): Promise<ProcDurumu | null> {
    const iz = this.#izleme.get(procId);
    const r = this.#satir(procId);
    if (iz === undefined || r === undefined || iz.yoklaniyor || iz.durduruluyor) return r ? this.#durumYap(r) : null;
    if (r.status === 'durdu' || r.status === 'coktu') return this.#durumYap(r);
    iz.yoklaniyor = true;
    try {
      const tablo = await surecTablosu(this.#calistir);
      if (this.#kapali) return null; // kapanış yarışı: DB kapanmış olabilir
      const s = this.#sahiplik(tablo, r);
      if (s === 'bos' || s === 'yabanci') {
        this.#bitti(procId);
        return this.#durumYap(this.#satir(procId) ?? r);
      }
      if (s === 'bilinmiyor' || tablo === null || r.pgid === null) {
        this.#planla(procId, this.#ara.hazirlik);
        return this.#durumYap(r);
      }
      iz.dinlenen = await dinlenenPortlar(grupUyeleri(tablo, r.pgid), this.#calistir);
      const port = gosterilenPort(r.port, iz.dinlenen);
      const isaret = await hazirMi(this.#s.yokla, iz.profil, port, r.log_path);
      const onceki: ProcDurum = r.status === 'sahipsiz' ? 'basliyor' : r.status;
      const yeni = sonrakiDurum({
        durum: onceki, isaret, gecenMs: this.#simdi() - r.started_at,
        zamanAsimiSn: iz.profil?.hazir?.zamanAsimiSn ?? VARSAYILAN_ZAMAN_ASIMI_SN,
      });
      const guncel = this.#kapali ? undefined : this.#satir(procId);
      if (guncel === undefined || guncel.status === 'durdu' || guncel.status === 'coktu' || iz.durduruluyor) return guncel ? this.#durumYap(guncel) : null;
      if (yeni !== guncel.status) {
        this.#s.db.run(`UPDATE proc SET status = ? WHERE id = ? AND ${AKTIF_SQL}`, yeni, procId);
        this.#bildir(procId);
      }
      if (yeni !== 'basliyor') await logDondur(r.log_path, this.#simdi()).catch(() => false);
      this.#planla(procId, yoklamaArasi(yeni, this.#ara));
      return this.#durumYap(this.#satir(procId) ?? r);
    } finally {
      iz.yoklaniyor = false;
    }
  }

  #durumYap(r: ProcSatiri): ProcDurumu {
    const iz = this.#izleme.get(r.id);
    const dinlenen = r.status === 'durdu' || r.status === 'coktu' ? [] : (iz?.dinlenen ?? []);
    return {
      procId: r.id, projeId: r.project_id, profilId: r.profile_id, durum: r.status,
      atananPort: r.port, port: gosterilenPort(r.port, dinlenen), dinlenenPortlar: dinlenen.slice(0, 32),
      baslangic: r.started_at, bitis: r.ended_at, cikisKodu: r.exit_code,
      ...(iz && iz.cakismalar.length > 0 ? { cakismalar: iz.cakismalar.slice(0, 16) } : {}),
    };
  }

  #bildir(procId: string): ProcDurumu {
    const r = this.#satir(procId);
    if (r === undefined) throw new CalistirHatasi('bulunamadi', 'Süreç kaydı yok');
    const d = this.#durumYap(r);
    try { this.#s.degisti?.(d); } catch { /* yayın hatası yönetimi bozmaz */ }
    return d;
  }

  durum(procId: string): ProcDurumu | null {
    const r = this.#satir(procId);
    return r ? this.#durumYap(r) : null;
  }

  /** Projenin etkin süreçleri ve her profilin son bitmiş kaydı. */
  liste(projeId: string): ProcDurumu[] {
    const satirlar = this.#s.db.all<ProcSatiri>('SELECT * FROM proc WHERE project_id = ? ORDER BY started_at DESC LIMIT 200', projeId);
    const gorulen = new Set<string>();
    const sonuc: ProcDurumu[] = [];
    for (const r of satirlar) {
      const aktif = r.status !== 'durdu' && r.status !== 'coktu';
      if (!aktif && gorulen.has(r.profile_id)) continue;
      gorulen.add(r.profile_id);
      if (sonuc.length < 64) sonuc.push(this.#durumYap(r));
    }
    return sonuc;
  }

  logYolu(procId: string): string | null {
    return this.#satir(procId)?.log_path ?? null;
  }

  /** Port çakışma kartı için: ofisin yönettiği portlar → procId. */
  yonetilenPortlar(): Map<number, string> {
    const sonuc = new Map<number, string>();
    for (const r of this.#s.db.all<ProcSatiri>(`SELECT * FROM proc WHERE ${AKTIF_SQL}`)) {
      if (r.port !== null) sonuc.set(r.port, r.id);
      for (const p of this.#izleme.get(r.id)?.dinlenen ?? []) sonuc.set(p, r.id);
    }
    return sonuc;
  }

  /** Host kapanış koşulu (plan §3.2 madde 5): yönetilen çalışan uygulama var mı. */
  calisanVarMi(): boolean {
    return this.#s.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM proc WHERE ${AKTIF_SQL}`)?.n !== 0;
  }

  /** Zamanlayıcıları durdurur; süren yoklama her await sonrası `#kapali`ya bakar. Uygulamalar host'tan bağımsız yaşar. */
  kapat(): void {
    this.#kapali = true;
    for (const iz of this.#izleme.values()) if (iz.zamanlayici) clearTimeout(iz.zamanlayici);
  }
}
