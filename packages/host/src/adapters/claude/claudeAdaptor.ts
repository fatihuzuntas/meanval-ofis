import {
  redact, type HesapDurumu, type KosuOlayi, type KosuOlayiGovdesi, type KosuSonucu, type KosuTanimi, type TasiyiciYetenekleri,
} from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';
import { izinliKomutMetni } from '../../orkestrasyon/komut.js';
import { COOLIFY_MCP_ADI } from '../../ortamlar/coolify/mcpSunucu.js';
import { sabitHesapDizini } from '../ortak/hesapDizini.js';
import { kosuKancaOrtami } from '../ortak/kancaOrtami.js';
import { OnayZamani } from '../ortak/onayZamani.js';
import { Normalizer } from '../ortak/normalizer.js';
import type { Adaptor, KosuTutamaci } from '../ortak/sozlesme.js';
import type { SurecKaydi } from '../ortak/surecGrubu.js';
import { dizi, metin, nesne, sayi } from './alanlar.js';
import { AkisTurlari, UZAK_BOSTA_MS } from './akisTurlari.js';
import { GirdiKuyrugu } from './girdi.js';
import { ClaudeOlayEsleyici } from './olay.js';
import { ClaudeOnay, type ClaudeKalkan } from './onay.js';
import {
  aracsizProfil, claudeKosuSecenekleri, claudeOrtami, sabitCalisanAyari, type ClaudeCalisanAyari, type ClaudeKosuMcp,
  type ClaudeKosuOrtami,
} from './profil.js';
import type { ClaudeQuery, ClaudeSorgu, ClaudeStdioMcp, FinansMcpCozucu } from './sdk.js';
import { FINANS_MCP, finansKaynakli } from '../../finansCalisani/kanca.js';
import { ClaudeSureci, sinyalleBekle } from './surec.js';
import { tarayiciGozlemcisi, tarayiciSinirla, type ClaudeTarayiciAyari } from './tarayici.js';
import { bostayaKadar, uzaktanAcikMi, uzaktanOrtami, UzaktanKosu, type UzaktanSecenekleri } from './uzaktan.js';
import { bosGirdi, kotaKaydiBayat, kotaPencereleri, modelSecenekleri, sorguyuKapat } from './yoklamaYardimci.js';

type KotaOlayi = Extract<KosuOlayiGovdesi, { type: 'rate_limit' }>;
type Durus = 'iptal' | 'zamanAsimi';

export interface ClaudeAdaptorSecenekleri extends UzaktanSecenekleri {
  query: ClaudeQuery;
  calisanAyari?: (calisanId: string) => ClaudeCalisanAyari;
  hesapDizini?: (hesapId: string) => string | undefined;
  kosuOrtami?: (t: KosuTanimi) => ClaudeKosuOrtami;
  kalkan?: ClaudeKalkan;
  pidKaydet?: (runId: string, kayit: SurecKaydi) => void;
  gomuluIkili?: string;
  simdi?: () => number;
  /** Profildeki Coolify paneli için koşuya özel MCP (token yalnız sunucu env'inde); null → MCP'siz. */
  mcpSunuculari?: (panelId: string, projeId: string) => Promise<Record<string, ClaudeStdioMcp> | null>;
  /** Hesabın `.claude.json` kökündeki eski global Coolify MCP adları (koşuya özel engellenir). */
  eskiMcpAdlari?: (configDizini: string | undefined) => Promise<readonly string[]>;
  /** Finans çalışanı (`mcpProfili: finans`) için koşu başına süreç içi SDK MCP (`ofis-finans`). */
  finansMcp?: FinansMcpCozucu;
  /** Akış girdisi (çok turlu koşu, ara mesaj, yumuşak kesme); varsayılan kapalı: prompt string gider. */
  akisGirdisi?: boolean;
  /** Ara result'tan sonra yeni tur beklenen süre (ms); testler kısaltır. */
  bostaBeklemeMs?: number;
  /** Tarayıcı aracının metin sonucu gözlemi (kalkan sekme bağlamı için). */
  tarayiciSonucu?: (
    t: KosuTanimi, ad: string, girdi: Record<string, unknown> | undefined, metin: string, hata: boolean,
  ) => void;
  /** Güncel onaylı YAML'daki tarayıcı ayarı; sabit profil bununla sıkılaştırılır (kapalı/cihaz değişti → Chrome yok). */
  tarayiciGuncel?: (t: KosuTanimi) => ClaudeTarayiciAyari | undefined;
  /** Tarayıcı aracının son ekran görüntüsü gözlemi. */
  tarayiciGoruntu?: (t: KosuTanimi, g: { mime: string; b64: string }) => void;
  /** RC kipinde son result'tan sonra claude.ai'den yeni tur beklenen süre (ms); varsayılan 10 dk. */
  uzakBostaMs?: number;
}

