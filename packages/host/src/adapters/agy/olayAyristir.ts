// agy stream-json satır ayrıştırıcı (plan §6.2, §6.5; spike S3 §2/§3/§4/§5).
// Tüm fixture'larla (fixtures/providers/agy/*.jsonl) uyumludur; tanınmayan satır [].
import type { KosuOlayiGovdesi } from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';
import type { AyrismisOlay } from '../ortak/saglayiciTipi.js';

type AracTuru = 'command' | 'file_change' | 'read' | 'search' | 'mcp' | 'web_search' | 'subagent';
export type RetTuru = 'ask' | 'deny' | 'bilinmiyor';

const KOMUT_ARACLARI = new Set(['run_command', 'command_status', 'send_command_input']);
const OKUMA_ARACLARI = new Set(['read_file', 'view_file', 'list_dir', 'read_browser_page', 'read_resource']);
const YAZMA_ARACLARI = new Set([
  'edit_file', 'write_file', 'write_to_file', 'replace_file_content',
  'multi_replace_file_content', 'sed_file', 'notebook_edit',
]);
const ARAMA_ARACLARI = new Set(['grep_search', 'find_by_name']);
const ALT_AJAN_ARACLARI = new Set(['invoke_subagent', 'define_subagent', 'manage_subagents', 'browser_subagent']);
const MCP_ARACLARI = new Set(['call_mcp_tool', 'list_resources']);

function nesneMi(d: unknown): d is Record<string, unknown> {
  return typeof d === 'object' && d !== null && !Array.isArray(d);
}

function metin(d: unknown): string | undefined {
  return typeof d === 'string' && d.length > 0 ? d : undefined;
}

function dogalSayi(d: unknown): number | undefined {
  return typeof d === 'number' && Number.isInteger(d) && d >= 0 ? d : undefined;
}

export function aracTuruBul(ad: string): AracTuru {
  if (KOMUT_ARACLARI.has(ad)) return 'command';
  if (OKUMA_ARACLARI.has(ad)) return 'read';
  if (YAZMA_ARACLARI.has(ad)) return 'file_change';
  if (ARAMA_ARACLARI.has(ad)) return 'search';
  if (ALT_AJAN_ARACLARI.has(ad)) return 'subagent';
  if (MCP_ARACLARI.has(ad) || ad.startsWith('mcp__') || ad.startsWith('mcp_')) return 'mcp';
  if (ad === 'search_web' || ad === 'read_url_content' || ad.startsWith('browser_') || ad.endsWith('_browser_url')) {
    return 'web_search';
  }
  return 'command';
}

/** S3 §2: ask ve deny retlerini hata metninden ayırt eder. */
export function retTuruAyirt(hataMesaji: string): RetTuru | null {
  if (/Matches user-configured deny rule/i.test(hataMesaji)) return 'deny';
  if (/user denied permission/i.test(hataMesaji)) return 'ask';
  if (/permission check failed|Permission denied for/i.test(hataMesaji)) return 'bilinmiyor';
  return null;
}

function komutCikisKodu(cikti: string | undefined): number | undefined {
  if (cikti === undefined) return undefined;
  const es = /Command exited with code (\d+)\./.exec(cikti);
  if (!es?.[1]) return undefined;
  const kod = Number(es[1]);
  return Number.isInteger(kod) ? kod : undefined;
}

function aracOzeti(ad: string, toolInfo: Record<string, unknown> | undefined): string {
  const params = toolInfo && nesneMi(toolInfo['parameters']) ? toolInfo['parameters'] : undefined;
  if (params) {
    const komut = metin(params['CommandLine']) ?? metin(params['command']);
    if (komut) return komut;
    const yol = metin(params['Path']) ?? metin(params['TargetFile']) ?? metin(params['AbsolutePath']);
    if (yol) return yol;
    const sorgu = metin(params['query']) ?? metin(params['Query']) ?? metin(params['Url']);
    if (sorgu) return sorgu;
    const sunucu = metin(params['ServerName']);
    const arac = metin(params['ToolName']);
    if (sunucu && arac) return `${sunucu}/${arac}`;
  }
  return ad;
}

