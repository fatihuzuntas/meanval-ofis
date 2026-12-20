// Süreç grubu yürütücüsü (plan §6.4, S1/S2): `detached: true` ile yeni süreç grubu, temiz ortam,
// prompt stdin'den, satır satır stdout (1 MB sınırı), iptal = SIGTERM → 5 sn → SIGKILL tüm gruba.
import { spawn } from 'node:child_process';
import { setTimeout as bekle } from 'node:timers/promises';
import { surecOrtami, type OrtamSecenekleri } from '../../surec/ortam.js';
import { OnayZamani } from './onayZamani.js';
import { SATIR_SINIRI_BAYT, SatirOkuyucu, SatirSiniriAsildi } from './satirOkuyucu.js';
import { surecBaslangici } from './yetim.js';

export const IPTAL_BEKLEME_MS = 5000;
/** Lider çıktıktan sonra boru uçlarının boşalması için tanınan süre. */
const BORU_BEKLEME_MS = 500;
const STDERR_SINIRI = 8192;

export type SurecNedeni = 'cikti' | 'iptal' | 'zamanAsimi' | 'satirSiniri' | 'baslatilamadi';

/** Süreç kaydı: pid yeniden kullanımına karşı başlangıç zamanıyla birlikte saklanır. */
export interface SurecKaydi {
  pid: number;
  pgid: number;
  baslangicMs: number;
}

export interface SurecSecenekleri {
  /** runtime.json'dan gelen mutlak yol. */
  bin: string;
  args: string[];
  cwd: string;
  /** Prompt; her zaman stdin'den gider, argv'ye girmez. */
  stdin: string;
  /** Alt süreç için ek ortam ve koşuya özel git kancası. */
  ortam?: OrtamSecenekleri;
  kaynakOrtam?: NodeJS.ProcessEnv;
  satirSiniri?: number;
  zamanAsimiMs?: number;
  iptalBeklemeMs?: number;
  onSatir(satir: string): void;
  onBasla?(kayit: SurecKaydi): void;
}

export interface SurecSonucu {
  neden: SurecNedeni;
  kod: number | null;
  sinyal: NodeJS.Signals | null;
  /** stderr'in son kısmı (en çok 8 KB), redakte EDİLMEMİŞTİR; kayda girmeden önce redakte edin. */
  stderrSon: string;
  hata?: string;
}

export interface CalisanSurec {
  /** Başlatılamadıysa undefined. pgid = pid (lider). */
  readonly pid: number | undefined;
  readonly bitti: Promise<SurecSonucu>;
  /** Tüm süreç grubunu durdurur; birden çok çağrı güvenlidir. */
  iptal(): Promise<void>;
  /** Onay beklerken (git kapısı) zaman aşımı sayacı duraklar; son karar çözülünce kalan süre sürer. */
  zamanAsimiBekle(id: string, bekliyor: boolean): void;
}

