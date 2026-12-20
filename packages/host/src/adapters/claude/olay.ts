import {
  redact, tarayiciAraciMi, tarayiciKisaAd, tarayiciOzetiAyir, tarayiciOzetiKur,
  type GorevSorusu, type KosuOlayiGovdesi,
} from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';
import { dizi, metin, nesne, sayi } from './alanlar.js';
import { claudeKota } from './kota.js';
import { kullanimAyristir } from './kullanim.js';
import {
  TARAYICI_BAGLI_DEGIL_METNI, tarayiciBagliDegilMi, tarayiciOlayOzeti, tarayiciSonAdres, tarayiciSonucMetni,
} from './tarayici.js';

type AracOlayi = Extract<KosuOlayiGovdesi, { type: 'tool_use' }>;
type Arac = Pick<AracOlayi, 'ad' | 'kind' | 'ozet' | 'ustAraId' | 'akisAdi'>;
interface KayitliArac extends Arac {
  girdi?: Record<string, unknown> | undefined;
}
export type ClaudeAracGozlemi = (
  arac: { ad: string; girdi: Record<string, unknown> | undefined },
  blok: Record<string, unknown>,
) => void;
type BilgiOlayi = Extract<KosuOlayiGovdesi, { type: 'bilgi' }>;
type YapilacakOgesi = NonNullable<BilgiOlayi['yapilacaklar']>[number];
type HataOlayi = Extract<KosuOlayiGovdesi, { type: 'error' }>;
type KotaOlayi = Extract<KosuOlayiGovdesi, { type: 'rate_limit' }>;

const MCP_AD_SINIRI = 100;
const KIMLIK_SINIRI = 200;
const AKIS_ADI_SINIRI = 200;
const ILERLEME_SINIRI = 300;
/** Aynı görevin iki ilerleme satırı arasındaki en kısa süre. */
export const ILERLEME_ARALIGI_MS = 5000;
/** Yumuşak kesmeden sonra turun bittiğini bildiren `terminal_reason` değerleri. */
const KESME_NEDENLERI = new Set(['aborted_streaming', 'aborted_tools']);
export const KESILDI_METNI = 'Tur kesildi; yönlendirme iletildi';
const YAPILACAK_EN_COK = 50;
const YAPILACAK_METIN_SINIRI = 500;
const YAPILACAK_DURUMLARI: Readonly<Record<string, YapilacakOgesi['durum']>> = {
  pending: 'bekliyor',
  in_progress: 'suruyor',
  completed: 'bitti',
};

function tamSayi(deger: unknown): number | undefined {
  const n = sayi(deger);
  return n !== undefined && Number.isSafeInteger(n) ? n : undefined;
}

/** Şema sınırını aşan kimlik kesilmez (eşleşme bozulur), düşer. */
function kimlik(deger: unknown): string | undefined {
  const k = metin(deger);
  return k !== undefined && k !== '' && k.length <= KIMLIK_SINIRI ? k : undefined;
}

function ustAlani(ustAraId: string | undefined): Pick<AracOlayi, 'ustAraId'> {
  return ustAraId === undefined ? {} : { ustAraId };
}

/** Görev ilerleme satırı: "<açıklama> · son: <araç> · <n> araç · <k> token" (yalnız var olan parçalar). */
function ilerlemeMetni(m: Record<string, unknown>): string | undefined {
  const kullanim = nesne(m.usage);
  const aracSayisi = tamSayi(kullanim?.tool_uses);
  const token = tamSayi(kullanim?.total_tokens);
  const sonArac = metin(m.last_tool_name);
  const parcalar = [
    metin(m.description)?.trim(),
    sonArac ? `son: ${sonArac}` : undefined,
    aracSayisi === undefined ? undefined : `${aracSayisi} araç`,
    token === undefined ? undefined : `${token} token`,
  ].filter((p): p is string => p !== undefined && p !== '');
  return parcalar.length === 0 ? undefined : redact(parcalar.join(' · ')).slice(0, ILERLEME_SINIRI);
}