function reddedilenleriCikar(ham: unknown): string[] {
  if (!Array.isArray(ham)) return [];
  const sonuc: string[] = [];
  for (const oge of ham) {
    if (typeof oge === 'string' && oge.length > 0) {
      sonuc.push(oge);
    } else if (nesneMi(oge)) {
      const eylem = metin(oge['action']);
      const gorunen = metin(oge['display_name']);
      if (eylem && gorunen) sonuc.push(`${eylem}:${gorunen}`);
      else if (eylem) sonuc.push(eylem);
      else if (gorunen) sonuc.push(gorunen);
    }
  }
  return sonuc;
}

function kullanimCikar(ham: unknown): KosuOlayiGovdesi | undefined {
  if (!nesneMi(ham)) return undefined;
  const giris = dogalSayi(ham['input_tokens']);
  const cikis = dogalSayi(ham['output_tokens']);
  if (giris === undefined || cikis === undefined) return undefined;
  const onbellek = dogalSayi(ham['cache_read_tokens']);
  return { type: 'usage', in: giris, out: cikis, ...(onbellek === undefined ? {} : { cache: onbellek }) };
}

function limitHatasiMi(mesaj: string, neden: string | undefined): boolean {
  const birlesik = `${neden ?? ''} ${mesaj}`;
  return /rate[_ -]?limit|resource[_ -]?exhausted|quota|\b429\b/i.test(birlesik);
}

function sar(govde: KosuOlayiGovdesi, sessionId: string | undefined): AyrismisOlay {
  return sessionId === undefined ? { govde } : { govde, sessionId };
}

function stepUpdateAyristir(adim: Record<string, unknown>, ustOturum: string | undefined): AyrismisOlay[] {
  const sessionId = metin(adim['conversation_id']) ?? ustOturum;
  const tur = metin(adim['step_type']);
  const durum = metin(adim['state']);

  if (tur === 'agent_response') {
    const delta = metin(adim['text_delta']);
    return delta !== undefined ? [sar({ type: 'text', text: delta }, sessionId)] : [];
  }

  if (tur !== 'tool') return [];

  const toolInfo = nesneMi(adim['tool_info']) ? adim['tool_info'] : undefined;
  const ad = metin(adim['tool_name']) ?? (toolInfo ? metin(toolInfo['name']) : undefined) ?? 'tool';
  const kind = aracTuruBul(ad);
  const ozet = aracOzeti(ad, toolInfo);
  const indeks = dogalSayi(adim['step_index']);
  const araId = indeks === undefined ? undefined : `step-${indeks}`;

  if (durum === 'ACTIVE') {
    return [sar({ type: 'tool_use', phase: 'start', kind, ad, ozet, ...(araId ? { araId } : {}) }, sessionId)];
  }

  if (durum === 'DONE') {
    const cikti = toolInfo ? metin(toolInfo['output']) : undefined;
    const cikis = komutCikisKodu(cikti);
    const ok = cikis === undefined ? true : cikis === 0;
    return [sar({ type: 'tool_use', phase: 'end', kind, ad, ozet, ok, ...(araId ? { araId } : {}) }, sessionId)];
  }

  if (durum === 'ERROR') {
    const hataObj = toolInfo && nesneMi(toolInfo['error']) ? toolInfo['error'] : undefined;
    const hataMesaj = (hataObj ? metin(hataObj['message']) : undefined) ?? '';
    const retTuru = retTuruAyirt(hataMesaj);
    const reddedildi = retTuru !== null;
    const olaylar: AyrismisOlay[] = [
      sar(
        {
          type: 'tool_use', phase: 'end', kind, ad, ozet, ok: false,
          ...(araId ? { araId } : {}),
          ...(reddedildi ? { reddedildi: true } : {}),
        },
        sessionId,
      ),
    ];
    if (reddedildi) {
      const etiket = retTuru === 'deny' ? 'deny' : retTuru === 'ask' ? 'ask' : 'ret';
      olaylar.push(
        sar(
          { type: 'error', mesaj: `İzin reddedildi (${etiket}): ${ozet}`, kurtarilabilir: retTuru !== 'deny', kod: `izin_${etiket}` },
          sessionId,
        ),
      );
    }
    return olaylar;
  }

  return [];
}

