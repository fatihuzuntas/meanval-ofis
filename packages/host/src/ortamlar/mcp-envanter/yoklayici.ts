// Tek stdio sunucusu için JSON-RPC yoklaması: initialize → notifications/initialized → tools/list
// (+ açıkça istenirse resources/list, prompts/list). araç çağırma (call) bu modülde YOKTUR (S9 §5).
import { spawn as varsayilanSpawn, type ChildProcess } from 'node:child_process';
import { setTimeout as bekle } from 'node:timers/promises';
import { hataKisalt } from './maske.js';
import { grubuBirak, grubuIzle, grubuOldur, grupUyeSayisi } from './surec.js';
import { SAGLAYICI_CLI_ADLARI, type HamSunucu, type MCPYoklamaSonucu, type PsSatiri } from './tipler.js';
import { basename } from 'node:path';

export interface YoklayiciBaglami {
  zamanAsimiMs: number;
  kaynakListele: boolean;
  deneme: string;
  home: string;
  artikBeklemeMs: number;
  spawnFn: typeof varsayilanSpawn;
  psOku: () => Promise<PsSatiri[]>;
  /** Başlatılan her komutun basename'i (sağlayıcı CLI sayacı için). */
  baslatildi: (komut: string) => void;
}

const PROTOKOL = '2025-06-18';
const SAYFA_SINIRI = 1000;
/** Satır sonu gelmeden biriken stdout üst sınırı. */
const TAMPON_SINIRI_BAYT = 1024 * 1024;