function aracTuru(ad: string): AracOlayi['kind'] {
  if (ad.startsWith('mcp__')) return 'mcp';
  if (['Agent', 'Task', 'Workflow'].includes(ad)) return 'subagent';
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(ad)) return 'file_change';
  if (['WebSearch', 'WebFetch'].includes(ad)) return 'web_search';
  if (['Grep', 'Glob', 'ToolSearch'].includes(ad)) return 'search';
  if (ad === 'Bash' || ad === 'PowerShell') return 'command';
  return 'read';
}

function hataOlayi(mesaj: string, kod?: string): HataOlayi {
  return {
    type: 'error', mesaj,
    kurtarilabilir: kod === 'overloaded' || kod === 'rate_limit',
    ...(kod === undefined ? {} : { kod }),
  };
}

export class ClaudeOlayEsleyici {
  private readonly araclar = new Map<string, KayitliArac>();
  private readonly gorevler = new Map<string, Arac>();
  /** Görev başına son ilerleme satırı ve zamanı (kısma ve tekrar süzme). */
  private readonly ilerlemeler = new Map<string, { ts: number; metin: string }>();
  private asistanHatasi: HataOlayi | undefined;
  private metinler: string[] = [];
  private tarayiciUyarildi = false;
  sessionId?: string;
  kota?: KotaOlayi;
  /** En az bir result geldi. */
  sonucGeldi = false;
  /** Gelen result sayısı (akış girdisinde tur sonu sayacı). */
  sonucSayisi = 0;
  /** Açıkken kesilmiş tur result'ı hata değil `bilgi` 'kesildi' olur; ilk kesilmiş result'ta kapanır. */
  kesmeBildirimi = false;
  #initGeldi = false;
  readonly reddedilenler = new Set<string>();

  constructor(
    private readonly pid: () => number | undefined = () => undefined,
    private readonly yerelRet: ReadonlyMap<string, string> = new Map(),
    private readonly soru: () => GorevSorusu | undefined = () => undefined,
    private readonly gozlem?: ClaudeAracGozlemi,
    private readonly saat: () => number = Date.now,
  ) {}

  esle(ham: unknown): KosuOlayiGovdesi[] {
    if (kisiselAlanVarMi(ham)) return [];
    const m = nesne(ham);
    if (!m) return [];
    const sessionId = metin(m.session_id);
    if (sessionId !== undefined) this.sessionId = sessionId;

    switch (m.type) {
      case 'system': return this.sistem(m);
      case 'assistant':
      case 'user': return this.icerik(m);
      case 'result': return this.sonuc(m);
      case 'rate_limit_event': {
        const { olaylar, etkin } = claudeKota(m.rate_limit_info);
        if (etkin) this.kota = etkin;
        return olaylar;
      }
      default: return [];
    }
  }

  private icerik(m: Record<string, unknown>): KosuOlayiGovdesi[] {
    const bloklar = dizi(nesne(m.message)?.content).flatMap(ham => {
      const b = nesne(ham);
      return b ? [b] : [];
    });
    const kod = m.type === 'assistant' ? metin(m.error) : undefined;
    if (kod) {
      const mesaj = metin(bloklar.find(b => b.type === 'text' && metin(b.text))?.text) ?? kod;
      this.asistanHatasi = hataOlayi(mesaj, kod);
      return [this.asistanHatasi];
    }

    // Alt ajan içindeki araç: üst Agent/Task çağrısının kimliği girinti için taşınır.
    const ustAraId = kimlik(m.parent_tool_use_id);
    const olaylar: KosuOlayiGovdesi[] = [];
    for (const b of bloklar) {
      if (m.type === 'user' && b.type === 'tool_result') {
        olaylar.push(...this.aracSonucu(b));
      } else if (m.type === 'assistant') {
        if (b.type === 'tool_use') {
          const olay = this.aracBasladi(b, ustAraId);
          if (olay) olaylar.push(olay);
          const yapilacaklar = this.yapilacaklarOlayi(b, ustAraId);
          if (yapilacaklar) olaylar.push(yapilacaklar);
        } else if (b.type === 'thinking' && typeof b.thinking === 'string') {
          olaylar.push({ type: 'reasoning', text: b.thinking });
        } else if (b.type === 'text' && typeof b.text === 'string') {
          if (!m.parent_tool_use_id) this.metinler.push(b.text);
          olaylar.push({ type: 'text', text: b.text });
        }
      }
    }
    return olaylar;
  }

