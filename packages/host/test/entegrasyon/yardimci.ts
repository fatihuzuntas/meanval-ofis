// Uçtan uca açılış testi yardımcıları: geçici kurulum, sahte ağ/SDK/Keychain, gerçek soket istemcisi.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { ClaudeQuery, ClaudeSorgu } from '../../src/adapters/claude/sdk.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { tokenOku } from '../../src/ipc/token.js';
import { hostBaslat, type CalisanHost, type HostSecenekleri } from '../../src/main.js';
import { SHOWCASE_OKUMA_ANAHTARI, SHOWCASE_YAZMA_ANAHTARI, ShowcaseBellekAnahtarlari } from '../../src/showcase/anahtar.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

export const SHOWCASE = 'https://showcase.example';
const ONAY_ANAHTARI = new Uint8Array(32).fill(7);

export function acikYaml(projeYolu: string, telegram = 'telegram: {etkin: false}'): string {
  return `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
hesaplar:
  - {id: claude-ana, saglayici: claude, home: varsayilan}
odalar:
  - {id: satis, ad: Satış}
projeler:
  crm-vitrin: {kurum: meanval, durum: aktif, yol: ${projeYolu}, port: 4100}
calisanlar:
  - {id: is-kabul, oda: satis, rol: İş Kabul, saglayici: claude, model: haiku, hesap: claude-ana}
crm: {kaynak: crm-vitrin, sir: ofis.showcase.service, url: ${SHOWCASE}}
${telegram}
`;
}

/** Showcase S7 boş özet yanıtı (gerçek handler'ın boş liste çıktısı biçimi). */
export function bosFinansYaniti(): unknown {
  const sifir = { TRY: 0, USD: 0, EUR: 0, missing_amount: 0, other_currency: 0, items: 0 };
  return {
    request_id: '12345678-1234-4123-8123-123456789abc', schema_version: 1, as_of: '2026-11-22T06:00:00.000Z',
    timezone: 'Europe/Istanbul', business_date: '2026-11-22', windows: ['gecikmis', 'bugun', '1_7', '8_30'],
    payments: [], services: [],
    totals: { gecikmis: sifir, bugun: sifir, '1_7': sifir, '8_30': sifir },
    warnings: [],
  };
}

export interface Sahteler {
  fetch: ReturnType<typeof vi.fn<typeof fetch>>;
  query: ReturnType<typeof vi.fn<ClaudeQuery>>;
}

export function sahteleriKur(): Sahteler {
  const fetchFn = vi.fn<typeof fetch>(async (girdi) => {
    const url = String(girdi instanceof Request ? girdi.url : girdi);
    if (url.startsWith(`${SHOWCASE}/api/office/v1/finance-summary`)) return Response.json(bosFinansYaniti());
    return new Response('{}', { status: 404 });
  });
  const query = vi.fn<ClaudeQuery>(() => {
    const mesajlar = [
      { type: 'system', subtype: 'init', session_id: 'intake-oturum' },
      { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0,
        result: JSON.stringify({ guncellemeler: [], sorular: [], ozet: 'Yeni iş özeti' }) },
    ];
    const sorgu: ClaudeSorgu = { async *[Symbol.asyncIterator]() { yield* mesajlar; }, close: () => undefined };
    return sorgu;
  });
  return { fetch: fetchFn, query };
}

export async function kurulumHazirla(kok: string, yaml: (projeYolu: string) => string) {
  const proje = join(kok, 'proje');
  await mkdir(proje, { recursive: true });
  await writeFile(join(proje, 'package.json'), JSON.stringify({ name: 'proje', scripts: { dev: 'vite' } }));
  const yamlDizin = join(kok, 'yaml');
  await mkdir(yamlDizin, { recursive: true });
  const yamlYolu = join(yamlDizin, 'ofis.yaml');
  await writeFile(yamlYolu, yaml(proje));
  return { veri: join(kok, 'veri'), yamlYolu, proje };
}

const dnsYok = async (): Promise<string[]> => {
  throw Object.assign(new Error('keşif DNS çağrılmamalı'), { code: 'ENOTFOUND' });
};
const kesifDnsYok = { ns: dnsYok, mx: dnsYok, a: dnsYok, aaaa: dnsYok, cname: dnsYok };

export function hostSecenekleri(
  k: { veri: string; yamlYolu: string }, s: Sahteler, ek: Partial<HostSecenekleri> = {},
): HostSecenekleri {
  return {
    veri: k.veri,
    ortam: { OFIS_YAML: k.yamlYolu },
    yapilandirma: async (yollar, yazici) => {
      const y = new ConfigYukleyici(yollar.ofisYaml, { veriDizini: yollar.veri, yazici, onayAnahtariAl: () => ONAY_ANAHTARI });
      await y.yukle();
      return y;
    },
    servis: {
      fetchFn: s.fetch,
      cozumleFn: async () => ['93.184.216.34'],
      claudeQuery: s.query,
      runtime: null,
      showcaseAnahtarlari: new ShowcaseBellekAnahtarlari({
        [SHOWCASE_OKUMA_ANAHTARI]: 'okuma-sahte', [SHOWCASE_YAZMA_ANAHTARI]: 'yazma-sahte',
      }),
      sirOku: () => null,
      log: () => undefined,
      ghCalistirici: async () => {
        throw new Error('gh çağrılmamalı');
      },
      // Keşif kendi ağ dikişlerini okur; verilmezse sistem DNS'i ve gerçek HTTPS kullanılırdı.
      kesif: {
        cozumle: async () => ['93.184.216.34'],
        tasiyici: async () => {
          throw new Error('keşif ağı çağrılmamalı');
        },
        whoisTasiyici: async () => {
          throw new Error('whois ağı çağrılmamalı');
        },
        dns: kesifDnsYok,
      },
      // Kur bülteni ağı kapalı: testte TCMB'ye gerçek istek gitmez.
      kur: { kapali: true },
    },
    ...ek,
  };
}

export async function baglan(host: CalisanHost, temizlik: (() => unknown)[]): Promise<(method: string, params?: unknown) => Promise<Record<string, unknown>>> {
  const i = await Istemci.ac(host.yollar.hostSock);
  temizlik.push(() => i.soket.destroy());
  i.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'ui' });
  await i.bekle(1);
  let n = 0;
  return async (method, params = {}) => {
    const id = `r${++n}`;
    i.gonder({ v: 1, id, method, params });
    return (await i.bul(idIle(id))) as Record<string, unknown>;
  };
}

type Cagir = (method: string, params?: unknown) => Promise<Record<string, unknown>>;

/** İlk kurulum maskesini gerçek onay bandı RPC'siyle kaldırır (config.yenidenYukle → config.kalkanOnayla). */
export async function ilkKurulumuOnayla(cagir: Cagir): Promise<void> {
  const durum = await cagir('config.yenidenYukle', {});
  const ozet = (durum['result'] as { bekleyenOzet: string | null } | undefined)?.bekleyenOzet;
  if (typeof ozet !== 'string') throw new Error(`Bekleyen onay yok: ${JSON.stringify(durum)}`);
  const onay = await cagir('config.kalkanOnayla', { ozet, karar: 'kabul' });
  if ((onay['result'] as { uygulandi?: boolean } | undefined)?.uygulandi !== true) throw new Error(`Onay uygulanmadı: ${JSON.stringify(onay)}`);
}

export async function hostAc(sec: HostSecenekleri, temizlik: (() => unknown)[]): Promise<CalisanHost> {
  const host = await hostBaslat(sec);
  temizlik.push(() => host.kapat());
  return host;
}
