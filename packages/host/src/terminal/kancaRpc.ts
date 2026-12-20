import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  KancaKalkanSorParamsSemasi, KancaTerminalOlayParamsSemasi, TerminalKancaOlayiSemasi, TerminalKapatParamsSemasi,
  type KancaKalkanSorParams, type TerminalHassasiyeti, type TerminalKancaOlayi,
} from '@ofis/contracts';
import { z } from 'zod';
import type { KancaTokenKaynagi } from '../git/kanca.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { TERMINAL_KANCA_ONEKI } from '../ipc/kancaYetki.js';
import { IpcHatasi, type IstekBaglami } from '../ipc/tipler.js';
import { TerminalKalkani, type TerminalKalkanSecenekleri } from './kalkan.js';

type TerminalKancaSunucusu = KancaTokenKaynagi & Pick<IpcSunucusu, 'metotKaydet'>;

export interface TerminalKancaBaglamaSecenekleri extends TerminalKalkanSecenekleri {
  termId: string;
  sessionId: string;
  hassasiyet: TerminalHassasiyeti;
}

export interface TerminalKancaBagi {
  kanca: { OFIS_SOCK: string; OFIS_KANCA_TOKEN: string; OFIS_TERM_ID: string };
  temizle(): void;
}

const ALT_AJAN_SINIRI = 256;

// Chrome PostToolUse'unda istemci sekme adreslerini (köken + yol) olayın yanında yollar; olay sahneye, sekmeler
// yalnız kalkana gider.
const TerminalOlayParamsSemasi = KancaTerminalOlayParamsSemasi.extend({
  sekmeler: z.array(z.strictObject({
    tabId: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
    adres: z.string().max(2048).nullable(),
  })).max(64).optional(),
});

export interface TerminalKancaRpcSecenekleri {
  /** Ofis veri dizini (yollar.veri); kalkan host.token, veritabanları ve kosular/ için kullanır. */
  veriDizini?: string;
}

interface KancaKaydi {
  termId: string;
  sessionId: string;
  hassasiyet: TerminalHassasiyeti;
  kalkan: TerminalKalkani;
  altAjanlar: Set<string>;
  kok: string;
}

function kisa(deger: string | undefined): string | undefined {
  // eslint-disable-next-line no-control-regex -- denetim karakterleri bilerek temizlenir
  return deger?.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 120) || undefined;
}

/** Boş ve yorum satırları atlanır; ilk sözcük düz komut adı değilse (yol, atama, yorum) hedef yok (istemciyle aynı). */
export function komutAdi(komut: string): string | undefined {
  for (const satir of komut.split('\n')) {
    const ilk = /^\s*([^\s;|&]*)/.exec(satir)?.[1] ?? '';
    if (ilk === '' || ilk.startsWith('#')) continue;
    return /^[A-Za-z0-9._+-]+$/.test(ilk) ? ilk : undefined;
  }
  return undefined;
}

/** Sahne için kısa hedef: köke göreli yol, komut adı, alan adı ya da sunucu; komut metni ve dış yol yok. */
function kisaHedef({ olgular }: KancaKalkanSorParams, kok: string): string | undefined {
  const { kategori } = olgular;
  if (kategori === 'dosya' || kategori === 'arama') {
    const yol = olgular.yollar?.[0];
    if (yol === undefined || yol.startsWith('~')) return undefined;
    const fark = relative(kok, resolve(kok, yol));
    return fark === '..' || fark.startsWith('..' + sep) || isAbsolute(fark) ? undefined : kisa(fark || '.');
  }
  if (kategori === 'kabuk') {
    return olgular.komut === undefined ? undefined : kisa(komutAdi(olgular.komut));
  }
  if (kategori === 'web' && olgular.url !== undefined) {
    try { return kisa(new URL(olgular.url).hostname); } catch { return undefined; }
  }
  if (kategori === 'mcp' || kategori === 'tarayici') return kisa(olgular.mcpSunucu);
  return undefined;
}

/** Özel oturumda hedef ve (sunucu adını taşıyan) MCP araç adı sahneye gitmez. */
function ozelSuz(kayit: KancaKaydi, olay: TerminalKancaOlayi): TerminalKancaOlayi {
  if (kayit.hassasiyet === 'ozel') {
    delete olay.hedef;
    if (olay.aracAdi?.startsWith('mcp__')) delete olay.aracAdi;
  }
  return olay;
}

