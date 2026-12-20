// İş ilanı ayarı yetki/kalkan genişletmeleri: şirket adresi, kaynak listesi, hesap ve konu dış düzenlemede onaylıdır.
import type { OfisYaml } from '@ofis/contracts';
import type { FarkYolu } from './etkinDeger.js';

export const VARSAYILAN_ILAN_KONU = 'is-arama';

export type IlanOnaySonucu = {
  kategori: 'kalkan_gevsetme' | 'yetki_genisletme';
  aciklama: string;
};

function eklenenDizgeler(onceki: unknown, sonraki: unknown): string[] {
  const eski = new Set(Array.isArray(onceki) ? onceki.filter((x): x is string => typeof x === 'string') : []);
  const yeni = Array.isArray(sonraki) ? sonraki.filter((x): x is string => typeof x === 'string') : [];
  return yeni.filter((x) => !eski.has(x));
}

/**
 * `kisisel.ilan` altındaki kalkan/yetki etkili değişiklikleri sınıflandırır.
 * Şirket adresi ekleme/değiştirme ve kaynak genişletme kalkanı gevşetir; hesap/konu değişimi yetkiyi genişletir.
 * Şirket silme, kaynak daraltma/sıralama ve tüm bloğu kaldırma serbesttir.
 */
export function ilanOnayi(
  yol: FarkYolu,
  onceki: unknown,
  sonraki: unknown,
  yeni: OfisYaml,
): IlanOnaySonucu | undefined {
  if (yol[0] !== 'kisisel' || yol[1] !== 'ilan') return undefined;
  const yeniIlan = yeni.kisisel?.ilan;
  if (yeniIlan === undefined) return undefined;

  if (yol.length === 5 && yol[2] === 'sirketler' && yol[4] === 'adres' && typeof sonraki === 'string') {
    return {
      kategori: 'kalkan_gevsetme',
      aciklama: `İş ilanı şirket kariyer adresi eklendi veya değiştirildi: ${String(yol[3])}`,
    };
  }

  if (yol.length === 3 && yol[2] === 'kaynaklar' && Array.isArray(onceki)) {
    const eklenen = eklenenDizgeler(onceki, sonraki);
    // Modülü `{ etkin: false }` ile kapatırken silinen `kaynaklar` serbesttir; açık ekleme ya da etkinken silme onaylıdır.
    if (eklenen.length > 0 && (yeniIlan.etkin || yeniIlan.kaynaklar !== undefined)) {
      return {
        kategori: 'kalkan_gevsetme',
        aciklama: `İş ilanı kaynak listesi genişletildi: ${eklenen.join(', ')}`,
      };
    }
  }

  if (yol.length === 3 && yol[2] === 'hesap' && onceki !== sonraki) {
    // Hesap atama/değiştirme her zaman; silip varsayılan Chrome hesabına düşmek modül etkinken onaylıdır.
    if (sonraki !== undefined || yeniIlan.etkin) {
      return {
        kategori: 'yetki_genisletme',
        aciklama: `İş ilanı tarama hesabı değiştirildi: ${String(onceki ?? 'varsayılan')} → ${String(sonraki ?? 'varsayılan')}`,
      };
    }
  }

  if (yol.length === 3 && yol[2] === 'konu' && onceki !== sonraki && typeof sonraki === 'string') {
    // Yeni bloktaki varsayılan konu (`is-arama`) ve kapatırken varsayılana dönüş serbesttir.
    if (sonraki !== VARSAYILAN_ILAN_KONU || (onceki !== undefined && yeniIlan.etkin)) {
      return {
        kategori: 'yetki_genisletme',
        aciklama: `İş ilanı çalışma konusu değiştirildi: ${String(onceki ?? VARSAYILAN_ILAN_KONU)} → ${sonraki}`,
      };
    }
  }

  return undefined;
}
