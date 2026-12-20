// Claude Remote Control (spike 12): akış girdili koşuyu claude.ai'de sürdürme. Açma ve kapama en iyi çabadır, koşuyu düşürmez.
import { redact, type KosuOlayiGovdesi, type KosuTanimi } from '@ofis/contracts';
import { metin, nesne } from './alanlar.js';
import type { ClaudeSorgu } from './sdk.js';
import { sinyalleBekle } from './surec.js';

export interface UzaktanSecenekleri {
  /** Koşu claude.ai'den sürdürülebilsin mi (yalnız akış girdisinde). */
  uzaktanAcik?: ((t: KosuTanimi) => boolean) | undefined;
  /** Açılan oturum adresi; koşu bitince null. */
  uzaktanOturum?: ((t: KosuTanimi, url: string | null) => void) | undefined;
}

const AD_SINIRI = 80;
const ADRES_SINIRI = 2048;
const ACMA_MS = 30_000;
const KAPAMA_MS = 2_000;
const ACILDI_METNI = "Koşu claude.ai'de açıldı";

/** claude.ai'de görünen oturum adı (redakte, en çok 80 karakter). */
export function uzaktanAdi(t: Pick<KosuTanimi, 'calisanId' | 'runId'>): string {
  return redact(`Ofis · ${t.calisanId} · ${t.runId.slice(0, 8)}`).slice(0, AD_SINIRI);
}

/**
 * RC köprüsü "zorunlu olmayan trafik" bayrağıyla ölçülmedi; bayrak yalnız RC koşusunda kalkar (`yoklamaOrtami` kalıbı:
 * telemetri/hata raporu kapalı kalır, otomatik güncelleme kapanır).
 */
export function uzaktanOrtami(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kopya = { ...env };
  delete kopya['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'];
  return { ...kopya, DISABLE_AUTOUPDATER: '1' };
}

/** Adımı boşluk sinyaliyle yarıştırır; dinleyici adım bitince kalkar (uzun ömürlü yarış SDK mesajlarını tutmasın). */
export function bostayaKadar(is: Promise<IteratorResult<unknown>>, bosta: AbortSignal): Promise<IteratorResult<unknown>> {
  const bitti: IteratorResult<unknown> = { done: true, value: undefined };
  if (bosta.aborted) return Promise.resolve(bitti);
  return new Promise((coz, reddet) => {
    const bitir = () => coz(bitti);
    bosta.addEventListener('abort', bitir, { once: true });
    void is.then(
      deger => { bosta.removeEventListener('abort', bitir); coz(deger); },
      hata => { bosta.removeEventListener('abort', bitir); reddet(hata); },
    );
  });
}

/** Yalnız kimlik bilgisi, port, sorgu ve parça taşımayan `https://claude.ai/code/…` adresi; aksi null. */
export function uzaktanAdresi(ham: unknown): string | null {
  const s = metin(ham);
  if (s === undefined || s.length > ADRES_SINIRI) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const temiz = u.protocol === 'https:' && u.hostname === 'claude.ai' && u.port === '' && u.username === ''
    && u.password === '' && u.search === '' && u.hash === '' && u.pathname.startsWith('/code/');
  return temiz && redact(u.href) === u.href ? u.href : null;
}

function sureli<T>(is: Promise<T>, ms: number): Promise<T | undefined> {
  let sayac: NodeJS.Timeout | undefined;
  const sure = new Promise<undefined>(coz => {
    sayac = setTimeout(() => coz(undefined), ms);
    sayac.unref();
  });
  return Promise.race([is, sure]).finally(() => clearTimeout(sayac));
}

/** RC'yi açar; hata, zaman aşımı ya da geçersiz adres → null. Asla fırlatmaz. */
export async function uzaktanAc(sorgu: ClaudeSorgu, ad: string, sinyal: AbortSignal): Promise<string | null> {
  if (sorgu.enableRemoteControl === undefined || sinyal.aborted) return null;
  try {
    const yanit = await sureli(sinyalleBekle(Promise.resolve(sorgu.enableRemoteControl(true, ad)), sinyal), ACMA_MS);
    return uzaktanAdresi(nesne(yanit)?.session_url);
  } catch {
    return null;
  }
}

/** En iyi çaba RC kapama, en çok 2 sn. */
export async function uzaktanKapat(sorgu: ClaudeSorgu): Promise<void> {
  if (sorgu.enableRemoteControl === undefined) return;
  try {
    await sureli(Promise.resolve(sorgu.enableRemoteControl(false)), KAPAMA_MS);
  } catch {
    // Oturum süreç çıkışında zaten arşivlenir.
  }
}

/** Koşu RC kipinde mi; seçenek hatası kapalı sayılır. */
export function uzaktanAcikMi(sec: UzaktanSecenekleri, t: KosuTanimi): boolean {
  try {
    return sec.uzaktanAcik?.(t) === true;
  } catch {
    return false;
  }
}

/** Tek koşunun RC yaşam döngüsü: ilk init'te bir kez açılır, koşu sonunda kapanır. */
export class UzaktanKosu {
  #durum: 'kapali' | 'aciliyor' | 'acik' | 'bitti' = 'kapali';

  constructor(
    private readonly t: KosuTanimi,
    private readonly sec: UzaktanSecenekleri,
    private readonly yayinla: (g: KosuOlayiGovdesi) => void,
  ) {}

  /** Ateşle-unut; yalnız ilk çağrı açar. */
  ac(sorgu: ClaudeSorgu | undefined, sinyal: AbortSignal): void {
    if (this.#durum !== 'kapali' || sorgu === undefined) return;
    this.#durum = 'aciliyor';
    void uzaktanAc(sorgu, uzaktanAdi(this.t), sinyal).then(url => {
      if (this.#durum !== 'aciliyor') return;
      if (url === null) {
        this.#durum = 'bitti';
        return;
      }
      this.#durum = 'acik';
      this.#bildir(url);
      // Olay metninde adres yok; adres yalnız uzaktanOturum alıcısına gider.
      this.yayinla({ type: 'bilgi', tur: 'uzaktan', metin: ACILDI_METNI });
    }).catch(() => undefined);
  }

  /** Koşu sonu: RC açıksa (ya da açılıyorsa) kapatılır, adres alıcısına null gider. Durdurulan koşuda süreç zaten kapanır. */
  async kapat(sorgu: ClaudeSorgu | undefined, sinyal: AbortSignal): Promise<void> {
    const onceki = this.#durum;
    this.#durum = 'bitti';
    if ((onceki === 'acik' || onceki === 'aciliyor') && sorgu !== undefined && !sinyal.aborted) await uzaktanKapat(sorgu);
    if (onceki === 'acik') this.#bildir(null);
  }

  #bildir(url: string | null): void {
    try {
      this.sec.uzaktanOturum?.(this.t, url);
    } catch {
      // Alıcı hatası koşuyu düşürmez.
    }
  }
}