export function terminalKancaRpcKur(
  sunucu: TerminalKancaSunucusu, soketYolu: string, olayAl: (termId: string, olay: TerminalKancaOlayi) => void,
  rpcSec: TerminalKancaRpcSecenekleri = {},
): { bagla(sec: TerminalKancaBaglamaSecenekleri): TerminalKancaBagi } {
  if (!isAbsolute(soketYolu)) throw new Error('Terminal kanca soketi yolu mutlak olmalı');
  const kayitlar = new Map<string, KancaKaydi>();

  // Bağ termId'dedir: oturum içi /clear ya da /resume session_id'yi değiştirir (SessionStart yeniyi bildirir).
  function dogrula(baglam: IstekBaglami): KancaKaydi {
    const kayit = baglam.rol === 'kanca' && baglam.runId !== null ? kayitlar.get(baglam.runId) : undefined;
    if (kayit === undefined) throw new IpcHatasi('yetkisiz', 'Kanca bu terminal oturumuna bağlı değil');
    return kayit;
  }

  sunucu.metotKaydet('kanca.terminalOlay', (params, baglam) => {
    const cozum = TerminalOlayParamsSemasi.safeParse(params);
    if (!cozum.success) throw new IpcHatasi('gecersiz_istek', 'Terminal kanca olayı geçersiz');
    const { olay, sekmeler } = cozum.data;
    const kayit = dogrula(baglam);
    if (olay.olay === 'SessionStart' && olay.sessionId !== kayit.sessionId) {
      kayit.sessionId = olay.sessionId;
      kayit.altAjanlar.clear();
    }
    if (olay.olay === 'SubagentStart' && olay.ajanId && kayit.altAjanlar.size < ALT_AJAN_SINIRI) {
      kayit.altAjanlar.add(olay.ajanId);
    }
    if (olay.olay === 'SubagentStop' && (!olay.ajanId || !kayit.altAjanlar.delete(olay.ajanId))) return { ok: true };
    if (olay.olay === 'SessionEnd') kayit.altAjanlar.clear();
    kayit.kalkan.olayIsle(olay, sekmeler);
    olayAl(kayit.termId, ozelSuz(kayit, olay));
    return { ok: true };
  }, { roller: ['kanca'] });

  sunucu.metotKaydet('kanca.kalkanSor', (params, baglam) => {
    const cozum = KancaKalkanSorParamsSemasi.safeParse(params);
    if (!cozum.success) throw new IpcHatasi('gecersiz_istek', 'Terminal kalkan isteği geçersiz');
    const kayit = dogrula(baglam);
    const karar = kayit.kalkan.kararVer(cozum.data);
    // İstemci PreToolUse'u yalnız buraya sorar; çalışacak araç sahnede istasyona gider (reddedilen gitmez).
    if (karar.karar !== 'reddet') {
      const hedef = kisaHedef(cozum.data, kayit.kok);
      const olay = TerminalKancaOlayiSemasi.safeParse({
        olay: 'PreToolUse', sessionId: cozum.data.sessionId, aracAdi: cozum.data.aracAdi,
        kategori: cozum.data.olgular.kategori, ...(hedef === undefined ? {} : { hedef }),
      });
      if (olay.success) {
        try { olayAl(kayit.termId, ozelSuz(kayit, olay.data)); } catch { /* Sahne hatası kararı etkilemez. */ }
      }
    }
    return karar;
  }, { roller: ['kanca'] });

  return {
    bagla(sec) {
      const { termId } = TerminalKapatParamsSemasi.parse({ termId: sec.termId });
      const sessionId = KancaKalkanSorParamsSemasi.shape.sessionId.parse(sec.sessionId);
      const runId = TERMINAL_KANCA_ONEKI + termId;
      const veriDizini = sec.veriDizini ?? rpcSec.veriDizini;
      const kalkan = new TerminalKalkani({ ...sec, termId, sessionId, ...(veriDizini === undefined ? {} : { veriDizini }) });
      const kayit: KancaKaydi = { termId, sessionId, hassasiyet: sec.hassasiyet, kalkan, altAjanlar: new Set(), kok: sec.cwd };
      // Yeniden bağlama önceki token'ı ve onun açık bağlantılarını iptal eder.
      sunucu.kancaTokenIptal(runId);
      kayitlar.delete(runId);
      const token = sunucu.kancaTokenUret(runId, Number.MAX_SAFE_INTEGER);
      kayitlar.set(runId, kayit);
      return {
        kanca: { OFIS_SOCK: soketYolu, OFIS_KANCA_TOKEN: token, OFIS_TERM_ID: termId },
        temizle() {
          if (kayitlar.get(runId) !== kayit) return;
          kayitlar.delete(runId);
          sunucu.kancaTokenIptal(runId);
        },
      };
    },
  };
}
