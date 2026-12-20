// Çalışan karakter yanıp söner (28 Kas): gömlek rengi parıltı rengine doğru nabız atar.
// Azaltılmış hareket tercihinde (çağıran bildirir) nabız yok, sabit yarım parıltı.
import type { GorselDurum } from '@ofis/sahne-model';

/** Etkin çalışma durumları; boşta, bitti, limit, hata ve onay bekleme parlamaz (onayın kendi balonu var). */
const CALISMA: ReadonlySet<GorselDurum> = new Set([
  'basladi', 'okuyor', 'dusunuyor', 'yaziyor', 'komut', 'ariyor', 'dagitim', 'salonda_calisiyor', 'dosya_teslim',
]);

export const PARILTI_RENGI = '#ffd34d';
/** Saniyedeki nabız sayısı. */
const NABIZ_HZ = 1.1;
const EN_COK = 0.8;
const SABIT = 0.5;

export function calisiyorMu(durum: GorselDurum): boolean {
  return CALISMA.has(durum);
}

/** 0 (parıltı yok) – EN_COK arası; çalışmıyorsa 0. */
export function pariltiOrani(durum: GorselDurum, saniye: number, azalt: boolean): number {
  if (!calisiyorMu(durum)) return 0;
  if (azalt) return SABIT;
  return ((Math.sin(saniye * NABIZ_HZ * 2 * Math.PI) + 1) / 2) * EN_COK;
}