const YOKLAMA_SURESI_MS = 10_000;
const MESAJ_METNI = 'Ara mesaj iletildi';

export class ClaudeAdaptor implements Adaptor {
  readonly id = 'claude';
  readonly yetenekler: TasiyiciYetenekleri;
  private readonly sonKota = new Map<string, { kota: KotaOlayi; gozlem: number }>();

  constructor(private readonly secenek: ClaudeAdaptorSecenekleri) {
    this.yetenekler = {
      kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: true, osSandbox: false,
      ...(secenek.akisGirdisi === true ? { araMesaj: true } : {}),
    };
  }

  baslat(t: KosuTanimi, yay: (o: KosuOlayi) => void): KosuTutamaci {
    const sec = this.secenek;
    const abortController = new AbortController();
    const sinyal = abortController.signal;
    const normalizer = new Normalizer({
      provider: this.id, accountId: t.hesapId, runId: t.runId,
      ...(t.resumeSessionId === undefined ? {} : { sessionId: t.resumeSessionId }),
      ...(sec.simdi === undefined ? {} : { simdi: sec.simdi }),
    });
    const acikOnaylar = new Set<string>();
    const yayinla = (govde: KosuOlayiGovdesi) => {
      if (govde.type === 'waiting_permission' || govde.type === 'permission_resolved') {
        zamanlayici.bekle(govde.reqId, govde.type === 'waiting_permission');
        if (govde.type === 'waiting_permission') acikOnaylar.add(govde.reqId);
        else acikOnaylar.delete(govde.reqId);
      }
      const olay = normalizer.normalle(govde);
      yay(olay);
      return olay;
    };
    // Profile sabitlenmiş kısıt önce; eski profil (alan yok) canlı yapılandırmadan okunur.
    const hamCalisan = sabitCalisanAyari(t) ?? sec.calisanAyari?.(t.calisanId) ?? {};
    const finans = hamCalisan.mcpProfili === 'finans';
    const onay = new ClaudeOnay(finans && t.erisim !== 'aracsiz' ? { ...t, kalkan: true } : t, sinyal, yayinla, sec.kalkan);
    const pidKaydet = sec.pidKaydet;
    const surec = new ClaudeSureci(pidKaydet && (kayit => pidKaydet(t.runId, kayit)));
    const tarayiciGozle = tarayiciGozlemcisi(t, sec, onay.reddedilenler);
    const esleyici = new ClaudeOlayEsleyici(() => surec.pid, onay.reddedilenler, () => onay.soru, tarayiciGozle);

    let sorgu: ClaudeSorgu | undefined;
    let iterator: AsyncIterator<unknown> | undefined;
    let durus: Durus | undefined;
    let bitiyor = false;
    let rapor = '';
    let hata: string | undefined;
    let kullanim: KosuSonucu['kullanim'];
    // Devam edilen oturumda izinli slash komutu: yerel komutun raporu boş gelebilir (/compact).
    const komut = t.resumeSessionId === undefined ? null : izinliKomutMetni(t.prompt);
    const metinler: string[] = [];
    // Akış kipi: komut koşusu (§11.1 ölçülen yol) ve araçsız koşu string prompt'ta kalır.
    const girdi = sec.akisGirdisi === true && t.erisim !== 'aracsiz' && komut === null ? new GirdiKuyrugu(sinyal) : undefined;
    girdi?.ekle(ilkPrompt(t));
    // RC yalnız akış girdisinde; finans çalışanında açılmaz. Boşluk dolunca döngü CLI çıkışını beklemeden biter.
    const uzak = girdi !== undefined && !finans && uzaktanAcikMi(sec, t)
      ? new UzaktanKosu(t, sec, g => yayinla(g)) : undefined;
    const bosta = uzak === undefined ? undefined : new AbortController();

    const durdur = (neden: Durus) => {
      if (bitiyor || durus) return;
      durus = neden;
      abortController.abort();
    };
    const zamanlayici = new OnayZamani(t.tavan.zamanAsimiDk * 60_000, () => durdur('zamanAsimi'));

    const isle = (ham: KosuOlayiGovdesi) => {
      const govde = komut !== null && ham.type === 'done' && ham.rapor.trim() === ''
        ? { ...ham, rapor: komutRaporu(komut, metinler) } : ham;
      if (govde.type === 'text') metinler.push(govde.text);
      const olay = yayinla(govde);
      if (olay.type === 'done') rapor = olay.rapor;
      if (olay.type === 'error') hata = olay.mesaj;
      if (olay.type === 'usage') {
        const { in: giris, out, cache, costUsd } = olay;
        kullanim = { in: giris, out, ...(cache === undefined ? {} : { cache }), ...(costUsd === undefined ? {} : { costUsd }) };
      }
    };
    const akis = girdi === undefined ? undefined : new AkisTurlari(girdi, esleyici, {
      isle,
      turSifirla: () => { hata = undefined; onay.soru = undefined; },
      sureYenile: () => zamanlayici.yenile(),
      onaylariKapat: () => { for (const reqId of [...acikOnaylar]) onay.onayCoz(reqId, false); },
      bostaBitir: () => bosta?.abort(),
      bostaBekle: bekliyor => zamanlayici.bekle('uzaktan', bekliyor),
    }, sinyal, sec.bostaBeklemeMs, uzak === undefined ? undefined : sec.uzakBostaMs ?? UZAK_BOSTA_MS);

    const calistir = async (): Promise<KosuSonucu> => {
      try {
        if (sinyal.aborted) throw new Error('Claude koşusu durduruldu.');
        if (kisiselAlanVarMi(t)) throw new Error('Koşu tanımı kişisel alan taşıyor');
        const calisan = sec.tarayiciGuncel === undefined ? hamCalisan : tarayiciSinirla(hamCalisan, sec.tarayiciGuncel(t));
        const kalkanAcik = (t.kalkan || finans) && t.erisim !== 'aracsiz';
        let finansBagli = false;
        const aracKancasi = finans ? finansKaynakli(onay.preToolUse, () => finansBagli) : onay.preToolUse;
        const onaySec = {
          canUseTool: onay.canUseTool,
          ...(kalkanAcik && (sec.kalkan || t.erisim === 'tam') ? { hooks: { PreToolUse: [{ hooks: [aracKancasi], onFailure: 'block' as const }] } } : {}),
        };
        const ask = t.kalkan && !finans && t.erisim !== 'aracsiz' ? sec.kalkan?.askKurallari?.(t) ?? [] : [];
        const { kanca, ...ortam } = sec.kosuOrtami?.(t) ?? {};
        const configDizini = sabitHesapDizini(t, () => sec.hesapDizini?.(t.hesapId));
        // MCP kaynağı bağlı değilse beklenmez: query eşzamanlı çağrılmaya devam eder.
        const mcpKaynagi = finans ? sec.finansMcp !== undefined : sec.mcpSunuculari !== undefined || sec.eskiMcpAdlari !== undefined;
        const mcp = (finans ? t.erisim !== 'aracsiz' : t.erisim === 'tam') && mcpKaynagi
          ? await this.#kosuMcp(calisan, configDizini, t) : {};
        finansBagli = finans && mcp.sunucular?.[FINANS_MCP] !== undefined;
        if (sinyal.aborted) throw new Error('Claude koşusu durduruldu.');
        const env = claudeOrtami(configDizini, { ...ortam, ...kosuKancaOrtami(t, kanca) });
        sorgu = sec.query({
          prompt: girdi ?? ilkPrompt(t),
          options: claudeKosuSecenekleri(t, calisan, {
            env: uzak === undefined ? env : uzaktanOrtami(env),
            abortController, spawnClaudeCodeProcess: surec.baslat,
            ...(sec.gomuluIkili === undefined ? {} : { pathToClaudeCodeExecutable: sec.gomuluIkili }),
          }, onaySec, ask, mcp),
        });
        iterator = sorgu[Symbol.asyncIterator]();
        while (!sinyal.aborted) {
          const sonraki = Promise.resolve(iterator.next());
          const adim = await sinyalleBekle(bosta === undefined ? sonraki : bostayaKadar(sonraki, bosta.signal), sinyal);
          if (adim.done || sinyal.aborted) break;
          const oncekiSonuc = esleyici.sonucSayisi;
          const ham = nesne(adim.value);
          akis?.mesaj(ham);
          // Ölçülen yol (spike 12): RC ilk init'ten sonra açılır, yerel tur normal biter.
          if (uzak !== undefined && ham?.type === 'system' && ham.subtype === 'init') uzak.ac(sorgu, sinyal);
          const olaylar = esleyici.esle(adim.value);
          if (esleyici.sessionId !== undefined) normalizer.oturumAyarla(esleyici.sessionId);
          if (esleyici.kota !== undefined && olaylar.some(o => o.type === 'rate_limit')) {
            this.sonKota.set(t.hesapId, { kota: esleyici.kota, gozlem: this.#simdi() });
          }
          if (akis !== undefined && esleyici.sonucSayisi > oncekiSonuc) {
            if (akis.sonuc(olaylar, ham)) {
              bitiyor = true;
              break;
            }
            continue;
          }
          if (girdi === undefined && esleyici.sonucGeldi) bitiyor = true;
          for (const olay of olaylar) if (!akis?.asistanHatasiniBeklet(olay)) isle(olay);
          if (bitiyor) break;
        }
        // Akış girdisinde son result gelmeden kapanış: katlanmış mesajda son ara result raporlanır; yeni tur açıldıysa sonuçsuz.
        const sonuclandi = akis === undefined ? esleyici.sonucGeldi : bitiyor || akis.akisBitti();
        if (!durus && !hata && !sonuclandi && esleyici.kota?.status !== 'rejected') {
          throw new Error('Claude akışı sonuç mesajı olmadan kapandı.');
        }
      } catch (e) {
        if (!durus) {
          hata = redact(e instanceof Error ? e.message : 'Claude koşusu başarısız.');
          try {
            yayinla({ type: 'error', mesaj: hata, kurtarilabilir: true });
          } catch {
            // Olay alıcısının hatası bitti sözleşmesini bozmaz.
          }
        }
      } finally {
        bitiyor = true;
        if (uzak !== undefined) await uzak.kapat(sorgu, sinyal);
        girdi?.kapat();
        akis?.kapat();
        zamanlayici.kapat();
        sorguyuKapat(sorgu, abortController);
        if (iterator?.return) void Promise.resolve().then(() => iterator?.return?.()).catch(() => undefined);
        await surec.kapat();
      }

      // Zaman aşımı ara result'tan sonra geldiyse elde kalan rapor kaybolmaz.
      if (durus === 'zamanAsimi' && rapor === '') rapor = akis?.ertelenenRapor ?? '';
      const sessionId = esleyici.sessionId ?? t.resumeSessionId;
      const reddedilenler = [...new Set([...esleyici.reddedilenler, ...onay.reddedilenler.values()].map(ad => redact(ad)))];
      const durum = durus ?? (esleyici.kota?.status === 'rejected' ? 'limitli' : hata === undefined ? 'tamam' : 'hata');
      return {
        durum, rapor, cikisKodu: surec.cikisKodu, reddedilenler,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(hata === undefined ? {} : { hata }),
        ...(kullanim === undefined ? {} : { kullanim }),
      };
    };

    const bitti = Promise.resolve().then(calistir);
    return {
      bitti,
      async iptal() {
        durdur('iptal');
        await bitti;
      },
      gitOnayiBekliyor: bekliyor => zamanlayici.bekle('git', bekliyor),
      onayCoz: (reqId, izin) => onay.onayCoz(reqId, izin),
      ...(akis === undefined ? {} : {
        // Ara mesaj onay çözmez; içerik olaya girmez.
        mesajGonder(metin: string): 'iletildi' | 'kapali' {
          if (bitiyor || durus || akis.mesajGonder(metin) === 'kapali') return 'kapali';
          try {
            yayinla({ type: 'bilgi', tur: 'mesaj', metin: MESAJ_METNI });
          } catch {
            // Olay alıcısının hatası iletimi geri almaz.
          }
          return 'iletildi';
        },
        yumusakKes: (metin: string) => bitiyor || durus ? Promise.resolve(false) : akis.yumusakKes(metin, sorgu),
        mudahaleMesgul: () => akis.mesgul,
      }),
    };
  }

  /** Tam erişimli koşunun MCP'si: kapaliMcp denetimi sır okumasından önce; çözücü hatası koşuyu düşürmez. */
  async #kosuMcp(calisan: ClaudeCalisanAyari, configDizini: string | undefined, t: KosuTanimi): Promise<ClaudeKosuMcp> {
    const sec = this.secenek;
    if (calisan.mcpProfili === 'finans') {
      const sunucular = await sec.finansMcp?.(t).catch(() => null) ?? null;
      return sunucular === null ? {} : { sunucular };
    }
    const yalin = calisan.ayarlar === 'yalin';
    const engelli = yalin || sec.eskiMcpAdlari === undefined ? []
      : await sec.eskiMcpAdlari(configDizini).catch((): readonly string[] => []);
    const kapali = calisan.kapaliMcp?.some(ad => /^coolify/i.test(ad)) === true;
    const { coolifyPanel: panel, coolifyProje: proje } = calisan;
    const cozulen = panel === undefined || proje === undefined || kapali || sec.mcpSunuculari === undefined ? null
      : await sec.mcpSunuculari(panel, proje).catch(() => null);
    // Kalkan kartı insan onayıdır: yalnız kalkan coolify-ofis'in her yazma aracını soruyorsa sunucunun kendi sorusu
    // kapatılır (SDK elicitation'ı otomatik reddeder). Kalkansız ya da `kalkan.cikar` muafiyetli koşuda sunucu
    // yıkıcı aracı insan onayı olmadan çalıştırmaz (`COOLIFY_MCP_REQUIRE_HUMAN=on`).
    const kart = t.kalkan && sec.kalkan?.mcpDenetler?.(t, COOLIFY_MCP_ADI) === true;
    const ek = kart ? { COOLIFY_MCP_ELICITATION: 'off' } : { COOLIFY_MCP_REQUIRE_HUMAN: 'on' };
    const sunucular = cozulen === null ? cozulen : Object.fromEntries(Object.entries(cozulen).map(
      ([ad, s]) => [ad, ad === COOLIFY_MCP_ADI && 'command' in s ? { ...s, env: { ...s.env, ...ek } } : s]));
    return {
      ...(sunucular === null ? {} : { sunucular }),
      ...(engelli.length === 0 ? {} : { engelli: engelli.filter(ad => ad !== COOLIFY_MCP_ADI) }),
    };
  }

  #simdi(): number {
    return this.secenek.simdi?.() ?? Date.now();
  }

