import { isAbsolute, relative, resolve, sep } from 'node:path';
import { redact, type KosuTanimi } from '@ofis/contracts';
import {
  BETIK_DESENLERI, onekEslesir, varsayilanDesenler, type DisEylemTuru, type KalkanAyari,
} from './desenler.js';
import { komutParcalari, komutSozcukleri } from './kabuk.js';

export interface AracCagrisi {
  ad: string;
  girdi: Record<string, unknown>;
  mcpServer?: { name: string; source: string };
  blockedPath?: string;
}

export interface KalkanKarari {
  tur: DisEylemTuru;
  ozet: string;
  izinVerilemez?: true;
}

type Kapsam = Pick<KosuTanimi, 'kalkan' | 'erisim' | 'cwd'> & { ekDizinler: readonly string[] };
const YAZAN_ARACLAR = /^(write|edit|multiedit|notebookedit|apply_patch|write_file|replace|delete_file)$/i;
const YOL_ALANLARI = ['file_path', 'notebook_path', 'path', 'target_file'];
const MCP_OKUMA = /^(read|get|list|search|fetch|find|describe|inspect|view|count|status|logs?|help|docs|download|watch|monitor)(_|$)/;
const MCP_YAZMA = /(^|_)(create|add|set|update|edit|patch|write|upload|remove|delete|drop|insert|upsert|send|publish|post|deploy|restart|stop|start|execute|apply|merge|move|archive|trash|mutate|refund|charge|pay|invite|share|cancel)(_|$)/;
const CANLI_DB = /^(psql|mysql|mariadb|mongosh)$/;
const DOSYA_YAZAN = /^(rm|rmdir|unlink|touch|mkdir|tee|install|chmod|chown|truncate)$/;
const GIT_PUSH = /^git push(?:$| )/;
const COOLIFY_SILME = /(^|_)(delete|remove|drop|destroy|disable_api)(_|$)/;
const FINANS_MCP_ADI = 'ofis-finans';
const FINANS_SILME = new Set(['odeme_sil', 'fatura_toplu_gerekmez']);
const MCP_HEDEF_ALANLARI = ['uuid', 'name', 'project_uuid', 'app_uuid', 'app_uuids', 'key', 'id'];

function metin(ham: unknown): string | undefined {
  return typeof ham === 'string' ? ham : undefined;
}

function mcpParcala(arac: AracCagrisi): { sunucu: string; hamSunucu: string; ad: string } | undefined {
  const [, hamSunucu, hamArac] = /^mcp__(.+?)__(.+)$/i.exec(arac.ad) ?? [];
  if (!hamArac || !hamSunucu) return;
  const sunucu = (arac.mcpServer?.name ?? hamSunucu).toLowerCase();
  const ad = hamArac.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replaceAll('-', '_');
  return { sunucu, hamSunucu, ad };
}

function finansSilmeMi(mcp: { sunucu: string; hamSunucu: string; ad: string } | undefined): boolean {
  return mcp !== undefined && (mcp.sunucu === FINANS_MCP_ADI || mcp.hamSunucu.toLowerCase() === FINANS_MCP_ADI)
    && FINANS_SILME.has(mcp.ad);
}

function disarida(yol: string, t: Kapsam): boolean {
  if (/[$\x60*?[\]{}]/.test(yol) || yol.startsWith('~')) return true;
  const hedef = resolve(t.cwd, yol);
  return ![t.cwd, ...t.ekDizinler].some(kok => {
    const fark = relative(kok, hedef);
    return fark !== '..' && !fark.startsWith('..' + sep) && !isAbsolute(fark);
  });
}

