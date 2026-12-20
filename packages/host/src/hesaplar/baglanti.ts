// Hesaplar ekranı yardımcıları: bağlantı testi sonucu eşleme, hesap evi çözümü, etiket görünümü.
// Bağlantı testi yalnız CLI durum komutundan (claude/codex) ya da `agy models` yoklamasından gelir;
// token/kimlik dosyası okunmaz, CLI çıktısı sonuca taşınmaz (yalnız sabit durum/neden kodu).
import { isAbsolute, join } from 'node:path';
import { redact, type HesapBaglantiDurumu, type HesapBaglantiNedeni, type HesapDurumu } from '@ofis/contracts';
import type { GirisDurumu } from './giris.js';

export interface BaglantiDegerlendirmesi {
  durum: HesapBaglantiDurumu;
  neden: HesapBaglantiNedeni | null;
}

/** `varsayilan` → CLI'nin kendi dizini (undefined); `~` ev altına; mutlak yol aynen; göreli yol → null. */
export function hesapEviCoz(home: string, ev: string): { dizin: string | undefined } | null {
  if (home === 'varsayilan') return { dizin: undefined };
  if (home === '~') return { dizin: ev };
  if (home.startsWith('~/')) return { dizin: join(ev, home.slice(2)) };
  return isAbsolute(home) ? { dizin: home } : null;
}

export function girisDurumundan(g: GirisDurumu): BaglantiDegerlendirmesi {
  if (g === 'acik') return { durum: 'bagli', neden: null };
  if (g === 'kapali') return { durum: 'bagliDegil', neden: null };
  return { durum: 'denetlenemedi', neden: 'yanit_yok' };
}

export function agyDurumundan(d: HesapDurumu['durum']): BaglantiDegerlendirmesi {
  if (d === 'hazir' || d === 'limitli') return { durum: 'bagli', neden: null };
  if (d === 'oturumYok') return { durum: 'bagliDegil', neden: null };
  if (d === 'kurulumYok') return { durum: 'denetlenemedi', neden: 'ikili_yok' };
  return { durum: 'denetlenemedi', neden: 'yanit_yok' };
}

/** İş `ms` içinde bitmezse `yedek` döner; zamanlayıcı süreci tutmaz. */
export function sureyleSinirla<T>(is: Promise<T>, ms: number, yedek: T): Promise<T> {
  let zamanlayici: NodeJS.Timeout | undefined;
  const sure = new Promise<T>((coz) => {
    zamanlayici = setTimeout(() => coz(yedek), ms);
    zamanlayici.unref();
  });
  return Promise.race([is, sure]).finally(() => clearTimeout(zamanlayici));
}

/** Ekranda gösterilecek etiket: kontrol karakteri yok, sır maskeli, ≤ 200; `@` süzülmez (kayıt modu kapalı). */
export function etiketGorunumu(ham: string | undefined): string | null {
  if (ham === undefined) return null;
  const temiz = redact(ham.replace(/\p{Cc}/gu, ' ').trim()).slice(0, 200).trim();
  return temiz.length > 0 ? temiz : null;
}