  /** Koşu içi son kota kaydı; sıfırlanması geçmiş ya da süresi dolmuş kayıt silinir (eski red kilidi uzatmasın). */
  #tazeKota(hesapId: string): KotaOlayi | undefined {
    const kayit = this.sonKota.get(hesapId);
    if (kayit === undefined) return undefined;
    if (!kotaKaydiBayat(kayit.kota.resetsAt, kayit.gozlem, this.#simdi())) return kayit.kota;
    this.sonKota.delete(hesapId);
    return undefined;
  }

  async yokla(hesapId: string): Promise<HesapDurumu> {
    const sec = this.secenek;
    const abortController = new AbortController();
    const sinyal = abortController.signal;
    const surec = new ClaudeSureci();
    const zamanlayici = setTimeout(() => abortController.abort(), YOKLAMA_SURESI_MS);
    let sorgu: ClaudeSorgu | undefined;
    try {
      sorgu = sec.query({
        prompt: bosGirdi(sinyal),
        options: {
          ...aracsizProfil(''), permissionMode: 'default', env: yoklamaOrtami(sec.hesapDizini?.(hesapId)),
          abortController, spawnClaudeCodeProcess: surec.baslat,
          ...(sec.gomuluIkili === undefined ? {} : { pathToClaudeCodeExecutable: sec.gomuluIkili }),
        },
      });
      const init = sorgu.initializationResult ? nesne(await sinyalleBekle(sorgu.initializationResult(), sinyal)) : undefined;
      if (init?.loggedIn === false || nesne(init?.account)?.loggedIn === false) return { hesapId, durum: 'oturumYok' };
      const modeller = init?.models ?? (sorgu.supportedModels ? await sinyalleBekle(sorgu.supportedModels(), sinyal) : undefined);
      const modelListesi = modelSecenekleri(modeller);
      const { pencereler, kredi } = await kotaPencereleri(sorgu, sinyal);
      const kota = this.#tazeKota(hesapId);
      const surum = metin(init?.claude_code_version);
      const enDolu = Math.max(-1, ...pencereler.map((p) => p.kullanim ?? -1));
      // Taze get_usage penceresi koşu içi son olaydan önce gelir.
      const kotaYuzdesi = enDolu >= 0 ? sayi(Math.round(enDolu * 10_000) / 100)
        : kota?.utilization === undefined ? undefined : sayi(kota.utilization * 100);
      return {
        hesapId, durum: kota?.status === 'rejected' ? 'limitli' : dizi(modeller).length > 0 ? 'hazir' : 'bilinmiyor',
        ...(surum === undefined ? {} : { surum }),
        ...(kotaYuzdesi === undefined ? { not: 'Kota yüzdesi bilinmiyor.' } : { kotaYuzdesi }),
        ...(kota?.resetsAt === undefined ? {} : { resetsAt: kota.resetsAt }),
        ...(pencereler.length === 0 ? {} : { pencereler }),
        ...(kredi === undefined ? {} : { kredi }),
        ...(modelListesi.length === 0 ? {} : { modeller: modelListesi }),
      };
    } catch (e) {
      const hata = e instanceof Error ? e.message : '';
      const kod = e instanceof Error && 'code' in e ? e.code : undefined;
      const durum = kod === 'ENOENT' || /Native CLI binary .* not found/i.test(hata) ? 'kurulumYok'
        : /not logged in|authentication_failed|not authenticated|please (?:run \/login|log in)/i.test(hata) ? 'oturumYok'
          : 'bilinmiyor';
      return { hesapId, durum, not: 'Claude yoklaması tamamlanamadı.' };
    } finally {
      clearTimeout(zamanlayici);
      sorguyuKapat(sorgu, abortController);
      await surec.kapat();
    }
  }
}

/**
 * Yoklama ortamı: `get_usage` kota uç noktası "zorunlu olmayan trafik" sayılır; bayrak açıkken CLI
 * `rate_limits: null` döner (23 Kas ölçümü). Bayrak yalnız yoklamada kalkar; telemetri/hata raporu kapalı kalır.
 */
export function yoklamaOrtami(configDizini?: string): NodeJS.ProcessEnv {
  const env = claudeOrtami(configDizini);
  delete env['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'];
  return { ...env, DISABLE_AUTOUPDATER: '1' };
}

/**
 * Asıl kaçış `verbatimPrompts` (profil.ts; `@yol` da kapanır). Önek, alanı tanımayan eski CLI'da yeni oturumun "/" ile
 * başlayan prompt'u komut olarak dağıtılmasın diye ek savunmadır; devam koşusu komut yoludur.
 */
export function ilkPrompt(t: KosuTanimi): string {
  return t.resumeSessionId === undefined && t.prompt.trim().startsWith('/') ? `Görev:\n${t.prompt}` : t.prompt;
}

/** Boş raporlu komut koşusunun raporu: komutun yazdığı metin, yoksa sabit metin. */
function komutRaporu(komut: string, metinler: readonly string[]): string {
  const yazilan = metinler.join('\n').trim();
  if (yazilan !== '') return yazilan;
  const ad = komut.split(' ', 1)[0] ?? komut;
  return ad === '/compact' ? 'Bağlam özetlendi.' : `${ad} komutu çalıştı.`;
}
