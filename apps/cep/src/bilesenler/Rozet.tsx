// Durum rozeti, şerit ve iş/sonuç etiketleri: renk tek başına anlam taşımaz (ikon + metin).
import type { ReactElement, ReactNode } from 'react';
import type { IsKartiDurumu, IslemKaydi } from '../cekirdek/durum.js';
import { Ikon, type IkonAdi } from './Ikon.js';

export type Ton = 'hata' | 'uyari' | 'surec' | 'durgun' | 'bilinmiyor' | 'iyi';

export const TON_IKONU: Readonly<Record<Ton, IkonAdi>> = {
  iyi: 'onay',
  hata: 'carpi',
  uyari: 'ucgen',
  surec: 'dongu',
  durgun: 'durdur',
  bilinmiyor: 'soru',
};

export function DurumRozeti(p: { ton: Ton; etiket: string; ikon?: IkonAdi }): ReactElement {
  return (
    <span className="t-rozet" data-ton={p.ton}>
      <Ikon ad={p.ikon ?? TON_IKONU[p.ton]} boyut={14} />
      {p.etiket}
    </span>
  );
}

export function Serit(p: { ton: Ton; ikon?: IkonAdi; children: ReactNode; rol?: 'status' | 'alert' }): ReactElement {
  return (
    <div className="t-serit" data-ton={p.ton} role={p.rol}>
      <Ikon ad={p.ikon ?? TON_IKONU[p.ton]} boyut={16} />
      <div className="t-kesik">{p.children}</div>
    </div>
  );
}

export const IS_DURUM_ETIKETI: Readonly<Record<IsKartiDurumu, { etiket: string; ton: Ton; ikon?: IkonAdi }>> = {
  telefonda: { etiket: 'Telefonda', ton: 'durgun', ikon: 'telefon' },
  rolede: { etiket: 'Kuyrukta — Mac uyanınca başlar', ton: 'uyari', ikon: 'bulut' },
  mac_aldi: { etiket: 'Mac aldı', ton: 'surec', ikon: 'kutu' },
  planlandi: { etiket: 'Planlandı', ton: 'surec' },
  plan_bekliyor: { etiket: 'Plan onayı bekliyor', ton: 'uyari', ikon: 'kalkan' },
  calisiyor: { etiket: 'Çalışıyor', ton: 'surec' },
  onay_bekliyor: { etiket: 'Onay bekliyor', ton: 'uyari', ikon: 'kalkan' },
  bitti: { etiket: 'Bitti', ton: 'iyi' },
  hata: { etiket: 'Hata', ton: 'hata' },
  iptal: { etiket: 'İptal edildi', ton: 'durgun' },
  ret: { etiket: 'Reddedildi', ton: 'hata' },
  belirsiz: { etiket: 'Belirsiz', ton: 'bilinmiyor' },
  suresi_doldu: { etiket: 'Süresi doldu', ton: 'hata', ikon: 'saat' },
};

/** Mac'in sonuç kodları ve röle/yerel kodlar için kısa Türkçe açıklama. */
const KOD_METNI: Readonly<Record<string, string>> = {
  gecersiz_yuk: 'İstek geçersiz.',
  ek_gonderilemedi: 'Fotoğraf gönderilemedi',
  proje_yok: 'Proje bulunamadı.',
  gm_kapali: 'Genel müdür kapalı.',
  plan_olusturulamadi: 'Plan oluşturulamadı.',
  desteklenmiyor: 'Bu işlem desteklenmiyor.',
  gorev_yok: 'Görev bulunamadı',
  google_yazma_izni: 'Google yazma izni yok; Mac’te bağlantıyı yenileyin',
  google_hata: 'Google’a yazılamadı',
  baslamis: 'İş başlamış; artık iptal edilemez.',
  surdurulemez: 'Bu işin konuşması sürdürülemedi; yeni iş olarak gönder.',
  oturum_gerekli: 'Önce Mac PIN’iyle oturum aç.',
  pin_yanlis: 'PIN yanlış.',
  pin_kilitli: 'Çok fazla yanlış PIN; oturum kilitli.',
  pin_yok: 'Mac’te PIN tanımlı değil.',
  jeton_gecersiz: 'Onay kartı geçersiz ya da kullanılmış.',
  kart_kapali: 'Onay kartı kapanmış.',
  cevrimdisi_onay_yok: 'Mac çevrimdışıyken verilen onay yürütülmez; yeniden onayla.',
  suresi_doldu: 'Süresi doldu.',
  kayit_modu: 'Mac kayıt modunda.',
  kasa_kilitli: 'Kişisel kasa kilitli.',
  hatirlatma_yok: 'Hatırlatma bulunamadı.',
  ilac_kapali: 'Hatırlatmalar kapalı.',
  revizyon_uyusmuyor: 'Bu hatırlatma başka yerden yanıtlanmış.',
  not_yok: 'Öğe bulunamadı.',
  salt_okunur: 'Bu öğe salt okunur.',
  calistir_hatasi: 'Çalıştırılamadı.',
  cihaz_iptal: 'Bu cihazın erişimi iptal edildi.',
  belirsiz: 'Sonuç belirsiz (Mac işlem sırasında kapanmış olabilir).',
  ic_hata: 'Mac’te iç hata.',
  ag_hatasi: 'Röleye ulaşılamadı; yeniden denenecek.',
  kuyruk_dolu: 'Röle kuyruğu dolu; yeniden denenecek.',
  cok_buyuk: 'İstek çok büyük.',
  cihaz_yok: 'İş kaydedilemedi. Eşleme etkin mi?',
  telefon_kuyrugu_dolu: 'Telefonda gönderilmeyi bekleyen fotoğraf çok; önce onlar gitsin.',
  telefon_depo_dolu: 'Telefonun depolama alanı dolu; fotoğraf kaydedilemedi.',
  iptal: 'İptal edildi.',
  terminal_bitti: 'Terminal oturumu bitti. Aynı terminalde devam edebilir ya da işi baştan gönderebilirsin.',
  terminal_kesildi: 'Terminal oturumu kesildi.',
  terminal_kapandi: 'Terminal oturumu kapandı. Aynı terminalde devam edebilir ya da işi baştan gönderebilirsin.',
};

export function kodMetni(kod: string | undefined): string | null {
  if (kod === undefined) return null;
  return KOD_METNI[kod] ?? `Kod: ${kod}`;
}

/** HH:MM (yerel saat). */
export function saatMetni(ms: number): string {
  return new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(ms);
}

export function tarihSaatMetni(ms: number): string {
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);
}

/** Telefondan gönderilen tek işlemin durumu (gönderiliyor, kuyrukta, işlendi ya da ret metni). */
export function IslemDurumu(p: { kayit: IslemKaydi | undefined; tamamEtiketi?: string | undefined }): ReactElement | null {
  const k = p.kayit;
  if (k === undefined) return null;
  if (k.durum === 'gonderiliyor') return <DurumRozeti ton="durgun" ikon="telefon" etiket="Gönderiliyor" />;
  if (k.durum === 'rolede') return <DurumRozeti ton="uyari" ikon="bulut" etiket="Kuyrukta — Mac uyanınca işlenir" />;
  if (k.durum === 'tamam' || k.durum === 'zaten') return <DurumRozeti ton="iyi" etiket={p.tamamEtiketi ?? 'İşlendi'} />;
  return <DurumRozeti ton="hata" etiket={kodMetni(k.kod) ?? 'İşlenemedi'} />;
}
