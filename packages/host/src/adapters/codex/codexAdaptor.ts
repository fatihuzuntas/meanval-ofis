// Codex adaptörü (plan §6.4): `codex exec --json` taşıyıcısı + app-server kota okuma.
// Süreç ayrı grupta başlar (S2: SIGTERM yetim bırakır → grup öldürülür), prompt stdin'den gider.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { redact, type HesapDurumu, type KosuOlayi, type KosuSonucu, type KosuTanimi, type TasiyiciYetenekleri } from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';
import { HamKayit } from '../ortak/hamKayit.js';
import type { OrtamSecenekleri } from '../../surec/ortam.js';
import { sabitHesapDizini } from '../ortak/hesapDizini.js';
import { kosuKancaOrtami } from '../ortak/kancaOrtami.js';
import { Normalizer } from '../ortak/normalizer.js';
import type { Adaptor, KosuTutamaci } from '../ortak/sozlesme.js';
import { surecBaslat, type CalisanSurec } from '../ortak/surecGrubu.js';
import { CodexAkisi } from './akis.js';
import { headlessArgumanlari, resumeArgumanlari, type CodexArgSecenekleri } from './argumanlar.js';
import { kotaOku } from './kota.js';
import { stdinHazirla } from './stdin.js';

export interface CodexAdaptorSecenekleri {
  /** runtime.json'dan mutlak `codex` yolu (`codexGirdisi.bin(runtime)`). */
  bin: string;
  /** Hesabın CODEX_HOME dizini; varsayılan hesapta null/undefined (env verilmez). */
  hesapHome?: (hesapId: string) => string | null | undefined;
  /** Verilirse ham çıktı `kosularDizini/<runId>/raw.jsonl` dosyasına redakte yazılır. */
  kosularDizini?: string;
  /** `aracsiz` profilde `--output-schema` (mutlak yol). */
  ciktiSemasi?: string;
  /** Test/teşhis: süzülmeden önceki ortam ve eklenecek değişkenler (`surecOrtami` süzer). */
  kaynakOrtam?: NodeJS.ProcessEnv;
  ekOrtam?: NodeJS.ProcessEnv;
  kosuOrtami?: (t: KosuTanimi) => OrtamSecenekleri;
  /** M13 tek-MCP koşu profili (Blender); yalnız probe'u hazır profil argüman döndürür. */
  mcpProfili?: (t: KosuTanimi) => readonly string[] | null;
  iptalBeklemeMs?: number;
  yoklaZamanAsimiMs?: number;
  simdi?: () => number;
}

export class CodexAdaptor implements Adaptor {
  readonly id = 'codex' as const;
  // §6.1 tablosu (S2): koşu içi onay yok; kota yüzdesi app-server'dan.
  readonly yetenekler: TasiyiciYetenekleri = {
    kosuIciOnay: false, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: true, osSandbox: true,
  };

  constructor(private readonly sec: CodexAdaptorSecenekleri) {
    if (!isAbsolute(sec.bin)) throw new Error('Codex: bin mutlak yol olmalı');
  }

  private home(hesapId: string): string | undefined {
    const h = this.sec.hesapHome?.(hesapId);
    if (h === null || h === undefined) return undefined;
    if (!isAbsolute(h)) throw new Error('Codex: CODEX_HOME mutlak yol olmalı');
    return h;
  }

  yokla(hesapId: string): Promise<HesapDurumu> {
    let home: string | undefined;
    try {
      home = this.home(hesapId);
    } catch (e) {
      return Promise.resolve({ hesapId, durum: 'bilinmiyor', not: redact(e instanceof Error ? e.message : String(e)) });
    }
    return kotaOku(hesapId, {
      bin: this.sec.bin,
      ...(home === undefined ? {} : { codexHome: home }),
      ...(this.sec.kaynakOrtam === undefined ? {} : { kaynakOrtam: this.sec.kaynakOrtam }),
      ...(this.sec.ekOrtam === undefined ? {} : { ekOrtam: this.sec.ekOrtam }),
      ...(this.sec.yoklaZamanAsimiMs === undefined ? {} : { zamanAsimiMs: this.sec.yoklaZamanAsimiMs }),
    });
  }

