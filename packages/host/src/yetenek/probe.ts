// Probe üretimi: S9 MCP envanterinden (sıfır token) ve enjekte edilen özellik yoklayıcıdan.
// Sağlayıcı CLI'ı burada çalıştırılmaz; yoklama prompt göndermez (plan §23.4).
import { createHash } from 'node:crypto';
import type { KanitDuzeyi, ProbeDurumu, YetenekKaynagi, YetenekSaglayici } from '@ofis/contracts';
import type { MCPKaydi } from '../ortamlar/mcp-envanter/index.js';
import { gomuluCoolifyMi, kanitHazir, type CoolifyKaniti } from './coolifyKanit.js';
import type { ProbeGirdisi } from './depo.js';
import { MCP_KATALOGU, YETENEK_KATALOGU } from './katalog.js';

export const VARSAYILAN_HESAP_REFI = 'varsayilan';

export interface ProbeBaglami {
  simdi: number;
  accountRef?: string;
  providerVersion: string | null;
}

/** Yapılandırma kimliği (sırsız): sunucu adı/taşıyıcı/komut/maskeli argv/env anahtarları/devre dışı. */
export function mcpProfilHashi(saglayici: YetenekSaglayici, kayitlar: readonly MCPKaydi[]): string {
  const satirlar = kayitlar
    .filter((k) => k.saglayici === saglayici)
    .map((k) => [k.ad, k.tasiyici, k.komut ?? '', k.argvMaskeli.join(' '), k.envAnahtarlari.join(','), k.devreDisi ? 'd' : 'e'].join('|'))
    .sort();
  return `mcp:${createHash('sha256').update(satirlar.join('\n')).digest('hex')}`;
}

type NedenKodu = 'eslesme-yok' | 'basladi' | 'devre-disi' | 'rpc-reddi' | 'uzak' | 'zaman-asimi' | 'cikti' | 'arac-yok';

const KANIT_YOK: CoolifyKaniti = { paket: false, panel: false };

/** Claude Coolify: global envanter değil, gömülü paket + panel kanıtı (coolifyKanit.ts). */
function gomuluCoolifyProbesi(k: CoolifyKaniti, profileHash: string, b: ProbeBaglami): ProbeGirdisi {
  const hazir = kanitHazir(k);
  return {
    capabilityId: 'coolify',
    provider: 'claude',
    accountRef: b.accountRef ?? VARSAYILAN_HESAP_REFI,
    model: null,
    transport: 'cli',
    providerVersion: b.providerVersion,
    profileHash,
    status: hazir ? 'available' : 'missing',
    evidenceLevel: 'yardim_dokuman',
    evidenceRef: 'gomulu/claude/coolify',
    observedAt: b.simdi,
    result: { neden: hazir ? 'gomulu' : k.paket ? 'panel-yok' : 'paket-yok', gomulu: true, paket: k.paket, panel: k.panel, kaynak: 'cli' },
  };
}

/**
 * Bir MCP yeteneği için, o sağlayıcının envanter kayıtlarından tek probe girdisi. Claude Coolify istisnadır:
 * `coolify` kanıtı verilmezse "eksik" yazılır.
 */
export function mcpProbeleriUret(
  saglayici: YetenekSaglayici,
  kayitlar: readonly MCPKaydi[],
  b: ProbeBaglami,
  coolify: CoolifyKaniti = KANIT_YOK,
): ProbeGirdisi[] {
  const profileHash = mcpProfilHashi(saglayici, kayitlar);
  const buSaglayici = kayitlar.filter((k) => k.saglayici === saglayici);
  const cikti: ProbeGirdisi[] = [];
  for (const m of MCP_KATALOGU) {
    if (!m.saglayicilar.includes(saglayici)) continue;
    if (gomuluCoolifyMi(saglayici, m.id)) {
      cikti.push(gomuluCoolifyProbesi(coolify, profileHash, b));
      continue;
    }
    const eslesen = buSaglayici.filter((k) => m.desen.test(k.ad) || m.desen.test(k.yoklama.sunucuAdi ?? ''));
    const baslayan = eslesen.filter((k) => !k.devreDisi && k.yoklama.durum === 'basladi' && (k.yoklama.toolSayisi ?? 0) > 0);
    let status: ProbeGirdisi['status'];
    let neden: NedenKodu;
    if (eslesen.length === 0) [status, neden] = ['missing', 'eslesme-yok'];
    else if (baslayan.length > 0) [status, neden] = ['available', 'basladi'];
    else if (eslesen.every((k) => k.devreDisi)) [status, neden] = ['blocked', 'devre-disi'];
    else if (eslesen.some((k) => k.yoklama.durum === 'rpc-reddi')) [status, neden] = ['blocked', 'rpc-reddi'];
    else if (eslesen.some((k) => k.yoklama.durum === 'basladi')) [status, neden] = ['unknown', 'arac-yok'];
    else if (eslesen.some((k) => k.tasiyici !== 'stdio')) [status, neden] = ['unknown', 'uzak'];
    else if (eslesen.some((k) => k.yoklama.durum === 'zaman-asimi')) [status, neden] = ['unknown', 'zaman-asimi'];
    else [status, neden] = ['unknown', 'cikti'];
    cikti.push({
      capabilityId: m.id,
      provider: saglayici,
      accountRef: b.accountRef ?? VARSAYILAN_HESAP_REFI,
      model: null,
      transport: 'cli',
      providerVersion: b.providerVersion,
      profileHash,
      status,
      // Yalnız araç listesi görüldü; gerçek iş sonucu yok → "denendi" değil.
      evidenceLevel: 'yardim_dokuman',
      evidenceRef: `mcp-envanter/${saglayici}/${m.id}`,
      observedAt: b.simdi,
      result: {
        neden,
        eslesen: eslesen.length,
        baslayan: baslayan.length,
        toolSayisi: baslayan.reduce((t, k) => t + (k.yoklama.toolSayisi ?? 0), 0),
        yazmaYetenekli: eslesen.some((k) => k.yazmaYetenekli),
        genisletilmemis: eslesen.some((k) => k.genisletilmemisDegisken),
        kaynak: 'cli',
      },
    });
  }
  return cikti;
}

