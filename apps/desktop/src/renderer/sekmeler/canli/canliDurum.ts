// Canlı akışın saf mantığı: bekleyen onay ve açık eylem önerileri + olay akışı satırları (plan §7.5, §13).
import { EylemKartiYukuSemasi, type EylemKartiYuku, type KayitliOlay } from '@ofis/contracts';
import { alanlar, metinAlani, sayiAlani } from '../../ortak/olayAlani.js';
import type { Uzlastirma } from '../../durum/uzlastirma.js';

export interface BekleyenOnay {
  onayId: string;
  runId: string;
  gorevId: string | null;
  tur: string;
  ozet: string;
  ts: number;
  /** Açılış olayının kimliği; host görüntüsünden gelen kayıtta 0. */
  olayId: number;
}

export interface AcikEylem {
  eylemId: string;
  runId: string;
  gorevId: string | null;
  tur: string;
  kart: EylemKartiYuku;
  ts: number;
  olayId: number;
}

const ONAY_KAPANIS = new Set(['onay.cozuldu', 'onay.suresiDoldu']);
const EYLEM_KAPANIS = new Set(['eylem.yurutuldu', 'eylem.reddedildi', 'eylem.hata']);

/**
 * Host görüntüsü varsa kaynak odur: görüntüdeki açık kayıtlar + yalnız görüntüden sonra (olayId > sonOlayId) açılanlar.
 * Görüntüde olmayan eski açılış olayı (olaysız süresi dolan onay) yeniden görünmez; tampondan taşan kart kaybolmaz.
 */
function uzlastir<T extends { olayId: number }>(
  olayAcik: readonly T[], kimlik: (k: T) => string, host: readonly T[] | null | undefined, sonOlayId: number, kapali: ReadonlySet<string>,
): T[] {
  if (host === null || host === undefined) return [...olayAcik];
  const sonuc = new Map<string, T>();
  for (const k of host) if (!kapali.has(kimlik(k))) sonuc.set(kimlik(k), k);
  for (const k of olayAcik) if (k.olayId > sonOlayId && !sonuc.has(kimlik(k))) sonuc.set(kimlik(k), k);
  return [...sonuc.values()];
}

export function bekleyenOnaylar(olaylar: readonly KayitliOlay[], uz: Uzlastirma | null = null): BekleyenOnay[] {
  const kapali = new Set<string>();
  for (const o of olaylar) {
    const id = metinAlani(o, 'onayId');
    if (ONAY_KAPANIS.has(o.type) && id !== undefined) kapali.add(id);
  }
  const sonuc: BekleyenOnay[] = [];
  for (const o of olaylar) {
    const onayId = metinAlani(o, 'onayId');
    const runId = metinAlani(o, 'runId');
    if (o.type !== 'onay.bekliyor' || onayId === undefined || runId === undefined || kapali.has(onayId)) continue;
    sonuc.push({
      onayId, runId, gorevId: metinAlani(o, 'gorevId') ?? null, tur: metinAlani(o, 'tur') ?? 'bilinmiyor',
      ozet: metinAlani(o, 'ozet') ?? '', ts: o.ts, olayId: o.id,
    });
  }
  return uzlastir(sonuc, (k) => k.onayId, uz?.onaylar, uz?.onaySonOlayId ?? uz?.sonOlayId ?? 0, kapali).sort((a, b) => a.ts - b.ts);
}

export function acikEylemler(olaylar: readonly KayitliOlay[], uz: Uzlastirma | null = null): AcikEylem[] {
  const kapali = new Set<string>();
  for (const o of olaylar) {
    const id = metinAlani(o, 'eylemId');
    if (EYLEM_KAPANIS.has(o.type) && id !== undefined) kapali.add(id);
  }
  const sonuc: AcikEylem[] = [];
  for (const o of olaylar) {
    const eylemId = metinAlani(o, 'eylemId');
    const runId = metinAlani(o, 'runId');
    if (o.type !== 'eylem.onerildi' || eylemId === undefined || runId === undefined || kapali.has(eylemId)) continue;
    const kart = EylemKartiYukuSemasi.safeParse(alanlar(o)['kart']);
    if (!kart.success) continue;
    sonuc.push({ eylemId, runId, gorevId: metinAlani(o, 'gorevId') ?? null, tur: kart.data.oneri.tur, kart: kart.data, ts: o.ts, olayId: o.id });
  }
  return uzlastir(sonuc, (k) => k.eylemId, uz?.eylemler, uz?.eylemSonOlayId ?? uz?.sonOlayId ?? 0, kapali).sort((a, b) => a.ts - b.ts);
}

export const ONAY_TUR_ETIKETLERI: Readonly<Record<string, string>> = {
  'git.push': 'Git push', deploy: 'Deploy / restart', yayin: 'Yayınlama', mesaj: 'Mesaj / e-posta', odeme: 'Ödeme',
  'db.canli': 'Canlı veritabanı yazımı', 'silme.kalici': 'Klasör dışında kalıcı silme', 'uzak.kabuk': 'Uzak kabuk',
  'mcp.dis': 'Dış MCP çağrısı', tarayici: 'Tarayıcı eylemi',
};

export const EYLEM_TUR_ETIKETLERI: Readonly<Record<string, string>> = {
  'git.push': 'Git push önerisi', komut: 'Komut önerisi', deploy: 'Deploy önerisi', bilgi: 'Bilgi notu',
};

