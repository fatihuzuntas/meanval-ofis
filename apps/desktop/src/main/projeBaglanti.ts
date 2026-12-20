// Proje kartı "Canlıyı aç · Demoyu aç · Coolify'da aç" (plan §5.4, §8.4): renderer yalnız proje kimliği ve
// bağlantı türü gönderir; adres host'un onaylı yapılandırmadan kurduğu panodan okunur, renderer URL'si açılmaz.
import { PanoBaglantiTuruSemasi, ProjePanoSonucuSemasi, type PanoBaglantiTuru } from '@ofis/contracts';
import type { KopruHatasi } from '../ortak/kopru.js';

export type ProjeBaglantiIstegi = { ok: true; projeId: string; tur: PanoBaglantiTuru } | { ok: false; hata: KopruHatasi };
export type ProjeBaglantiCozumu = { ok: true; url: string } | { ok: false; hata: KopruHatasi };

const ENGEL_MESAJI: Readonly<Record<string, string>> = {
  kayit_modu: 'Kayıt modunda bağlantılar kapalı',
  https_degil: 'Yalnız https adresleri açılır',
  belirsiz: 'Coolify uygulaması belirsiz',
};

export function projeBaglantiIstegiDogrula(projeId: unknown, tur: unknown): ProjeBaglantiIstegi {
  const t = PanoBaglantiTuruSemasi.safeParse(tur);
  if (typeof projeId !== 'string' || projeId.length === 0 || projeId.length > 200 || !t.success) {
    return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Proje bağlantısı isteği geçersiz' } };
  }
  return { ok: true, projeId, tur: t.data };
}

/** Sistem tarayıcısına yalnız kimlik bilgisi taşımayan https adresi gider. */
export function disaAcilabilirUrl(ham: string): string | null {
  try {
    const u = new URL(ham);
    return u.protocol === 'https:' && u.hostname.length > 0 && u.username === '' && u.password === '' ? u.href : null;
  } catch {
    return null;
  }
}

/** Host pano yanıtından istenen bağlantıyı çözer; kayıt modu, engel veya https dışı adres reddedilir. */
export function projeBaglantiUrlCoz(pano: unknown, projeId: string, tur: PanoBaglantiTuru): ProjeBaglantiCozumu {
  const p = ProjePanoSonucuSemasi.safeParse(pano);
  if (!p.success) return { ok: false, hata: { kod: 'yanit_gecersiz', mesaj: 'Pano yanıtı doğrulanamadı' } };
  if (p.data.gizli) return { ok: false, hata: { kod: 'kayit_modu', mesaj: ENGEL_MESAJI['kayit_modu'] ?? '' } };
  const baglanti = p.data.projeler.find(x => x.id === projeId)?.canli?.baglantilar.find(b => b.tur === tur);
  if (baglanti === undefined) return { ok: false, hata: { kod: 'baglanti_yok', mesaj: 'Projede bu bağlantı tanımlı değil' } };
  if (baglanti.engel !== null) {
    return { ok: false, hata: { kod: baglanti.engel, mesaj: ENGEL_MESAJI[baglanti.engel] ?? 'Bağlantı şu an açılamaz' } };
  }
  const url = baglanti.url === null ? null : disaAcilabilirUrl(baglanti.url);
  if (url === null) return { ok: false, hata: { kod: 'url_reddedildi', mesaj: ENGEL_MESAJI['https_degil'] ?? '' } };
  return { ok: true, url };
}