/** Tek özellik anahtarının kanıt ayrıntısı; verilmeyen alan varsayılana düşer. */
export interface OzellikAyrintisi {
  kanit?: KanitDuzeyi;
  kaynak?: YetenekKaynagi;
  /** Varsayılan: listedeyse available, değilse missing. */
  durum?: ProbeDurumu;
}

/** Sağlayıcının prompt göndermeyen yardım/özellik yoklaması sonucu. `null` = yoklama desteklenmiyor. */
export interface OzellikSonucu {
  surum: string | null;
  ozellikler: readonly string[];
  /** Yoklayıcının karar verebildiği anahtarlar; verilmişse dışındakiler için probe yazılmaz. */
  denetlenen?: readonly string[];
  ayrinti?: Readonly<Record<string, OzellikAyrintisi>>;
  /** Yüzeye çıkacak yoklama hataları (sabit metin; ham CLI çıktısı yok). */
  hatalar?: readonly string[];
}
export type OzellikYoklayici = (saglayici: YetenekSaglayici) => Promise<OzellikSonucu | null>;

export function ozellikProbeleriUret(
  saglayici: YetenekSaglayici,
  sonuc: OzellikSonucu,
  b: ProbeBaglami,
): ProbeGirdisi[] {
  const profileHash = `oz:${createHash('sha256').update(`${saglayici}|${sonuc.surum ?? ''}|${[...sonuc.ozellikler].sort().join(',')}`).digest('hex')}`;
  const var_ = new Set(sonuc.ozellikler);
  const denetlenen = sonuc.denetlenen === undefined ? null : new Set(sonuc.denetlenen);
  const cikti: ProbeGirdisi[] = [];
  for (const satir of YETENEK_KATALOGU) {
    const g = satir.gereksinim[saglayici];
    if (g?.tur !== 'ozellik') continue;
    // Eşlenmeyen anahtar "eksik" değildir: probe yazılmaz, hücre "test edilmedi" kalır.
    if (denetlenen !== null && !denetlenen.has(g.anahtar)) continue;
    const a = sonuc.ayrinti?.[g.anahtar] ?? {};
    cikti.push({
      capabilityId: satir.id,
      provider: saglayici,
      accountRef: b.accountRef ?? VARSAYILAN_HESAP_REFI,
      model: null,
      transport: 'cli',
      providerVersion: sonuc.surum,
      profileHash,
      status: a.durum ?? (var_.has(g.anahtar) ? 'available' : 'missing'),
      evidenceLevel: a.kanit ?? 'yardim_dokuman',
      evidenceRef: `ozellik/${saglayici}/${g.anahtar}`,
      observedAt: b.simdi,
      result: { ozellik: g.anahtar, bulundu: var_.has(g.anahtar), kaynak: a.kaynak ?? 'cli' },
    });
  }
  return cikti;
}

/**
 * Süre bütçesi aşılınca test edilemeyen adımın kayıtları: durum `unknown`, kaynak `zaman_asimi`.
 * `mcp`: sağlayıcının MCP katalog satırları; `ozellik`: yerleşik özellik satırları.
 */
export function zamanAsimiProbeleri(saglayici: YetenekSaglayici, tur: 'mcp' | 'ozellik', b: ProbeBaglami): ProbeGirdisi[] {
  const kimlikler = tur === 'mcp'
    ? MCP_KATALOGU.filter((m) => m.saglayicilar.includes(saglayici)).map((m) => m.id)
    : YETENEK_KATALOGU.filter((k) => k.gereksinim[saglayici]?.tur === 'ozellik').map((k) => k.id);
  return kimlikler.map((capabilityId) => ({
    capabilityId,
    provider: saglayici,
    accountRef: b.accountRef ?? VARSAYILAN_HESAP_REFI,
    model: null,
    transport: 'cli',
    providerVersion: b.providerVersion,
    profileHash: `zaman:${tur}`,
    status: 'unknown',
    evidenceLevel: 'tahmin',
    evidenceRef: `zaman-asimi/${saglayici}/${tur}`,
    observedAt: b.simdi,
    result: { kaynak: 'zaman_asimi', adim: tur },
  }));
}