export interface AkisSatiri {
  id: number;
  ts: number;
  tur: string;
  metin: string;
  /** Gövde (model/araç metni) içeriyor mu: kayıt modunda gizlenir. */
  govde: boolean;
  /** Kayıt modunda adsız (proje/dal adı yok) metin; yoksa gövde kuralı geçerli. */
  adsiz?: string;
}

const GOREV_AD: Readonly<Record<string, string>> = {
  'gorev.olustu': 'Görev oluştu', 'gorev.basladi': 'Görev başladı', 'gorev.bitti': 'Görev bitti',
  'gorev.iptal': 'Görev iptal', 'gorev.hata': 'Görev hata verdi', 'adim.kuyrukta': 'Adım kuyrukta',
  'adim.basladi': 'Adım başladı', 'adim.bitti': 'Adım bitti', 'adim.hata': 'Adım hata verdi',
  'onay.bekliyor': 'Onay bekliyor', 'onay.cozuldu': 'Onay yanıtlandı', 'onay.suresiDoldu': 'Onay süresi doldu',
  'eylem.onerildi': 'Eylem önerildi', 'eylem.yurutuldu': 'Eylem yürütüldü', 'eylem.reddedildi': 'Eylem reddedildi',
  'eylem.hata': 'Eylem hata verdi', 'artifact.created': 'Çıktı üretildi', 'plan.hazir': 'Plan hazır',
};

function satirYap(o: KayitliOlay): AkisSatiri | null {
  const temel = { id: o.id, ts: o.ts, tur: o.type };
  // Limitte host adımı `adim.hata` ile bildirir; bu hata değil bekleyiştir (canlı 6 F).
  if (o.type === 'adim.hata' && (metinAlani(o, 'durum') === 'limit_bekliyor' || metinAlani(o, 'neden') === 'limitli')) {
    return { ...temel, metin: 'Adım limit bekliyor', govde: false };
  }
  const ad = GOREV_AD[o.type];
  if (ad !== undefined) return { ...temel, metin: ad, govde: false };
  switch (o.type) {
    case 'started': return { ...temel, metin: 'Koşu başladı', govde: false };
    case 'text': return { ...temel, metin: metinAlani(o, 'text') ?? '', govde: true };
    case 'tool_use': {
      if (metinAlani(o, 'phase') !== 'end') return null;
      return { ...temel, metin: `${metinAlani(o, 'ad') ?? 'araç'}: ${metinAlani(o, 'ozet') ?? ''}`, govde: true };
    }
    case 'waiting_permission': return { ...temel, metin: `Onay bekleniyor: ${metinAlani(o, 'ozet') ?? ''}`, govde: true };
    case 'permission_resolved':
      return o.uzak === true ? { ...temel, metin: "claude.ai'de cevaplandı", govde: false } : null;
    case 'telegram.komut': {
      // Kayıt modunda host `komut` alanını düşürür; olmayan alan yazılmaz (soru işareti yok).
      const parca = [metinAlani(o, 'komut'), metinAlani(o, 'durum')].filter((x): x is string => x !== undefined);
      const adsiz = parca.length === 0 ? 'Telefon komutu' : `Telefon komutu: ${parca.join(' · ')}`;
      const proje = metinAlani(o, 'projeId');
      return { ...temel, metin: proje === undefined ? adsiz : `${adsiz} · ${proje}`, govde: false, adsiz };
    }
    case 'worktree.hazir': {
      // Kayıt modunda sayılar, sonuç ve dal düşer; eksik parça atlanır.
      const dosya = sayiAlani(o, 'degisenDosya');
      const commit = sayiAlani(o, 'yeniCommit');
      const sonuc = metinAlani(o, 'sonuc');
      const sayilar = [
        dosya === undefined ? null : `${dosya} değişen dosya`,
        commit === undefined ? null : `${commit} yeni commit`,
      ].filter((x): x is string => x !== null);
      const govde = [sayilar.join(', '), sonuc].filter((x): x is string => x !== undefined && x !== '');
      const adsiz = govde.length === 0 ? 'Worktree hazır' : `Worktree hazır: ${govde.join(' · ')}`;
      const dal = metinAlani(o, 'dal');
      return { ...temel, metin: dal === undefined ? adsiz : `${adsiz} · dal ${dal}`, govde: false, adsiz };
    }
    case 'done': return { ...temel, metin: 'Koşu tamamlandı', govde: false };
    case 'error': return { ...temel, metin: metinAlani(o, 'mesaj') ?? 'Hata', govde: true };
    case 'rate_limit': return { ...temel, metin: `Kota: ${metinAlani(o, 'window') ?? '?'} (${metinAlani(o, 'status') ?? '?'})`, govde: false };
    default: return null;
  }
}

/** En yeni üstte; gürültülü türler (usage, reasoning, tool başlangıcı) elenir. */
export function akisSatirlari(olaylar: readonly KayitliOlay[], en = 80): AkisSatiri[] {
  const sonuc: AkisSatiri[] = [];
  for (let i = olaylar.length - 1; i >= 0 && sonuc.length < en; i -= 1) {
    const o = olaylar[i];
    const s = o === undefined ? null : satirYap(o);
    if (s !== null) sonuc.push(s);
  }
  return sonuc;
}
