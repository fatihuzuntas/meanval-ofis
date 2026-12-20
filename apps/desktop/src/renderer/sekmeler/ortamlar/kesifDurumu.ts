import type { KesifAgHataKodu, KesifAlani, KesifSicil, KesifUyarisi } from '@ofis/contracts';
import { aramaSuz } from '../../ortak/arama.js';
import type { Ton } from '../../tasarim/ton.js';

export const KESIF_AG_HATASI: Readonly<Record<KesifAgHataKodu, string>> = {
  izinsiz_hedef: 'Sorgu hedefine izin verilmiyor', ozel_adres: 'Özel adres reddedildi',
  yonlendirme: 'Yönlendirme reddedildi', zaman_asimi: 'Sorgu zaman aşımına uğradı',
  hiz_siniri: 'Sorgu hız sınırına ulaşıldı', gecersiz_yanit: 'Geçersiz yanıt',
  asiri_buyuk: 'Yanıt çok büyük', erisilemedi: 'Sorguya erişilemedi', ad_cozulemedi: 'Alan adı çözülemedi',
};
export function uyariTonu(uyari: KesifUyarisi): Ton {
  return uyari === 'gecti' ? 'hata' : uyari === 'yaklasiyor' ? 'uyari' : uyari === 'yok' ? 'iyi' : 'bilinmiyor';
}
export function bitisMetni(gun: number | null): string {
  return gun === null ? 'Bitiş bilinmiyor' : gun < 0 ? `${-gun} gün önce geçti` : gun === 0 ? 'Bugün bitiyor' : `${gun} gün kaldı`;
}
export function sicilMetni(sicil: KesifSicil): string | null {
  if (sicil.durum === 'desteklenmiyor') return 'Sicil sorgulanamıyor';
  if (sicil.durum === 'hata') return sicil.hata === null ? 'Sicil sorgusu başarısız' : KESIF_AG_HATASI[sicil.hata];
  if (sicil.durum === 'bulunamadi') return 'Sicil kaydı bulunamadı';
  if (sicil.durum === 'bekliyor') return 'Sicil sorgusu bekliyor';
  return null;
}
export function kesifAramaSuz(alanlar: readonly KesifAlani[], arama: string): readonly KesifAlani[] {
  return aramaSuz(alanlar, arama, (a) => [a.alan, ...a.kaynaklar, a.sicil.kayitSirketi, ...a.ns, ...a.mx,
    ...a.adresler.flatMap((d) => [d.fqdn, d.ipGrubu, d.cname, ...d.a, ...d.aaaa])]);
}
export function barinmaGruplari(alan: KesifAlani) {
  return alan.adresler.map((a) => ({ fqdn: a.fqdn, grup: a.ipGrubu }));
}