function mcpTuru(arac: AracCagrisi, ayar: KalkanAyari): DisEylemTuru | undefined {
  const parca = mcpParcala(arac);
  if (!parca) return;
  const { sunucu, hamSunucu, ad } = parca;
  if (FINANS_SILME.has(ad) && (sunucu === FINANS_MCP_ADI || hamSunucu.toLowerCase() === FINANS_MCP_ADI)) return 'silme.kalici';
  // Diğer ofis-finans araçları yalnız host'un koşuya bağladığı SDK sunucusundan gelince serbesttir (ad ve kaynak
  // uyuşmalı); kaynak eksik ya da çelişkiliyse sıradan MCP sınıflandırmasına düşer.
  if (arac.mcpServer?.source === 'sdk' && sunucu === FINANS_MCP_ADI && hamSunucu.toLowerCase() === FINANS_MCP_ADI) return;
  const eylemler = ['action', 'operation', 'method'].map(alan => metin(arac.girdi[alan])?.trim().toLowerCase().replaceAll('-', '_'))
    .filter((eylem): eylem is string => Boolean(eylem));
  const eylem = eylemler.join('_');
  const coolify = /^coolify/.test(sunucu) || /^coolify/i.test(hamSunucu);
  const dis = arac.mcpServer?.source === 'claudeai' || coolify || /^supabase/.test(sunucu) || /^supabase/i.test(hamSunucu) ||
    (ayar.disMcp ?? []).some(s => s.toLowerCase() === sunucu || s.toLowerCase() === hamSunucu.toLowerCase());
  if (ayar.cikar?.includes('mcp.dis') || ayar.cikar?.includes(sunucu) || ayar.cikar?.includes(arac.ad)) return;
  if (coolify && ['path', 'endpoint', 'url'].some(alan => {
    const yol = metin(arac.girdi[alan]);
    return yol !== undefined && /\/(deploy|restart|stop|start)(?:[/?#]|$)/i.test(yol);
  })) return 'mcp.dis';
  if (eylemler.length && eylemler.every(e => (MCP_OKUMA.test(e) || e === 'head' || e === 'options') &&
      !MCP_YAZMA.test(e)) && !MCP_YAZMA.test(ad)) return;
  if (MCP_OKUMA.test(ad) && !MCP_YAZMA.test(ad) && !eylem) return;
  if (/\bexecute_sql\b/.test(ad)) {
    const sorgu = metin(arac.girdi.query ?? arac.girdi.sql);
    if (sorgu && /^\s*(select|show)\b/i.test(sorgu) &&
        !/\b(insert|update|delete|drop|alter|create|truncate|copy|grant|revoke|call|into)\b/i.test(sorgu)
        && !/[;()]/.test(sorgu.trim().replace(/;$/, ''))) return;
  }
  if (!dis && (arac.mcpServer || !MCP_YAZMA.test(ad) && !(eylem && MCP_YAZMA.test(eylem)))) return;
  const isim = eylem ? ad + '_' + eylem : ad;
  // Coolify silme eylemleri kartta "Kalıcı silme" etiketiyle görünür.
  if (coolify && COOLIFY_SILME.test(isim)) return 'silme.kalici';
  if (/send|send_mail|send_email/.test(isim) && /gmail|mail|telegram|slack|sms|twilio/.test(sunucu + '_' + isim)) return 'mesaj';
  if (/stripe|payment|odeme/.test(sunucu + '_' + isim) && /create|charge|refund|confirm|pay/.test(isim)) return 'odeme';
  return 'mcp.dis';
}

/** Finans silme/toplu kartı: hedef alacak ya da toplu kart, kalem özeti ve gerekçe (onaylayan neyi onayladığını görür). */
function finansOzeti(arac: AracCagrisi, ad: string): string {
  const g = arac.girdi;
  const sayi = (ham: unknown) => (typeof ham === 'number' && Number.isInteger(ham) ? String(ham) : '?');
  const alanlar = ad === 'odeme_sil'
    ? ['Açık alacak silme', `müşteri=${metin(g.musteriId) ?? '?'}`, `alacak=${metin(g.odemeId) ?? '?'}`, `sebep: ${metin(g.sebep) ?? '?'}`]
    : ['Toplu "fatura gerekmez"', `kart=${sayi(g.oneriId)}`, `kalem özeti=${metin(g.kalemOzeti) ?? '?'}`,
      `gerekçe: ${metin(g.gerekce) ?? '?'}`];
  return redact(alanlar.join(' · ')).slice(0, 1000);
}

/** Kart özeti: araç adı, eylem ve hedef kimliği (onaylayan neyi onayladığını görür). */
function mcpOzeti(arac: AracCagrisi): string {
  const deger = (ham: unknown) => Array.isArray(ham)
    ? ham.filter((x): x is string => typeof x === 'string').join(',') || undefined : metin(ham)?.trim() || undefined;
  const eylem = ['action', 'operation', 'method'].map(alan => deger(arac.girdi[alan])).filter(Boolean).join(' ');
  const hedef = MCP_HEDEF_ALANLARI.flatMap(alan => {
    const d = deger(arac.girdi[alan]);
    return d === undefined ? [] : [alan + '=' + d];
  }).join(' ');
  return redact([arac.ad, eylem, hedef].filter(Boolean).join(' · ')).slice(0, 200);
}

function urlTuru(komut: string): DisEylemTuru | undefined {
  if (!/^curl(?: |$)/.test(komut)) return;
  const method = /(?:^| )(?:(?:-X|--request[= ]+)(?: +)?)([A-Z]+)(?: |$)/i.exec(komut)?.[1]?.toUpperCase();
  const yazma = method ? !['GET', 'HEAD', 'OPTIONS'].includes(method)
    : !/(?:^| )(?:-G|--get)(?: |$)/.test(komut) &&
    /(?:^| )(-[dFT]\S*|--(?:data\S*|form\S*|upload-file))(?:=|\s|$)/.test(komut);
  if (/api\.telegram\.org\/[^ ]*\/(?:send|edit|delete)|hooks\.slack\.com\/services\//i.test(komut) ||
      yazma && /api\.twilio\.com\/|api\.sendgrid\.com\//i.test(komut)) return 'mesaj';
  if (yazma && /api\.stripe\.com\/|api\.paypal\.com\//i.test(komut)) return 'odeme';
  if (yazma && /\.supabase\.co\//i.test(komut)) return 'db.canli';
  if (/\b(?:deploy|restart|stop)(?:[/? ]|$)/.test(komut) && /\/api\/v[0-9]+\/|coolify/i.test(komut)) return 'deploy';
  return undefined;
}

function yerelDbMi(sozler: readonly string[]): boolean {
  const hostlar: string[] = [];
  for (let i = 1; i < sozler.length; i++) {
    const soz = sozler[i] ?? '';
    if (soz === '-h' || soz === '--host') hostlar.push(sozler[++i] ?? '');
    else if (soz.startsWith('--host=')) hostlar.push(soz.slice(7));
    else if (soz.startsWith('-h')) hostlar.push(soz.slice(2));
    else if (/:\/\/|(?:^|\s)(?:host|hostaddr|service|servicefile)\s*=|\$/.test(soz)) return false;
  }
  return hostlar.length === 1 && /^(localhost|127\.0\.0\.1|::1)$/i.test(hostlar[0] ?? '');
}

function komutTuru(sozler: string[], ayar: KalkanAyari): DisEylemTuru | undefined {
  const komut = sozler.join(' ');
  const ozel = (ayar.ekKomutlar ?? []).find(d => d.startsWith('regex:')
    ? new RegExp(d.slice(6)).test(komut) : onekEslesir(komut, d));
  if (ozel !== undefined) return 'mcp.dis';
  const varsayilan = varsayilanDesenler(ayar).find(d => onekEslesir(komut, d.onek));
  if (varsayilan) return varsayilan.tur;
  const betik = BETIK_DESENLERI.find(([d, tur]) => !ayar.cikar?.includes(tur) &&
    !ayar.cikar?.includes('regex:' + d) && new RegExp(d).test(komut));
  if (betik) return betik[1];
  const ad = sozler[0];
  if (ad && !ayar.cikar?.includes(ad) && !ayar.cikar?.includes('db.canli') &&
      CANLI_DB.test(ad) && !yerelDbMi(sozler)) return 'db.canli';
  if (!ayar.cikar?.includes('deploy') &&
      ((ad === 'vercel' || ad === 'netlify') && sozler.includes('--prod') ||
        ad === 'flyctl' && sozler.includes('deploy'))) return 'deploy';
  const url = urlTuru(komut);
  return url && !ayar.cikar?.includes(url) ? url : undefined;
}

const OZEL_AKISLAR = new Set(['/dev/null', '/dev/stdout', '/dev/stderr']);

function yolHedefleri(parcalar: readonly string[][]): string[] {
  const yollar: string[] = [];
  for (const parca of parcalar) {
    for (const [i, soz] of parca.entries()) {
      const hedef = parca[i + 1];
      if (/^(?:>|>>|>\|)$/.test(soz) && hedef && !hedef.startsWith('&') && !OZEL_AKISLAR.has(hedef)) {
        yollar.push(hedef);
      }
    }
    const [ad, ...args] = komutSozcukleri(parca);
    if (!ad) continue;
    const hedefler = args.filter(arg => !arg.startsWith('-'));
    if (DOSYA_YAZAN.test(ad) || ad === 'mv') yollar.push(...hedefler);
    if (ad === 'cp' && hedefler.length > 1) yollar.push(hedefler.at(-1)!);
    if (ad === 'dd') yollar.push(...args.filter(arg => arg.startsWith('of=')).map(arg => arg.slice(3)));
    if (ad === 'curl' || ad === 'wget') {
      const ciktiBayragi = ad === 'curl' ? '-o' : '-O';
      for (const [i, arg] of args.entries()) {
        const sonraki = args[i + 1];
        if ((arg === ciktiBayragi || arg === '--output' || arg === '--output-document') && sonraki && sonraki !== '-') {
          yollar.push(sonraki);
        }
        if (arg.startsWith('--output=') || arg.startsWith('--output-document=')) yollar.push(arg.split('=', 2)[1] ?? '');
        if (arg.startsWith(ciktiBayragi) && arg.length > ciktiBayragi.length) yollar.push(arg.slice(ciktiBayragi.length));
      }
    }
    if ((ad === 'sed' || ad === 'perl') && args.some(arg => arg.startsWith('-i'))) yollar.push(...hedefler.slice(1));
    if (ad === 'cd' && hedefler[0]) yollar.push(hedefler[0]);
  }
  return yollar;
}

export function aracYollari(arac: AracCagrisi): string[] {
  if (arac.ad === 'Bash' && typeof arac.girdi.command === 'string') return yolHedefleri(komutParcalari(arac.girdi.command));
  if (!YAZAN_ARACLAR.test(arac.ad)) return [];
  return YOL_ALANLARI.map(alan => arac.girdi[alan]).filter((yol): yol is string => typeof yol === 'string');
}

// Sınıflandırma saftır; gerçek dosya yolu denetimi adaptör sınırında yapılır.
export function degerlendir(arac: AracCagrisi, t: Kapsam, ayar: KalkanAyari = {}): KalkanKarari | undefined {
  if (t.erisim === 'aracsiz') return;
  // ofis-finans kalıcı silme araçları kalkan kapalı olsa bile onay kartı ister (spike S15).
  const finans = mcpParcala(arac);
  if (finans !== undefined && finansSilmeMi(finans)) return { tur: 'silme.kalici', ozet: finansOzeti(arac, finans.ad) };
  if (!t.kalkan) return;
  if (arac.blockedPath || aracYollari(arac).some(yol => disarida(yol, t))) {
    return { tur: 'silme.kalici', ozet: 'Çalışma klasörü dışında yazma veya silme', izinVerilemez: true };
  }
  return eylemTuru(arac, ayar);
}

/** Yol denetimi olmadan dış eylem sınıflandırması (terminal kök dışı yazmaya izin verdiğinde de dar küme sorsun). */
export function eylemTuru(arac: AracCagrisi, ayar: KalkanAyari = {}): KalkanKarari | undefined {
  if (arac.ad === 'Bash') {
    const komut = metin(arac.girdi.command);
    if (!komut) throw new Error('Kalkan komut girdisi eksik');
    const tur = komutParcalari(komut).map(parca => {
      const sozler = komutSozcukleri(parca);
      return komutTuru(sozler, ayar);
    }).find(Boolean);
    if (tur) return { tur, ozet: redact(komut).slice(0, 2000) };
  }
  const tur = mcpTuru(arac, ayar);
  return tur ? { tur, ozet: mcpOzeti(arac) } : undefined;
}

export function pushIcerir(komut: string): boolean {
  return komutParcalari(komut).some(p => GIT_PUSH.test(komutSozcukleri(p).join(' ')));
}
