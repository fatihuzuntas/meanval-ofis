// Koşu bilgi olayları (kullanım, sıkıştırma, MCP uyarısı, yapılacaklar): görev kartının saf mantığı.
// Olaylar gevşek şemalıdır; alanlar elle daraltılır (masaüstü zod'a doğrudan bağlı değil; bozuk alan düşer).
import { tarayiciAraciMi, tarayiciOzetiAyir, type KayitliOlay } from '@ofis/contracts';
import { alanlar, metinAlani, sayiAlani } from '../../ortak/olayAlani.js';

export interface KullanimKaydi {
  giris: number;
  cikis: number;
  /** Abonelikte API eşdeğeri tahmindir; fatura değil. */
  maliyet: number | null;
}

export interface Yapilacak {
  metin: string;
  durum: 'bekliyor' | 'suruyor' | 'bitti';
}

const DURUMLAR: readonly string[] = ['bekliyor', 'suruyor', 'bitti'];

/** Ham listeyi daraltır; bozuk öğe düşer (en çok 50). */
function yapilacaklariAyir(ham: unknown): Yapilacak[] | null {
  if (!Array.isArray(ham)) return null;
  const sonuc: Yapilacak[] = [];
  for (const x of ham.slice(0, 50) as unknown[]) {
    if (typeof x !== 'object' || x === null) continue;
    const { metin, durum } = x as Record<string, unknown>;
    if (typeof metin === 'string' && typeof durum === 'string' && DURUMLAR.includes(durum)) {
      sonuc.push({ metin, durum: durum as Yapilacak['durum'] });
    }
  }
  return sonuc;
}

export interface KosuBilgileri {
  /** Görevin son koşusunun son `usage` değeri; koşular toplanmaz (sağlayıcıya göre oturum toplamı olabilir). */
  kullanim: KullanimKaydi | null;
  sikistirmalar: { metin: string; once: number | null; sonra: number | null }[];
  mcpUyarilari: string[];
  yapilacaklar: Yapilacak[] | null;
  /** Süren koşuya iletilen ara mesaj sayısı (`bilgi` tur 'mesaj'). */
  araMesajSayisi: number;
  /** Kesilen tur sayısı (`bilgi` tur 'kesildi'). */
  kesmeSayisi: number;
  /** Tarayıcı aracı olayları (Chrome eklentisi); hassas görev ve kayıt modunda olay boş gelir, null kalır. */
  tarayici: { eylemSayisi: number; sonEylem: string; sonAdres: string | null; reddedilen: number } | null;
  /** claude.ai uzak oturumu açılan koşu (`bilgi` tur 'uzaktan'); adres olayda yok, main host'tan çözer. */
  uzaktanRunId: string | null;
}

export function bosBilgiler(): KosuBilgileri {
  return { kullanim: null, sikistirmalar: [], mcpUyarilari: [], yapilacaklar: null, araMesajSayisi: 0, kesmeSayisi: 0, tarayici: null, uzaktanRunId: null };
}

/** Tarayıcı aracı olayı: start'ta eylem sayılır, adres her evrede, ret end'de. */
function tarayiciUygula(b: KosuBilgileri, o: KayitliOlay): void {
  const ad = metinAlani(o, 'ad');
  const ozet = metinAlani(o, 'ozet');
  if (ad === undefined || ozet === undefined || !tarayiciAraciMi(ad)) return;
  const evre = metinAlani(o, 'phase');
  const t = b.tarayici ?? { eylemSayisi: 0, sonEylem: '', sonAdres: null, reddedilen: 0 };
  const { eylem, adres } = tarayiciOzetiAyir(ozet);
  if (evre === 'start') {
    t.eylemSayisi += 1;
    t.sonEylem = eylem;
  }
  if (adres !== null) t.sonAdres = adres;
  if (evre === 'end' && alanlar(o)['reddedildi'] === true) t.reddedilen += 1;
  b.tarayici = t;
}

