import { chmod } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { PROTOKOL_SURUMU, TARAYICI_SUNUCUSU, TerminalKancaOlayiSemasi } from '@ofis/contracts';
import { atomikYaz } from '../ipc/token.js';
import { GUVENILIR_BAGLAM, SATIR_SONU } from './kalkanIlan.js';

export async function terminalKancaIstemcisiYaz(dizin: string): Promise<string> {
  if (!isAbsolute(dizin)) throw new Error('Terminal kanca dizini mutlak olmalı');
  const yol = join(dizin, 'kanca-istemci.mjs');
  await atomikYaz(yol, terminalKancaIstemcisiKaynagi());
  await chmod(yol, 0o700);
  return yol;
}

/** Betik yalnız Node çekirdek modülleriyle çalışır. */
export function terminalKancaIstemcisiKaynagi(): string {
  return String.raw`import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const SURUM = ${PROTOKOL_SURUMU};
const OLAYLAR = new Set(${JSON.stringify(TerminalKancaOlayiSemasi.shape.olay.options)});
const TARAYICI = ${JSON.stringify(TARAYICI_SUNUCUSU)};
const DOSYA_YOLLARI = ['file_path', 'notebook_path', 'path', 'target_file'];
const DOSYA_ARACLARI = /^(Read|Edit|MultiEdit|Write|NotebookEdit|apply_patch|write_file|replace|delete_file)$/i;
// Sonucunda eklentinin sekme bağlamını taşıyan Chrome araçları (sayfa metni okuyanlar değil).
const GUVENILIR_BAGLAM = new Set(${JSON.stringify([...GUVENILIR_BAGLAM])});
const { OFIS_SOCK: soketYolu, OFIS_KANCA_TOKEN: token, OFIS_TERM_ID: termId, CLAUDE_PROJECT_DIR: proje } = process.env;
const ULASILAMADI = 'Ofis kalkanına ulaşılamadı';
const GECERSIZ = 'Araç girdisi Ofis kalkanında doğrulanamadı';
const COZULEMEDI = 'Ofis kalkanı isteği çözemedi';
const HOST_REDDI = 'Ofis kalkanı isteği reddetti';
/** Host yanıt verdi ama karar vermedi (hata, el sıkışma reddi, sürüm uyuşmazlığı): ret. */
const RED = { karar: 'reddet', gerekce: HOST_REDDI };
// ayar.json olay adını argüman verir; stdin okunamasa da PreToolUse açık ret alır.
const BEKLENEN = OLAYLAR.has(process.argv[2]) ? process.argv[2] : undefined;
let yazildi = false;

function kimlik(deger, sinir) {
  if (typeof deger === 'string' && deger.length <= sinir && /^[a-z0-9_.:-]+$/i.test(deger)) return deger;
}

function metin(deger, sinir) {
  if (typeof deger !== 'string') return undefined;
  if (deger.length > sinir || deger.includes('\0')) throw new Error(GECERSIZ);
  return deger;
}

function kisa(deger) {
  return typeof deger === 'string' ? deger.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 120) || undefined : undefined;
}

function kategoriBul(ad, sunucu, girdi) {
  if (sunucu?.toLowerCase() === TARAYICI || ad === TARAYICI) return 'tarayici';
  if (sunucu) return 'mcp';
  // command taşıyan her araç kabuktur (Monitor ve ileride gelecekler); SlashCommand'ın değeri sohbet komutudur.
  if (ad === 'Bash' || ad === 'Monitor' || (ad !== 'SlashCommand' && typeof girdi.command === 'string')) return 'kabuk';
  if (DOSYA_ARACLARI.test(ad)) return 'dosya';
  if (ad === 'Glob' || ad === 'Grep') return 'arama';
  if (ad === 'WebFetch' || ad === 'WebSearch') return 'web';
  if (ad === 'Agent' || ad === 'Task') return 'altAjan';
  if (ad === 'EnterPlanMode' || ad === 'ExitPlanMode' || ad === 'TodoWrite') return 'plan';
  return 'diger';
}

function hamYollar(girdi, alanlar) {
  return alanlar.flatMap(alan => {
    const deger = girdi[alan];
    return Array.isArray(deger) ? deger.filter(yol => typeof yol === 'string')
      : typeof deger === 'string' ? [deger] : [];
  });
}

function olguYollari(yollar, cwd) {
  if (yollar.length > 20) throw new Error(GECERSIZ);
  // Mutlak girdiyi olduğu gibi koru, gerçek yolu host çözer.
  return yollar.map(yol => metin(typeof cwd === 'string' && isAbsolute(cwd) && !isAbsolute(yol) && !yol.startsWith('~')
    ? cwd + '/' + yol : yol, 4096));
}

function olgulariAl(ham, ad, kategori, sunucu, arac, girdi) {
  const olgular = { kategori };
  if (kategori === 'kabuk') {
    olgular.komut = metin(girdi.command, 64000);
    // Göreli yollar host'ta gerçek çağrı dizinine göre çözülür.
    if (typeof ham.cwd === 'string' && isAbsolute(ham.cwd)) olgular.cwd = metin(ham.cwd, 4096);
  }
  if (kategori === 'dosya') olgular.yollar = olguYollari(hamYollar(girdi, DOSYA_YOLLARI), ham.cwd);
  if (kategori === 'arama' && hamYollar(girdi, DOSYA_YOLLARI).length > 0) {
    olgular.yollar = olguYollari(hamYollar(girdi, DOSYA_YOLLARI), ham.cwd);
  }
  if (ad === 'WebFetch') olgular.url = metin(girdi.url, 4096);
  if (kategori === 'mcp' || kategori === 'tarayici') {
    olgular.mcpSunucu = sunucu;
    // Eylem düşürülmez: host, SDK kalkanıyla aynı ham değeri sınıflar.
    olgular.eylem = metin(girdi.action, 200);
    olgular.islem = metin(girdi.operation, 200);
    olgular.yontem = metin(girdi.method, 200);
    if (/^claude_ai_/i.test(sunucu ?? '')) olgular.mcpKaynagi = 'claudeai';
    // Komutlu MCP aracı: host veri dizini ve atıf denetimini uygular, en az onay ister.
    if (typeof girdi.command === 'string') olgular.komut = metin(girdi.command, 64000);
  }
  if (kategori === 'mcp' && /^coolify/i.test(sunucu)) {
    for (const aday of [girdi.path, girdi.endpoint, girdi.url]) {
      const eylem = typeof aday === 'string' && /\/(deploy|restart|stop|start)(?:[/?#]|$)/i.exec(aday)?.[1];
      if (eylem) olgular.url = '/' + eylem;
    }
  }
  if (kategori === 'tarayici') {
    // Chrome için eylem cihaz seçimini, işlem sekme kimliğini taşır.
    olgular.eylem = arac === 'select_browser' ? kimlik(girdi.deviceId, 64) : olgular.eylem;
    olgular.islem = typeof girdi.tabId === 'number' && Number.isSafeInteger(girdi.tabId)
      ? String(girdi.tabId) : kimlik(girdi.tabId, 15);
    if (arac === 'navigate') olgular.url = metin(girdi.url, 4096);
    // İlan kipi: satır sonlu ya da denetim karakterli yazı (Enter/Tab formu gönderebilir) ve metin dışı değer
    // onaya düşer; metin host'a gitmez.
    const eylem = typeof girdi.action === 'string' ? girdi.action.trim().toLowerCase() : '';
    if (arac === 'computer' && eylem === 'type' && (typeof girdi.text !== 'string' || /[\x00-\x1f\x7f]/.test(girdi.text))) {
      olgular.yontem = ${JSON.stringify(SATIR_SONU)};
    }
    if (arac === 'file_upload' || arac === 'upload_image') {
      olgular.yollar = olguYollari(hamYollar(girdi, ['paths', 'path', 'file_path', 'filePath', 'filePaths', 'imagePath']), ham.cwd);
    }
  }
  if (typeof ham.blocked_path === 'string') olgular.engelliYol = metin(ham.blocked_path, 4096);
  return olgular;
}

function goreliHedef(yol, cwd) {
  const kok = proje || cwd;
  if (!yol || yol.startsWith('~') || typeof kok !== 'string' || !isAbsolute(kok)) return;
  const fark = relative(kok, resolve(cwd || kok, yol));
  if (fark !== '..' && !fark.startsWith('..' + sep) && !isAbsolute(fark)) return kisa(fark || '.');
}

/** Boş ve yorum satırları atlanır; ilk sözcük düz komut adı değilse (yol, atama, yorum) hedef yok. */
function komutAdi(komut) {
  for (const satir of komut.split('\n')) {
    const ilk = /^\s*([^\s;|&]*)/.exec(satir)?.[1] ?? '';
    if (ilk === '' || ilk.startsWith('#')) continue;
    return /^[A-Za-z0-9._+-]+$/.test(ilk) ? ilk : undefined;
  }
}

function hedefBul(kategori, sunucu, girdi, cwd) {
  if (kategori === 'dosya' || kategori === 'arama') return goreliHedef(hamYollar(girdi, DOSYA_YOLLARI)[0], cwd);
  if (kategori === 'kabuk') {
    // Yalnız komut adı (kancaRpc.komutAdi ile aynı kural); açıklama ve yorum serbest metindir, gitmez.
    return typeof girdi.command === 'string' ? kisa(komutAdi(girdi.command)) : undefined;
  }
  if (kategori === 'web' && typeof girdi.url === 'string') {
    try { return kisa(new URL(girdi.url).hostname); } catch { return undefined; }
  }
  if (kategori === 'mcp' || kategori === 'tarayici') return kisa(sunucu ?? TARAYICI);
  if (kategori === 'altAjan') return kisa(kimlik(girdi.subagent_type, 120));
}

function chromeSecildi(yanit) {
  if (yanit?.isError === true) return false;
  const parcalar = Array.isArray(yanit) ? yanit : Array.isArray(yanit?.content) ? yanit.content : [yanit];
  return parcalar.some(parca => {
    const metin = typeof parca === 'string' ? parca : parca?.text;
    return typeof metin === 'string' && /^\s*Selected browser\b/.test(metin);
  });
}

function sonucMetinleri(yanit) {
  const parcalar = Array.isArray(yanit) ? yanit : Array.isArray(yanit?.content) ? yanit.content : [yanit];
  return parcalar.flatMap(parca => {
    const metin = typeof parca === 'string' ? parca : parca?.text;
    return typeof metin === 'string' ? [metin] : [];
  });
}

/** Yalnız http(s) köken + yol; sorgu, parça ve kimlik bilgisi gitmez. Çözülemeyen adres bilinmiyor (null). */
function sekmeAdresi(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username !== '' || u.password !== '') return null;
  const adres = u.protocol + '//' + u.host + u.pathname;
  return adres.length <= 2048 ? adres : null;
}

function sekmeNo(deger) {
  const sayi = typeof deger === 'string' && /^\d{1,15}$/.test(deger) ? Number(deger) : deger;
  if (typeof sayi === 'number' && Number.isSafeInteger(sayi) && sayi >= 0) return sayi;
}

/**
 * Kalkanın ilan kipi için sekme → adres; host'un SDK kalkanıyla aynı güven kuralı: yalnız sekme bağlamı taşıyan
 * araçların sonucu, metnin son "Tab Context:" bloğu, sekme listesi JSON'u ve navigate sonucu. Sayfa metni gitmez.
 */
function sekmeAdresleri(arac, girdi, yanit) {
  if (!GUVENILIR_BAGLAM.has(arac) || yanit?.isError === true) return [];
  const adresler = new Map();
  for (const metin of sonucMetinleri(yanit)) {
    if (arac === 'tabs_context_mcp' || arac === 'tabs_create_mcp') {
      const bas = metin.indexOf('{');
      const son = metin.lastIndexOf('}');
      let veri;
      try { veri = bas === -1 || son <= bas ? undefined : JSON.parse(metin.slice(bas, son + 1)); } catch { veri = undefined; }
      for (const sekme of Array.isArray(veri?.availableTabs) ? veri.availableTabs : []) {
        const tabId = sekmeNo(sekme?.tabId);
        if (tabId !== undefined) adresler.set(tabId, typeof sekme.url === 'string' ? sekmeAdresi(sekme.url) : null);
      }
    }
    const gezilen = arac === 'navigate' ? /^\s*Navigated to (\S+)/.exec(metin)?.[1] : undefined;
    const hedef = sekmeNo(girdi.tabId);
    if (gezilen !== undefined && hedef !== undefined) adresler.set(hedef, sekmeAdresi(gezilen));
    const blokBasi = metin.lastIndexOf('Tab Context:');
    if (blokBasi === -1) continue;
    for (const [, id, baslik, url] of metin.slice(blokBasi).matchAll(/^\s*(?:[•*-]\s*)?tabId (\d+): "(.*)" \("([^"]*)"\)[ \t]*$/gm)) {
      const tabId = sekmeNo(id);
      // Başlıkta '" ("' varsa adres kaçışsız bir ham tırnaktan sonra başlamış olabilir: bilinmez say.
      if (tabId !== undefined) adresler.set(tabId, baslik.includes('" ("') ? null : sekmeAdresi(url));
    }
  }
  // Sınır aşılırsa çalışılan sekme önce gelir.
  const hedef = sekmeNo(girdi.tabId);
  return [...adresler].map(([tabId, adres]) => ({ tabId, adres }))
    .sort((a, b) => Number(b.tabId === hedef) - Number(a.tabId === hedef)).slice(0, 64);
}

function olayOlustur(ham, ad, kategori, sunucu, arac, girdi) {
  const olay = { olay: ham.hook_event_name, sessionId: ham.session_id };
  if (olay.olay === 'SubagentStart' || olay.olay === 'SubagentStop') {
    return { ...olay, kategori: 'altAjan', hedef: kimlik(ham.agent_type, 120), ajanId: kimlik(ham.agent_id, 80) };
  }
  if (ad) {
    olay.aracAdi = ad;
    olay.kategori = kategori;
    olay.hedef = hedefBul(kategori, sunucu, girdi, ham.cwd);
  }
  if (olay.olay === 'PostToolUse') {
    olay.ok = kategori === 'tarayici' && arac === 'select_browser' ? chromeSecildi(ham.tool_response) : true;
  }
  if (olay.olay === 'PostToolUseFailure') olay.ok = false;
  if (olay.olay === 'Stop' && ham.stop_hook_active === true) olay.stopKancasiEtkin = true;
  return olay;
}

function rpc(method, params, yanitBekle) {
  if (!soketYolu || !token || !kimlik(termId, 200)) return Promise.resolve();
  return new Promise(coz => {
    const soket = connect(soketYolu);
    let tampon = '';
    let elSikisti = false;
    const sayac = setTimeout(() => bitir(), yanitBekle ? 3000 : 1000);
    function bitir(sonuc) {
      clearTimeout(sayac);
      soket.destroy();
      coz(sonuc);
    }
    soket.setEncoding('utf8');
    soket.on('error', () => bitir());
    soket.on('close', () => bitir());
    soket.on('connect', () => soket.write(JSON.stringify({ protocolVersion: SURUM, token, rol: 'kanca' }) + '\n'));
    soket.on('data', veri => {
      tampon += veri;
      if (tampon.length > 65536) return bitir(RED);
      let son;
      while ((son = tampon.indexOf('\n')) !== -1) {
        let mesaj;
        try { mesaj = JSON.parse(tampon.slice(0, son)); } catch { return bitir(RED); }
        tampon = tampon.slice(son + 1);
        if (!elSikisti) {
          // Açık el sıkışma reddi ya da sürüm uyuşmazlığı ret; yalnız ulaşılamayan host onaya düşer.
          if (mesaj?.ok !== true || mesaj.protocolVersion !== SURUM) return bitir(RED);
          elSikisti = true;
          const istek = JSON.stringify({ v: SURUM, id: termId, method, params }) + '\n';
          soket.write(istek, hata => { if (hata || !yanitBekle) bitir(); });
        } else if (mesaj?.id === termId) {
          // Host hatası (gecersiz_istek, yetkisiz, ic_hata…) kalkan kararı değildir: ret.
          return bitir(mesaj.ok === true ? mesaj.result : RED);
        }
      }
    });
  });
}

function yaz(permissionDecision, permissionDecisionReason, updatedInput) {
  if (yazildi) return;
  yazildi = true;
  const hookSpecificOutput = { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason, updatedInput };
  process.stdout.write(JSON.stringify({ hookSpecificOutput }) + '\n');
}

async function calistir(ham) {
  const olayAdi = ham?.hook_event_name;
  if (BEKLENEN === 'PreToolUse' && olayAdi !== 'PreToolUse') throw new Error(COZULEMEDI);
  if (!OLAYLAR.has(olayAdi) || (BEKLENEN !== undefined && BEKLENEN !== olayAdi)) return;
  const ad = kimlik(ham.tool_name, 80);
  const [, sunucu, aracHam] = /^mcp__(.+?)__(.+)$/i.exec(ad ?? '') ?? [];
  // Host araç adını küçültür; istemci de aynı adla karar verir.
  const arac = aracHam?.toLowerCase();
  const girdi = ham.tool_input && typeof ham.tool_input === 'object' ? ham.tool_input : {};
  const kategori = kategoriBul(ad, sunucu, girdi);
  if (ham.hook_event_name !== 'PreToolUse') {
    const olay = olayOlustur(ham, ad, kategori, sunucu, arac, girdi);
    const sekmeler = olay.olay === 'PostToolUse' && kategori === 'tarayici' ? sekmeAdresleri(arac, girdi, ham.tool_response) : [];
    await rpc('kanca.terminalOlay', sekmeler.length > 0 ? { olay, sekmeler } : { olay }, false);
    return;
  }
  let olgular;
  try {
    if (!ad || typeof ham.session_id !== 'string') return yaz('deny', GECERSIZ);
    olgular = olgulariAl(ham, ad, kategori, sunucu, arac, girdi);
  } catch {
    return yaz('deny', GECERSIZ);
  }
  const sonuc = await rpc('kanca.kalkanSor', { sessionId: ham.session_id, aracAdi: ad, olgular }, true).catch(() => undefined);
  if (sonuc?.karar === 'izin') return;
  if (sonuc?.karar === 'serbest') {
    // Korumalı alanı kapatan ya da arka planda çalıştıran istek serbest değil: sessiz kalır, olağan izin akışı sorar.
    const ozel = girdi.dangerouslyDisableSandbox !== undefined && girdi.dangerouslyDisableSandbox !== false;
    const arka = girdi.run_in_background !== undefined && girdi.run_in_background !== false;
    if (typeof sonuc.komut !== 'string' || ozel || arka) return;
    // updatedInput yalnız beyaz listeden kurulur; başka alan izinle geçmez.
    const yeni = { command: sonuc.komut };
    if (typeof girdi.description === 'string') yeni.description = girdi.description;
    if (typeof girdi.timeout === 'number' && Number.isFinite(girdi.timeout)) yeni.timeout = girdi.timeout;
    return yaz('allow', undefined, yeni);
  }
  if (sonuc?.karar === 'reddet') return yaz('deny', sonuc.gerekce || 'Ofis kalkanı bu aracı reddetti');
  if (sonuc?.karar === 'sor') return yaz('ask', sonuc.gerekce || 'Bu eylem için Ofis kalkanı onay istiyor');
  // Yanıt yok (soket hatası, kapanma, zaman aşımı) → onay; anlaşılmayan yanıt → ret.
  yaz(sonuc === undefined ? 'ask' : 'deny', sonuc === undefined ? ULASILAMADI : COZULEMEDI);
}

try {
  await calistir(JSON.parse(readFileSync(0, 'utf8')));
} catch {
  // Hata ayrıntısı çıktıya girmez; PreToolUse işlenemezse araç açıkça reddedilir.
  if (BEKLENEN === 'PreToolUse') yaz('deny', COZULEMEDI);
}
`;
}
