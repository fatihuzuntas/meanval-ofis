// Orkestrasyon testleri: bellek DB (tam göç listesi), gerçek OlayYazici,
// denetlenebilir sahte adaptör. Gerçek sağlayıcı ve ağ YOK.
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as uyu } from 'node:timers/promises';
import {
  OfisYamlSemasi,
  type HesapDurumu, type KosuOlayi, type KosuOlayiGovdesi, type KosuSonucu, type KosuTanimi, type OfisYaml,
  type SaglayiciId, type TasiyiciYetenekleri,
} from '@ofis/contracts';
import { Normalizer } from '../../src/adapters/ortak/normalizer.js';
import type { Adaptor, KosuTutamaci } from '../../src/adapters/ortak/sozlesme.js';
import type { AdaptorKaydi } from '../../src/baslat/adaptorler.js';
import { dbAc, type Db } from '../../src/db.js';
import { MIGRATIONLAR, migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { OrkestraServisi, type OrkestraSecenekleri } from '../../src/orkestrasyon/servis.js';

export const TEST_MIGRATIONLARI = MIGRATIONLAR;

export function testDb(yol = ':memory:'): Db {
  const db = dbAc(yol);
  migrationUygula(db, TEST_MIGRATIONLARI);
  return db;
}

export async function geciciDizin(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'ofis-orkestra-'));
}