  baslat(t: KosuTanimi, yay: (o: KosuOlayi) => void): KosuTutamaci {
    const normalizer = new Normalizer({
      provider: 'codex', accountId: t.hesapId, runId: t.runId,
      ...(t.resumeSessionId === undefined ? {} : { sessionId: t.resumeSessionId }),
      ...(this.sec.simdi === undefined ? {} : { simdi: this.sec.simdi }),
    });
    const akis = new CodexAkisi(normalizer, yay);
    let surec: CalisanSurec | undefined;
    let iptalIstendi = false;
    let gitBekliyor = false;

    const calistir = async (): Promise<KosuSonucu> => {
      if (kisiselAlanVarMi(t)) throw new Error('Koşu tanımı kişisel alan taşıyor');
      const home = sabitHesapDizini(t, () => this.home(t.hesapId));
      const ham = this.sec.kosularDizini === undefined
        ? undefined
        : await HamKayit.ac(this.sec.kosularDizini, t.runId).catch(() => undefined);
      let gecici: string | undefined;
      try {
        let tanim = t;
        // Araçsız profil boş geçici dizinde koşar (S2 §7: yan etkisiz).
        if (t.erisim === 'aracsiz') {
          gecici = await mkdtemp(join(tmpdir(), 'ofis-codex-'));
          tanim = { ...t, cwd: gecici, ekDizinler: [] };
        }
        const argSec: CodexArgSecenekleri = {
          ...(home === undefined ? {} : { ekHesap: true }),
          ...(this.sec.ciktiSemasi === undefined ? {} : { ciktiSemasi: this.sec.ciktiSemasi }),
        };
        const mcp = t.erisim === 'aracsiz' ? null : this.sec.mcpProfili?.(t) ?? null;
        if (mcp !== null && mcp.length > 0) argSec.mcpProfili = mcp;
        const args = t.resumeSessionId === undefined ? headlessArgumanlari(tanim, argSec) : resumeArgumanlari(tanim, argSec);
        const stdin = await stdinHazirla(t);
        if (iptalIstendi) return { durum: 'iptal', rapor: '', cikisKodu: null, reddedilenler: [] };
        const ortam = this.sec.kosuOrtami?.(t);
        const { projeSirlari } = ortam ?? {};
        const ek: NodeJS.ProcessEnv = { ...this.sec.ekOrtam, ...ortam?.ek, ...(home === undefined ? {} : { CODEX_HOME: home }) };
        surec = surecBaslat({
          bin: this.sec.bin, args, cwd: tanim.cwd, stdin,
          ortam: {
            ek,
            ...(projeSirlari === undefined ? {} : { projeSirlari }),
            ...kosuKancaOrtami(t, ortam?.kanca, true),
          },
          ...(this.sec.kaynakOrtam === undefined ? {} : { kaynakOrtam: this.sec.kaynakOrtam }),
          zamanAsimiMs: t.tavan.zamanAsimiDk * 60_000,
          ...(this.sec.iptalBeklemeMs === undefined ? {} : { iptalBeklemeMs: this.sec.iptalBeklemeMs }),
          onSatir: s => {
            void ham?.yaz(s).catch(() => undefined);
            akis.satir(s);
          },
        });
        if (gitBekliyor) surec.zamanAsimiBekle('git', true);
        akis.pidAyarla(surec.pid);
        return akis.sonuc(await surec.bitti);
      } finally {
        await ham?.kapat().catch(() => undefined);
        if (gecici !== undefined) await rm(gecici, { recursive: true, force: true });
      }
    };

    const bitti = calistir().catch((e: unknown): KosuSonucu => ({
      durum: 'hata', rapor: akis.rapor, cikisKodu: null, reddedilenler: [...akis.reddedilenler],
      hata: redact(e instanceof Error ? e.message : String(e)),
    }));

    return {
      bitti,
      async iptal() {
        iptalIstendi = true;
        await surec?.iptal();
        await bitti;
      },
      // Codex'te koşu içi onay kanalı yok (§7.3); etkisiz.
      onayCoz() {},
      degisenYollar: () => [...akis.degisenYollar],
      // Git kapısı kartı beklerken süreç zaman aşımı duraklar (D7 codexAdaptor.ts:114).
      gitOnayiBekliyor(bekliyor) {
        gitBekliyor = bekliyor;
        surec?.zamanAsimiBekle('git', bekliyor);
      },
    };
  }
}
