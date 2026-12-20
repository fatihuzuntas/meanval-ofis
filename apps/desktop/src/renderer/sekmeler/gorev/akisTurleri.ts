// Görev kartı canlı akışının satır sözleşmesi (terminaldeki Claude Code gibi kronolojik görünüm).
// Saf üretici `akisSatirlari.ts`, görünüm `GorevAkisi.tsx`; ikisi de yalnız bu tiplere dayanır.
import type { GorevSorusu } from '@ofis/contracts';

/** Araç satırının durumu: başlangıç gelip bitiş gelmediyse sürüyor. */
export type AracDurumu = 'suruyor' | 'tamam' | 'basarisiz' | 'reddedildi';

/** Kart onayı satırının durumu (`waiting_permission` → `permission_resolved`). */
export type OnayDurumu = 'bekliyor' | 'izin' | 'ret' | 'uzak';

interface SatirTabani {
  /** Satırı başlatan olayın `id`'si; React anahtarı ve sıralama. */
  id: number;
  ts: number;
  runId: string;
  /** Alt ajan / iş akışı girintisi (`ustAraId` zinciri); kök 0, en çok 4. */
  derinlik: number;
}

export type AkisSatiri =
  | (SatirTabani & { tur: 'kosu'; olay: 'basladi' | 'bitti' | 'hata' | 'kesildi'; metin: string })
  /** Asistan metni (`text`); düz metin, Markdown yorumlanmaz. */
  | (SatirTabani & { tur: 'metin'; metin: string })
  | (SatirTabani & { tur: 'dusunce'; metin: string })
  /** `tool_use` başla + bitti tek satırda birleşir; `ilerleme` aynı `araId`'li satıra yazılır. */
  | (SatirTabani & {
    tur: 'arac';
    araId: string | null;
    ad: string;
    ozet: string;
    kind: string;
    durum: AracDurumu;
    /** Bitiş − başlangıç (ms); bitiş yoksa ya da eşleşmediyse null. */
    sureMs: number | null;
    akisAdi: string | null;
    ilerleme: string | null;
  })
  /** TodoWrite: önceki listeye göre yeni ya da durumu değişen maddeler (ilk listede tümü). */
  | (SatirTabani & { tur: 'yapilacak'; degisenler: { metin: string; durum: 'bekliyor' | 'suruyor' | 'bitti' }[] })
  | (SatirTabani & { tur: 'onay'; ozet: string; durum: OnayDurumu })
  /** `done.soru`: seçenekler yalnız gösterilir; yanıt düğmeleri `YanitKutusu`'nda kalır. */
  | (SatirTabani & { tur: 'soru'; soru: GorevSorusu })
  /** `bilgi` mesaj/kesildi/sikistirma/mcp/uzaktan ve `error`: tek satırlık not. */
  | (SatirTabani & { tur: 'not'; seviye: 'bilgi' | 'uyari' | 'hata'; metin: string });

/** Kartta varsayılan gösterilen son satır sayısı. */
export const AKIS_GORUNEN_SATIR = 12;
/** Girinti tavanı (döngü ve derin ağaçta taşmayı önler). */
export const AKIS_EN_DERIN = 4;