  private aracBasladi(b: Record<string, unknown>, ustAraId: string | undefined): AracOlayi | undefined {
    const ad = metin(b.name);
    if (!ad) return undefined;
    const araId = metin(b.id);
    const girdi = nesne(b.input);
    const tarayici = tarayiciAraciMi(ad);
    const arac: Arac = {
      ad, kind: aracTuru(ad),
      ozet: tarayici
        ? tarayiciOlayOzeti(ad, girdi)
        : metin(girdi?.command) ?? metin(girdi?.file_path) ?? metin(girdi?.description) ?? ad,
      ...ustAlani(ustAraId),
    };
    if (araId) this.araclar.set(araId, tarayici ? { ...arac, girdi } : arac);
    return { type: 'tool_use', phase: 'start', ...arac, ...(araId ? { araId } : {}) };
  }

  private aracSonucu(b: Record<string, unknown>): KosuOlayiGovdesi[] {
    const araId = metin(b.tool_use_id);
    const ad = metin(b.name) ?? 'Claude aracı';
    const kayit = araId ? this.araclar.get(araId) : undefined;
    if (araId) this.araclar.delete(araId);
    const arac: Arac = kayit
      ? { ad: kayit.ad, kind: kayit.kind, ozet: kayit.ozet, ...ustAlani(kayit.ustAraId) }
      : { ad, kind: aracTuru(ad), ozet: ad };
    const reddedildi = araId !== undefined && this.yerelRet.has(araId);
    let ozet = arac.ozet;
    let uyari: BilgiOlayi | undefined;
    if (tarayiciAraciMi(arac.ad)) {
      if (this.gozlem) {
        try {
          this.gozlem({ ad: arac.ad, girdi: kayit?.girdi }, b);
        } catch {
          // Gözlem alıcısının hatası olay eşlemesini düşürmez.
        }
      }
      const sonucMetni = tarayiciSonucMetni(b);
      const sonAdres = tarayiciSonAdres(sonucMetni, tarayiciKisaAd(arac.ad));
      if (sonAdres !== null) {
        const eylem = kayit ? tarayiciOzetiAyir(ozet).eylem : tarayiciKisaAd(arac.ad);
        ozet = tarayiciOzetiKur(eylem, sonAdres);
      }
      if (!this.tarayiciUyarildi && tarayiciBagliDegilMi(sonucMetni)) {
        this.tarayiciUyarildi = true;
        uyari = { type: 'bilgi', tur: 'mcp', metin: TARAYICI_BAGLI_DEGIL_METNI };
      }
    }
    const bitis: AracOlayi = {
      type: 'tool_use', phase: 'end', ad: arac.ad, kind: arac.kind, ozet, ok: b.is_error !== true && !reddedildi,
      ...(araId ? { araId } : {}), ...ustAlani(arac.ustAraId), ...(reddedildi ? { reddedildi: true } : {}),
    };
    return uyari ? [bitis, uyari] : [bitis];
  }