function resultAyristir(sonuc: Record<string, unknown>, ustOturum: string | undefined): AyrismisOlay[] {
  const sessionId = metin(sonuc['conversation_id']) ?? ustOturum;
  const olaylar: AyrismisOlay[] = [];

  const kullanim = kullanimCikar(sonuc['usage']);
  if (kullanim) olaylar.push(sar(kullanim, sessionId));

  const durum = metin(sonuc['status']);
  const rapor = typeof sonuc['response'] === 'string' ? sonuc['response'] : '';
  const reddedilenler = reddedilenleriCikar(sonuc['denied_actions']);
  const bitisNedeni = metin(sonuc['finished_reason']);
  const hata = metin(sonuc['error']);

  if (durum === 'ERROR') {
    const mesaj = hata ?? bitisNedeni ?? 'agy koşusu hata ile bitti';
    if (limitHatasiMi(mesaj, bitisNedeni)) {
      olaylar.push(sar({ type: 'rate_limit', status: 'rejected', window: 'bilinmiyor' }, sessionId));
      olaylar.push(sar({ type: 'error', mesaj, kurtarilabilir: true, kod: 'limitli' }, sessionId));
      return olaylar;
    }
    const zamanAsimi = bitisNedeni === 'print_timeout';
    olaylar.push(
      sar(
        { type: 'error', mesaj, kurtarilabilir: zamanAsimi, ...(bitisNedeni ? { kod: bitisNedeni } : {}) },
        sessionId,
      ),
    );
    return olaylar;
  }

  // S3 §2: Çıkış 0 ve status=SUCCESS iken bile denied_actions doluysa ret olayı üret.
  if (reddedilenler.length > 0) {
    olaylar.push(
      sar(
        {
          type: 'error',
          mesaj: `İzin reddedildi (denied_actions): ${reddedilenler.join(', ')}`,
          kurtarilabilir: true,
          kod: 'izin_reddedildi',
        },
        sessionId,
      ),
    );
    olaylar.push(sar({ type: 'done', rapor, reddedilenler }, sessionId));
    return olaylar;
  }

  if (durum === 'SUCCESS') {
    olaylar.push(sar({ type: 'done', rapor }, sessionId));
  }
  return olaylar;
}

/** Tek bir agy stream-json satırını normalize olay gövdelerine çevirir. */
export function agySatirAyristir(satir: string): AyrismisOlay[] {
  const kirpilmis = satir.trim();
  if (kirpilmis.length === 0) return [];
  let veri: unknown;
  try {
    veri = JSON.parse(kirpilmis) as unknown;
  } catch {
    return [];
  }
  if (!nesneMi(veri) || kisiselAlanVarMi(veri)) return [];

  const olayTuru = metin(veri['event']);
  const ustOturum = metin(veri['conversation_id']);

  if (olayTuru === 'init') {
    const initObj = nesneMi(veri['init']) ? veri['init'] : undefined;
    const sessionId = ustOturum ?? (initObj ? metin(initObj['conversation_id']) : undefined);
    return [sar({ type: 'started' }, sessionId)];
  }
  if (olayTuru === 'step_update' && nesneMi(veri['step_update'])) {
    return stepUpdateAyristir(veri['step_update'], ustOturum);
  }
  if (olayTuru === 'result' && nesneMi(veri['result'])) {
    return resultAyristir(veri['result'], ustOturum);
  }
  return [];
}