/** Geçerli ofis.yaml: proje `kukla` (codex sorumlu), rol çalışanları `yazar` (claude) ve `arastirmaci` (claude). */
export async function ofisYaml(dizin: string, ek: Partial<Record<string, unknown>> = {}): Promise<OfisYaml> {
  const proje = join(dizin, 'proje');
  await mkdir(proje, { recursive: true });
  return OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Test Ofis' },
    kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    odalar: [{ id: 'beyin', ad: 'Beyin', kurum: 'meanval' }],
    hesaplar: [
      { id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' },
      { id: 'claude-yedek', saglayici: 'claude', home: 'varsayilan' },
      { id: 'codex-ana', saglayici: 'codex', home: 'varsayilan' },
    ],
    projeler: {
      kukla: {
        kurum: 'meanval', yol: proje, durum: 'aktif',
        sorumlu: { saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' },
      },
    },
    calisanlar: [
      { id: 'yazar', oda: 'beyin', rol: 'Yazar', saglayici: 'claude', model: { normal: 'fable', tasarruf: 'sonnet' }, hesap: 'claude-ana', kalkan: 'kapali' },
      { id: 'arastirmaci', oda: 'beyin', rol: 'Araştırmacı', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali', erisim: 'salt-okunur' },
    ],
    kota: { claude: { tasarrufEsigi: 0.75, ofisDur: 0.9, gunlukTavanUsd: 20 }, gorevTavani: { sonnet: { maxTurns: 60, maxBudgetUsd: 3 } } },
    ...ek,
  });
}

export interface SahteSenaryo {
  olaylar?: KosuOlayiGovdesi[];
  oturumId?: string;
  araMs?: number;
  /** İptal edilene dek bekler. */
  asili?: boolean;
  sonuc?: Partial<KosuSonucu>;
  araMesaj?: boolean;
  yumusak?: boolean;
}

const VARSAYILAN_YETENEK: TasiyiciYetenekleri = {
  kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false,
};

/** Senaryoyu normalizer'dan geçirip yayan sahte taşıyıcı; çağrılan tanımları kaydeder. */
export class SahteAdaptor implements Adaptor {
  readonly tanimlar: KosuTanimi[] = [];
  readonly mesajlar: string[] = [];
  readonly kesmeler: string[] = [];
  readonly yetenekler: TasiyiciYetenekleri;
  yoklama: HesapDurumu['durum'] = 'hazir';

  constructor(readonly id: SaglayiciId, public senaryo: (t: KosuTanimi) => SahteSenaryo, yetenek: Partial<TasiyiciYetenekleri> = {}) {
    this.yetenekler = { ...VARSAYILAN_YETENEK, ...yetenek };
  }

  baslat(t: KosuTanimi, yay: (o: KosuOlayi) => void): KosuTutamaci {
    this.tanimlar.push(t);
    const s = this.senaryo(t);
    const n = new Normalizer({ provider: this.id, accountId: t.hesapId, runId: t.runId, ...(t.resumeSessionId ? { sessionId: t.resumeSessionId } : {}) });
    if (s.oturumId !== undefined) n.oturumAyarla(s.oturumId);
    let iptalEt: () => void = () => undefined;
    const iptal = new Promise<'iptal'>((coz) => { iptalEt = () => coz('iptal'); });
    let rapor = '';
    const bitti = (async (): Promise<KosuSonucu> => {
      for (const g of s.olaylar ?? []) {
        if (await Promise.race([uyu(s.araMs ?? 1), iptal]) === 'iptal') {
          return { durum: 'iptal', rapor, cikisKodu: null, reddedilenler: [] };
        }
        if (g.type === 'done') rapor = g.rapor;
        yay(n.normalle(g));
      }
      if (s.asili === true) {
        await iptal;
        return { durum: 'iptal', rapor, cikisKodu: null, reddedilenler: [] };
      }
      return { durum: 'tamam', rapor, cikisKodu: 0, reddedilenler: [], ...(s.oturumId ? { sessionId: s.oturumId } : {}), ...s.sonuc };
    })();
    return {
      bitti, iptal: async () => { iptalEt(); await bitti; }, onayCoz: () => undefined,
      ...(s.araMesaj === undefined ? {} : { mesajGonder: (metin: string) => {
        this.mesajlar.push(metin);
        return s.araMesaj ? 'iletildi' : 'kapali';
      } }),
      ...(s.yumusak === undefined ? {} : { yumusakKes: (metin: string) => {
        this.kesmeler.push(metin);
        return Promise.resolve(s.yumusak === true);
      } }),
    };
  }

  yokla(hesapId: string): Promise<HesapDurumu> {
    return Promise.resolve({ hesapId, durum: this.yoklama });
  }
}

export function kayit(...adaptorler: Adaptor[]): AdaptorKaydi {
  const t = new Map(adaptorler.map((a) => [a.id, a]));
  return { al: (id) => t.get(id) ?? null, idler: () => [...t.keys()] };
}

export interface Kurulum {
  db: Db;
  yazici: OlayYazici;
  servis: OrkestraServisi;
  veri: OfisYaml;
  dizin: string;
  olaylar(): Array<{ type: string; payload: string; run_id: string | null }>;
}

export async function kur(
  dizin: string, adaptorler: AdaptorKaydi, ek: Partial<OrkestraSecenekleri> = {}, veri?: OfisYaml, db = testDb(),
): Promise<Kurulum> {
  const v = veri ?? await ofisYaml(dizin);
  const yazici = new OlayYazici(db, { araMs: 5, hataOlunca: () => undefined });
  const servis = new OrkestraServisi({
    db, olayYaz: (o) => yazici.yaz(o), etkin: () => v, adaptorler, veriDizini: join(dizin, 'veri'),
    ofisYamlYolu: join(dizin, 'yaml', 'ofis.yaml'), tikMs: 20, zamanAsimiPayiMs: 50, ...ek,
  });
  return {
    db, yazici, servis, veri: v, dizin,
    olaylar: () => {
      yazici.flush();
      return db.all('SELECT type, payload, run_id FROM event ORDER BY id');
    },
  };
}

/** Koşul sağlanana dek bekler (en çok `ms`). */
export async function bekle(kosul: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const son = Date.now() + ms;
  while (Date.now() < son) {
    if (await kosul()) return;
    await uyu(10);
  }
  throw new Error('koşul zaman aşımı');
}

export function durum(db: Db, runId: string): string | undefined {
  return db.get<{ status: string }>('SELECT status FROM run WHERE id = ?', runId)?.status;
}

/** Token desenleri (redact kapsamı): Anthropic, OpenAI, GitHub. */
export const SIR_DESENI = /sk-ant-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}/;
export const SAHTE_SIR = 'sk-ant-api03-SAHTEsahteSAHTEsahte1234567890';