  private yapilacaklarOlayi(b: Record<string, unknown>, ustAraId: string | undefined): BilgiOlayi | undefined {
    if (metin(b.name) !== 'TodoWrite') return undefined;
    const girdi = nesne(b.input);
    if (!girdi || !Array.isArray(girdi.todos)) return undefined;
    const yapilacaklar: YapilacakOgesi[] = [];
    for (const ham of girdi.todos) {
      if (yapilacaklar.length >= YAPILACAK_EN_COK) break;
      const oge = nesne(ham);
      const icerik = metin(oge?.content)?.trim();
      const hamDurum = metin(oge?.status);
      // Yalnız kendi anahtarı: `constructor` gibi prototip adı eşleşmez.
      const durum = hamDurum === undefined || !Object.hasOwn(YAPILACAK_DURUMLARI, hamDurum) ? undefined : YAPILACAK_DURUMLARI[hamDurum];
      if (!icerik || durum === undefined) continue;
      yapilacaklar.push({ metin: redact(icerik).slice(0, YAPILACAK_METIN_SINIRI), durum });
    }
    if (girdi.todos.length > 0 && yapilacaklar.length === 0) return undefined;
    return { type: 'bilgi', tur: 'yapilacaklar', metin: 'Yapılacaklar güncellendi', yapilacaklar, ...ustAlani(ustAraId) };
  }

  private sistem(m: Record<string, unknown>): KosuOlayiGovdesi[] {
    if (m.subtype === 'init') {
      // Akış girdisinde her tur yeni init yayar: yalnız ilki koşu başlangıcıdır; sonrakiler tur durumunu sıfırlar.
      if (this.#initGeldi) {
        this.asistanHatasi = undefined;
        this.metinler = [];
        return [];
      }
      this.#initGeldi = true;
      const pid = this.pid();
      const olaylar: KosuOlayiGovdesi[] = [{ type: 'started', ...(pid === undefined ? {} : { pid }) }];
      for (const ham of dizi(m.mcp_servers)) {
        const s = nesne(ham);
        const durum = s?.status;
        if (durum !== 'failed' && durum !== 'needs-auth') continue;
        const hamAd = metin(s?.name)?.trim();
        if (!hamAd) continue;
        const ad = redact(hamAd).slice(0, MCP_AD_SINIRI);
        olaylar.push({ type: 'bilgi', tur: 'mcp', metin: `MCP bağlanamadı: ${ad} (${durum})` });
      }
      return olaylar;
    }
    if (m.subtype === 'compact_boundary') {
      const meta = nesne(m.compact_metadata);
      const tetik = meta?.trigger === 'manual' ? 'elle' : 'otomatik';
      const onceToken = tamSayi(meta?.pre_tokens);
      const sonraToken = tamSayi(meta?.post_tokens);
      return [{
        type: 'bilgi', tur: 'sikistirma', metin: `Bağlam özetlendi (${tetik})`,
        ...(onceToken === undefined ? {} : { onceToken }),
        ...(sonraToken === undefined ? {} : { sonraToken }),
      }];
    }
    if (m.subtype === 'background_tasks_changed') {
      return dizi(m.tasks).flatMap(ham => {
        const gorev = nesne(ham);
        if (!gorev) return [];
        const olay = this.gorevBasladi(gorev);
        return olay ? [olay] : [];
      });
    }
    if (m.subtype === 'task_started') {
      const olay = this.gorevBasladi(m);
      return olay ? [olay] : [];
    }
    if (m.subtype === 'task_progress') {
      const olay = this.gorevIlerledi(m);
      return olay ? [olay] : [];
    }
    if (m.subtype !== 'task_updated' && m.subtype !== 'task_notification') return [];

    const id = metin(m.task_id);
    const status = m.status ?? nesne(m.patch)?.status;
    if (!id || (status !== 'completed' && status !== 'failed' && status !== 'stopped' && status !== 'killed')) return [];
    this.ilerlemeler.delete(id);
    const arac = this.gorevler.get(id);
    if (!arac) return [];
    this.gorevler.delete(id);
    return [{ type: 'tool_use', phase: 'end', araId: id, ...arac, ok: status === 'completed' }];
  }