function grupCanliMi(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (hata) {
    return (hata as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function grubaGonder(pgid: number, sinyal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, sinyal);
  } catch {
    // ESRCH: grup zaten yok.
  }
}

export function surecBaslat(sec: SurecSecenekleri): CalisanSurec {
  const satirSiniri = sec.satirSiniri ?? SATIR_SINIRI_BAYT;
  const iptalBeklemeMs = sec.iptalBeklemeMs ?? IPTAL_BEKLEME_MS;
  const env = surecOrtami(sec.kaynakOrtam ?? process.env, sec.ortam);

  const olusan = cocukAc(sec, env);
  if (olusan instanceof Error) return basarisiz(olusan);
  const cocuk = olusan;

  const pid = cocuk.pid;
  let neden: SurecNedeni = 'cikti';
  let hata: string | undefined;
  let kod: number | null = null;
  let sinyal: NodeJS.Signals | null = null;
  let stderrSon = '';
  let bitisti = false;
  let sonlandirma: Promise<void> | undefined;
  let boruZamanlayici: NodeJS.Timeout | undefined;
  let zamanAsimi: OnayZamani | undefined;
  const okuyucu = new SatirOkuyucu(satirSiniri);

  function sonlandir(sebep: SurecNedeni): Promise<void> {
    if (pid === undefined) return Promise.resolve();
    if (neden === 'cikti' && !bitisti) neden = sebep;
    sonlandirma ??= (async () => {
      grubaGonder(pid, 'SIGTERM');
      const bitis = Date.now() + iptalBeklemeMs;
      while (grupCanliMi(pid) && Date.now() < bitis) await bekle(25);
      if (grupCanliMi(pid)) {
        grubaGonder(pid, 'SIGKILL');
        const sertBitis = Date.now() + 2000;
        while (grupCanliMi(pid) && Date.now() < sertBitis) await bekle(25);
      }
    })();
    return sonlandirma;
  }

  function satirVer(satir: string): void {
    try {
      sec.onSatir(satir);
    } catch (e) {
      hata ??= `onSatir hatası: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  const bitti = new Promise<SurecSonucu>(coz => {
    function bitir(): void {
      if (bitisti) return;
      bitisti = true;
      clearTimeout(boruZamanlayici);
      zamanAsimi?.kapat();
      if (neden !== 'satirSiniri') {
        const son = okuyucu.bitir();
        if (son !== undefined) satirVer(son);
      }
      cocuk.stdout.destroy();
      cocuk.stderr.destroy();
      coz({ neden, kod, sinyal, stderrSon, ...(hata === undefined ? {} : { hata }) });
    }

    cocuk.stdout.on('data', (parca: Buffer) => {
      if (bitisti || neden === 'satirSiniri') return;
      try {
        okuyucu.besle(parca, satirVer);
      } catch (e) {
        if (!(e instanceof SatirSiniriAsildi)) throw e;
        hata = e.message;
        void sonlandir('satirSiniri');
      }
    });
    cocuk.stderr.on('data', (parca: Buffer) => {
      const metin = parca.toString('utf8');
      stderrSon = (stderrSon + metin).slice(-STDERR_SINIRI);
    });
    cocuk.stdin.on('error', () => {
      // Çocuk stdin'i okumadan çıktıysa EPIPE gelir; sonuç exit kodundan okunur.
    });
    cocuk.once('error', (e: Error) => {
      hata ??= e.message;
      if (pid === undefined) {
        neden = 'baslatilamadi';
        bitir();
      }
    });
    cocuk.once('exit', (k, s) => {
      kod = k;
      sinyal = s;
      // Torunlar boruyu açık tutabilir; kısa süre sonra bırak.
      boruZamanlayici = setTimeout(bitir, BORU_BEKLEME_MS);
    });
    cocuk.once('close', (k, s) => {
      kod = k;
      sinyal = s;
      bitir();
    });
  });

  if (pid !== undefined) {
    cocuk.stdin.end(sec.stdin);
    if (sec.zamanAsimiMs !== undefined) {
      zamanAsimi = new OnayZamani(sec.zamanAsimiMs, () => void sonlandir('zamanAsimi'));
    }
    if (sec.onBasla) {
      const ilk = Date.now();
      void surecBaslangici(pid).then(ms => {
        try {
          sec.onBasla?.({ pid, pgid: pid, baslangicMs: ms ?? ilk });
        } catch {
          // Kayıt geri çağrısı hatası koşuyu etkilemez.
        }
      });
    }
  }

  return {
    pid,
    bitti,
    async iptal() {
      await sonlandir('iptal');
      await bitti;
    },
    zamanAsimiBekle(id, bekliyor) {
      zamanAsimi?.bekle(id, bekliyor);
    },
  };
}

function cocukAc(sec: SurecSecenekleri, env: NodeJS.ProcessEnv) {
  try {
    return spawn(sec.bin, sec.args, { cwd: sec.cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (hata) {
    return hata instanceof Error ? hata : new Error(String(hata));
  }
}

function basarisiz(e: unknown): CalisanSurec {
  const sonuc: SurecSonucu = {
    neden: 'baslatilamadi', kod: null, sinyal: null, stderrSon: '',
    hata: e instanceof Error ? e.message : String(e),
  };
  return { pid: undefined, bitti: Promise.resolve(sonuc), iptal: () => Promise.resolve(), zamanAsimiBekle: () => undefined };
}