type Bekleyen = { ok: (v: unknown) => void; red: (e: Error) => void };
const nesneMi = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export async function sunucuYokla(h: HamSunucu, b: YoklayiciBaglami): Promise<MCPYoklamaSonucu> {
  const t0 = Date.now();
  const sonuc: MCPYoklamaSonucu = { durum: 'cikti', artikSurec: 0 };
  if (h.komutYolu === null) return { durum: 'atlandi', neden: 'komut yok', artikSurec: 0 };
  if (SAGLAYICI_CLI_ADLARI.has(basename(h.komutYolu))) {
    return { durum: 'atlandi', neden: 'sağlayıcı CLI başlatılmaz', artikSurec: 0 };
  }
  if (h.projeKaynak !== undefined) {
    return { durum: 'atlandi', neden: 'proje komutu için açık onay gerekli', artikSurec: 0 };
  }
  b.baslatildi(basename(h.komutYolu));
  let cocuk: ChildProcess;
  try {
    cocuk = b.spawnFn(h.komutYolu, h.args, {
      env: {
        PATH: process.env['PATH'] ?? '/usr/bin:/bin',
        HOME: b.home,
        LANG: process.env['LANG'] ?? 'C',
        ...h.envDegerleri,
      },
      cwd: b.deneme,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    return { ...sonuc, neden: hataKisalt(`spawn: ${e instanceof Error ? e.message : 'hata'}`, b.home), sureMs: 0 };
  }
  const pgid = cocuk.pid;
  if (pgid === undefined) {
    // spawn hatası 'error' olayıyla gelir; dinleyici ekle ve sonucu bekle.
    return new Promise((coz) => {
      cocuk.once('error', (e: NodeJS.ErrnoException) => coz({ ...sonuc, neden: `spawn: ${e.code ?? 'hata'}`, sureMs: Date.now() - t0 }));
    });
  }
  grubuIzle(pgid);

  let bitti = false;
  let tampon = '';
  let sayac = 0;
  const bekleyenler = new Map<number, Bekleyen>();
  let bitir!: (durum: MCPYoklamaSonucu['durum'], neden?: string) => void;
  const bittiSozu = new Promise<void>((coz) => {
    bitir = (durum, neden) => {
      if (bitti) return;
      bitti = true;
      clearTimeout(zaman);
      sonuc.durum = durum;
      if (neden !== undefined) sonuc.neden = neden;
      coz();
    };
  });
  const zaman = setTimeout(() => bitir('zaman-asimi', `zaman aşımı ${b.zamanAsimiMs} ms`), b.zamanAsimiMs);

  const yaz = (o: unknown): void => {
    try {
      cocuk.stdin?.write(`${JSON.stringify(o)}\n`);
    } catch {
      // süreç kapanmış olabilir
    }
  };
  const istek = (method: string, params: unknown): Promise<unknown> =>
    new Promise((ok, red) => {
      const i = ++sayac;
      bekleyenler.set(i, { ok, red });
      yaz({ jsonrpc: '2.0', id: i, method, params });
    });

  cocuk.on('error', (e: NodeJS.ErrnoException) => bitir('cikti', `spawn: ${e.code ?? 'hata'}`));
  cocuk.on('exit', (kod, sinyal) => bitir('cikti', `süreç erken çıktı (kod=${String(kod)} sinyal=${String(sinyal)})`));
  cocuk.stdin?.on('error', () => undefined);
  cocuk.stderr?.on('data', () => undefined); // stderr saklanmaz (sır riski)
  cocuk.stdout?.on('data', (d: Buffer | string) => {
    if (bitti) return;
    tampon += String(d);
    let n: number;
    while ((n = tampon.indexOf('\n')) >= 0) {
      const satir = tampon.slice(0, n).trim();
      tampon = tampon.slice(n + 1);
      if (satir === '') continue;
      let m: unknown;
      try {
        m = JSON.parse(satir);
      } catch {
        continue;
      }
      if (!nesneMi(m)) continue;
      const id = m['id'];
      if (typeof id === 'number' && m['method'] === undefined) {
        const bk = bekleyenler.get(id);
        if (!bk) continue;
        bekleyenler.delete(id);
        const hata = m['error'];
        if (nesneMi(hata)) bk.red(new Error(typeof hata['message'] === 'string' ? hata['message'] : 'rpc hatası'));
        else bk.ok(m['result']);
      } else if (id !== undefined && typeof m['method'] === 'string') {
        // Sunucudan istemciye istek: desteklenmiyor (sampling/roots vb. yok).
        yaz({ jsonrpc: '2.0', id, error: { code: m['method'] === 'ping' ? 0 : -32601, message: 'desteklenmiyor' } });
      }
    }
    // Ham çıktı nedene girmez (sır riski).
    if (tampon.length > TAMPON_SINIRI_BAYT) {
      tampon = '';
      bitir('cikti', 'çıktı sınırı aşıldı');
    }
  });

  const liste = async (method: string, alan: string): Promise<unknown[]> => {
    const tum: unknown[] = [];
    let imlec: string | undefined;
    do {
      const r = await istek(method, imlec === undefined ? {} : { cursor: imlec });
      const dizi = nesneMi(r) ? r[alan] : undefined;
      if (Array.isArray(dizi)) tum.push(...dizi);
      imlec = nesneMi(r) && typeof r['nextCursor'] === 'string' ? r['nextCursor'] : undefined;
    } while (imlec !== undefined && tum.length < SAYFA_SINIRI);
    return tum;
  };

  void (async () => {
    let baslatildi = false;
    try {
      const init = await istek('initialize', {
        protocolVersion: PROTOKOL,
        capabilities: {},
        clientInfo: { name: 'ai-ofis-mcp-envanter', version: '0.1.0' },
      });
      baslatildi = true;
      const o = nesneMi(init) ? init : {};
      const bilgi = nesneMi(o['serverInfo']) ? o['serverInfo'] : {};
      if (typeof bilgi['name'] === 'string') sonuc.sunucuAdi = bilgi['name'];
      if (typeof bilgi['version'] === 'string') sonuc.surum = bilgi['version'];
      if (typeof o['protocolVersion'] === 'string') sonuc.protokol = o['protocolVersion'];
      const yet = nesneMi(o['capabilities']) ? o['capabilities'] : {};
      sonuc.yetenekler = Object.keys(yet);
      yaz({ jsonrpc: '2.0', method: 'notifications/initialized' });
      if (yet['tools'] !== undefined) {
        const t = await liste('tools/list', 'tools');
        const adlar = t.flatMap((x) => (nesneMi(x) && typeof x['name'] === 'string' ? [x['name']] : []));
        sonuc.toolSayisi = adlar.length;
        sonuc.toolAdlari = adlar;
      }
      if (b.kaynakListele && yet['resources'] !== undefined) sonuc.kaynakSayisi = (await liste('resources/list', 'resources')).length;
      if (b.kaynakListele && yet['prompts'] !== undefined) await liste('prompts/list', 'prompts');
      bitir('basladi');
    } catch (e) {
      const mesaj = hataKisalt(e instanceof Error ? e.message : 'rpc hatası', b.home);
      bitir('rpc-reddi', baslatildi ? `liste: ${mesaj}` : mesaj);
    }
  })();

  await bittiSozu;
  sonuc.sureMs = Date.now() - t0;
  grubuOldur(pgid);
  grubuBirak(pgid);
  await bekle(b.artikBeklemeMs);
  sonuc.artikSurec = await grupUyeSayisi(b.psOku, pgid);
  return sonuc;
}