/** "navigate" / "computer left_click" → kısa Türkçe eylem etiketi. */
export function tarayiciEylemEtiketi(kisaAdVeEylem: string): string {
  const k = kisaAdVeEylem.toLowerCase();
  const kelimeler = k.split(/[\s:]+/);
  if (k.includes('navigate')) return 'Sayfaya gidiyor';
  if (/get_page_text|read_page|find/.test(k)) return 'Sayfayı okuyor';
  if (k.includes('form_input')) return 'Form dolduruyor';
  if (k.includes('file_upload')) return 'Dosya yüklüyor';
  if (k.includes('tabs_')) return 'Sekme yönetiyor';
  if (/select_browser|list_connected_browsers/.test(k)) return 'Tarayıcı seçiyor';
  if (k.includes('screenshot')) return 'Ekran görüntüsü alıyor';
  if (k.includes('click')) return 'Tıklıyor';
  if (kelimeler.includes('type') || kelimeler.includes('key')) return 'Yazıyor';
  return 'Tarayıcı eylemi';
}

/** Olayı görevin bilgilerine uygular; ilgisiz ya da bozuk olay yok sayılır. */
export function bilgiUygula(b: KosuBilgileri, o: KayitliOlay): void {
  if (o.type === 'usage') {
    const giris = sayiAlani(o, 'in');
    const cikis = sayiAlani(o, 'out');
    if (giris !== undefined && cikis !== undefined) b.kullanim = { giris, cikis, maliyet: sayiAlani(o, 'costUsd') ?? null };
    return;
  }
  if (o.type === 'tool_use') {
    tarayiciUygula(b, o);
    return;
  }
  if (o.type !== 'bilgi') return;
  const tur = metinAlani(o, 'tur');
  const metin = metinAlani(o, 'metin') ?? '';
  if (tur === 'sikistirma') {
    b.sikistirmalar = [...b.sikistirmalar, { metin, once: sayiAlani(o, 'onceToken') ?? null, sonra: sayiAlani(o, 'sonraToken') ?? null }].slice(-3);
  } else if (tur === 'mcp') {
    if (metin !== '' && !b.mcpUyarilari.includes(metin)) b.mcpUyarilari = [...b.mcpUyarilari, metin].slice(-5);
  } else if (tur === 'mesaj') {
    b.araMesajSayisi += 1;
  } else if (tur === 'kesildi') {
    b.kesmeSayisi += 1;
  } else if (tur === 'uzaktan') {
    b.uzaktanRunId = o.runId;
  } else if (tur === 'yapilacaklar') {
    const liste = yapilacaklariAyir(alanlar(o)['yapilacaklar']);
    if (liste !== null) b.yapilacaklar = liste;
  }
}

/** 12345 → "12,3k"; 950 → "950"; 1,2 milyon → "1,2M". */
export function belirtecMetni(n: number): string {
  const f = (x: number) => x.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
  if (n >= 1_000_000) return `${f(n / 1_000_000)}M`;
  if (n >= 1000) return `${f(n / 1000)}k`;
  return String(Math.round(n));
}

/** "≈ $0,12 · 12,3k giriş / 1,1k çıkış token"; maliyet yoksa yalnız token. */
export function kullanimMetni(k: KullanimKaydi): string {
  const token = `${belirtecMetni(k.giris)} giriş / ${belirtecMetni(k.cikis)} çıkış token`;
  if (k.maliyet === null) return token;
  const para = k.maliyet.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: k.maliyet < 0.01 && k.maliyet > 0 ? 4 : 2 });
  return `≈ $${para} · ${token}`;
}

export const KULLANIM_NOTU = 'API eşdeğeri tahmin, fatura değil';

export const YAPILACAK_IKONLARI: Readonly<Record<Yapilacak['durum'], { ikon: string; etiket: string }>> = {
  bekliyor: { ikon: '○', etiket: 'Bekliyor' },
  suruyor: { ikon: '◐', etiket: 'Sürüyor' },
  bitti: { ikon: '✓', etiket: 'Bitti' },
};

export function sikistirmaMetni(s: { once: number | null; sonra: number | null }): string {
  return s.once !== null && s.sonra !== null
    ? `Bağlam özetlendi (${belirtecMetni(s.once)} → ${belirtecMetni(s.sonra)} token)`
    : 'Bağlam özetlendi';
}
