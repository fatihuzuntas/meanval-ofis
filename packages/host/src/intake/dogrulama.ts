// Saf taslak doğrulaması (plan §20.2): tutar, taksit, tarih sırası, çoklu para birimi. I/O yok.
import type { IntakeSorun, IntakeTaslagi } from '@ofis/contracts';
import { vadeGecmisMi } from './tarih.js';

export function tutarYaz(kurus: number, paraBirimi: string): string {
  const isaret = kurus < 0 ? '-' : '';
  const mutlak = Math.abs(kurus);
  const tam = Math.trunc(mutlak / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${isaret}${tam},${String(mutlak % 100).padStart(2, '0')} ${paraBirimi}`;
}

function sorun(alan: string, kod: string, mesaj: string, siddet: IntakeSorun['siddet'], soru?: string): IntakeSorun {
  return { alan, kod, mesaj, siddet, ...(soru === undefined ? {} : { soru }) };
}

export function dogrula(taslak: IntakeTaslagi, simdiMs: number): IntakeSorun[] {
  const s: IntakeSorun[] = [];
  const fiyat = taslak.fiyat.deger;
  const plan = taslak.odemePlani.deger ?? [];
  const hizmetler = taslak.yenilenenHizmetler.deger ?? [];

  if (fiyat && fiyat.tutarKurus < 0) {
    s.push(sorun('fiyat', 'negatif_tutar', 'Fiyat negatif olamaz.', 'hata', 'Fiyat negatif görünüyor; doğru tutar nedir?'));
  }
  plan.forEach((t, i) => {
    if (t.tutarKurus < 0) {
      s.push(sorun(`odemePlani[${i}]`, 'negatif_tutar', `Taksit "${t.key}" negatif olamaz.`, 'hata',
        `"${t.key}" taksiti negatif görünüyor; doğru tutar nedir?`));
    }
    if (t.vade !== null && vadeGecmisMi(t.vade, simdiMs)) {
      s.push(sorun(`odemePlani[${i}]`, 'vade_gecmis', `"${t.key}" vadesi (${t.vade}) geçmişte.`, 'uyari'));
    }
  });
  hizmetler.forEach((h, i) => {
    if (h.tutarKurus !== null && h.tutarKurus < 0) {
      s.push(sorun(`yenilenenHizmetler[${i}]`, 'negatif_tutar', `Hizmet "${h.key}" tutarı negatif olamaz.`, 'hata',
        `"${h.label}" tutarı negatif görünüyor; doğru tutar nedir?`));
    }
    if (h.periodEnd === null) {
      s.push(sorun(`yenilenenHizmetler[${i}]`, 'hizmet_donem_sonu_yok', `Hizmet "${h.key}" dönem sonu tarihi yok.`, 'soru',
        'Yenilenen hizmetin dönem sonu (bitiş) tarihi nedir?'));
    }
  });

  if (plan.length > 0 && taslak.fiyat.durum !== 'dolu') {
    s.push(sorun('odemePlani', 'plan_kesin_degil', 'Fiyat bilinmiyor; taksit planı kesinleştirilemez.', 'uyari',
      'Taksit planını kesinleştirmek için önce fiyatı söyler misin?'));
  }

  if (fiyat && plan.length > 0 && fiyat.tutarKurus >= 0) {
    // Taksitler yalnız fiyatla aynı para biriminde toplanır; başka para birimi sessizce çevrilmez.
    const ayni = plan.filter((t) => t.paraBirimi === fiyat.paraBirimi);
    const farkli = [...new Set(plan.filter((t) => t.paraBirimi !== fiyat.paraBirimi).map((t) => t.paraBirimi))];
    if (farkli.length > 0) {
      s.push(sorun('odemePlani', 'coklu_para_birimi',
        `Fiyat ${fiyat.paraBirimi}, taksitlerde ${farkli.join(', ')} var; çevrilmedi.`, 'soru',
        `Fiyat ${fiyat.paraBirimi} ama bazı taksitler ${farkli.join(', ')}. Hangi para birimi geçerli? (Ben çevirmem.)`));
    }
    const toplam = ayni.reduce((a, t) => a + t.tutarKurus, 0);
    if (toplam !== fiyat.tutarKurus) {
      const fark = fiyat.tutarKurus - toplam;
      s.push(sorun('odemePlani', 'taksit_fark',
        `Taksitler ${tutarYaz(toplam, fiyat.paraBirimi)}, fiyat ${tutarYaz(fiyat.tutarKurus, fiyat.paraBirimi)}; `
        + `fark ${tutarYaz(fark, fiyat.paraBirimi)}.`, 'soru',
        `Taksitler toplamı ${tutarYaz(toplam, fiyat.paraBirimi)}, fiyat ${tutarYaz(fiyat.tutarKurus, fiyat.paraBirimi)}; `
        + `${tutarYaz(Math.abs(fark), fiyat.paraBirimi)} fark var. Hangisi doğru?`));
    }
  }

  const bas = taslak.baslangic.deger, bit = taslak.bitis.deger;
  if (bas !== null && bit !== null && bit < bas) {
    s.push(sorun('bitis', 'tarih_sirasi', `Bitiş (${bit}) başlangıçtan (${bas}) önce olamaz.`, 'soru',
      `Teslim tarihi (${bit}) başlangıçtan (${bas}) önce görünüyor; hangisi yanlış?`));
  }

  if (hizmetler.some((h) => h.tutarKurus !== null) && taslak.hizmetFiyataDahil.durum === 'bilinmiyor') {
    s.push(sorun('hizmetFiyataDahil', 'hizmet_dahil_mi', 'Hizmet tutarı fiyata dahil mi belli değil.', 'soru',
      'Domain/hosting/bakım tutarı proje fiyatına dahil mi, ayrıca mı tahsil edilecek? (Çift tahakkuk olmasın.)'));
  }

  const alanBitis = taslak.domain.deger?.bitis ?? null;
  const domainBitisi = hizmetler.find((h) => h.type === 'domain' && h.periodEnd !== null)?.periodEnd ?? null;
  if (alanBitis !== null && domainBitisi !== null && domainBitisi !== alanBitis) {
    s.push(sorun('domain', 'domain_celiski', `Domain bitişi ${alanBitis}, hizmet dönemi sonu ${domainBitisi}.`, 'soru',
      `Domain bitişi iki yerde farklı (${alanBitis} / ${domainBitisi}); hangisi doğru?`));
  }

  const kurum = taslak.kurum.deger;
  if (kurum?.secim === 'diger' && (kurum.kurumId === undefined || kurum.kurumId.length === 0)) {
    s.push(sorun('kurum', 'kurum_eksik', '"Diğer" seçildi ama kurum belirtilmedi.', 'soru',
      'Hangi mevcut kurum (ya da yeni kurum adı)?'));
  }
  return s;
}

/** İletişim (e-posta/telefon) ve fiyat yoksa kayıt saklanabilir ama kabul tamamlandı sayılmaz. */
export function kabulTamamMi(taslak: IntakeTaslagi, sorunlar: readonly IntakeSorun[]): boolean {
  const iletisim = taslak.email.durum === 'dolu' || taslak.telefon.durum === 'dolu';
  return iletisim && taslak.fiyat.durum === 'dolu' && sorunlar.every((x) => x.siddet === 'uyari');
}