  private gorevBasladi(m: Record<string, unknown>): AracOlayi | undefined {
    const id = metin(m.task_id);
    if (!id || this.gorevler.has(id)) return undefined;
    const tur = metin(m.task_type);
    const hamAkis = metin(m.workflow_name)?.trim();
    const akisAdi = hamAkis ? redact(hamAkis).slice(0, AKIS_ADI_SINIRI) : undefined;
    const ad = akisAdi ?? metin(m.subagent_type) ?? tur ?? 'Arka plan görevi';
    // Üst: görevi açan araç çağrısı (o da alt ajan içindeyse kendi üstüne bağlı); yoksa üst alt ajan görevi.
    const ustAraId = kimlik(m.tool_use_id) ?? kimlik(m.parent_task_id);
    const arac: Arac = {
      ad, kind: tur === 'local_bash' ? 'command' : 'subagent', ozet: metin(m.description) ?? ad,
      ...ustAlani(ustAraId), ...(akisAdi ? { akisAdi } : {}),
    };
    this.gorevler.set(id, arac);
    return { type: 'tool_use', phase: 'start', araId: id, ...arac };
  }

  /** task_progress → `bilgi` 'ilerleme': görev başına en çok 5 sn'de bir, aynı metin tekrarlanmaz. */
  private gorevIlerledi(m: Record<string, unknown>): BilgiOlayi | undefined {
    const araId = kimlik(m.task_id);
    const satir = araId === undefined ? undefined : ilerlemeMetni(m);
    if (araId === undefined || satir === undefined) return undefined;
    const simdi = this.saat();
    const onceki = this.ilerlemeler.get(araId);
    if (onceki && (onceki.metin === satir || simdi - onceki.ts < ILERLEME_ARALIGI_MS)) return undefined;
    this.ilerlemeler.set(araId, { ts: simdi, metin: satir });
    return { type: 'bilgi', tur: 'ilerleme', araId, metin: satir };
  }

  private sonuc(m: Record<string, unknown>): KosuOlayiGovdesi[] {
    this.sonucGeldi = true;
    this.sonucSayisi += 1;
    const olaylar: KosuOlayiGovdesi[] = [];
    const kullanim = kullanimAyristir(m);
    if (kullanim) olaylar.push(kullanim);
    for (const ham of dizi(m.permission_denials)) {
      const ad = metin(nesne(ham)?.tool_name);
      // Soru aracının reddi bilinçli (soru karta gitti); "reddedilen eylem" sayılmaz.
      if (ad && ad !== 'AskUserQuestion') this.reddedilenler.add(ad);
    }
    for (const ad of this.yerelRet.values()) this.reddedilenler.add(ad);

    // Kesilme yalnız kesme nedeniyle tanınır; nedeni olmayan eski CLI'da error_during_execution. api_error vb. hata kalır.
    const neden = metin(m.terminal_reason);
    const kesildi = neden === undefined ? m.subtype === 'error_during_execution' : KESME_NEDENLERI.has(neden);
    if (this.kesmeBildirimi && kesildi) {
      this.kesmeBildirimi = false;
      olaylar.push({ type: 'bilgi', tur: 'kesildi', metin: KESILDI_METNI });
    } else if (m.is_error === true || (m.is_error !== false && typeof m.subtype === 'string' && m.subtype.startsWith('error_'))) {
      if (!this.asistanHatasi) {
        const hatalar = dizi(m.errors).map(metin).filter(x => x !== undefined);
        const mesaj = hatalar.join('\n') || metin(m.result) || 'Claude koşusu hatayla sonuçlandı.';
        olaylar.push(hataOlayi(mesaj, metin(m.startup_failure_reason) ?? metin(m.subtype)));
      }
    } else if (!this.asistanHatasi) {
      const rapor = typeof m.result === 'string' ? m.result : this.metinler.join('\n');
      const reddedilenler = [...this.reddedilenler];
      const soru = this.soru();
      olaylar.push({ type: 'done', rapor, ...(reddedilenler.length ? { reddedilenler } : {}), ...(soru === undefined ? {} : { soru }) });
    }
    return olaylar;
  }
}
