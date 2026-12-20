// "Kim ne yapabilir" gösterim mantığı (plan §23.5, M3 kabul 16-17): "hazır" yalnız taze ve kanıtlı probe
// kaydıyla gösterilir. Matris tohumu (tohumKanit) kanıt sayılmaz; probe'suz hücre "Test edilmedi" görünür.
import type {
  KanitDuzeyi, YetenekDurumu, YetenekHucresi, YetenekKaynagi, YetenekSatiri, YetenekSaglayici, YetenekYoklaSonucu,
} from '@ofis/contracts';

export const DURUM_ETIKETLERI: Readonly<Record<YetenekDurumu, string>> = {
  hazir: 'Çalışır',
  baglanti_gerekli: 'Bağlantı gerekli',
  bilinmiyor: 'Test edilmedi',
  kapali: 'Kapalı',
  desteklenmiyor: 'Desteklenmiyor',
};

export const KANIT_ETIKETLERI: Readonly<Record<KanitDuzeyi, string>> = {
  denendi: 'Denendi',
  yardim_dokuman: 'Yardım/doküman',
  tahmin: 'Tahmin',
};

/** Hücre kanıtının kaynağı (host `kaynak` alanı). */
export const KAYNAK_ETIKETLERI: Readonly<Record<YetenekKaynagi, string>> = {
  cli: 'CLI yoklaması',
  kosu: 'Ofis koşusu',
  elle: 'Elle beyan',
  belge: 'Belge (test edilmedi)',
  zaman_asimi: 'Zaman aşımı',
};

export const SAGLAYICI_ETIKETLERI: Readonly<Record<YetenekSaglayici, string>> = {
  claude: 'Claude', codex: 'Codex', agy: 'agy',
};

/** Hücre ancak kanıtlı probe + gözlem zamanıyla "hazır" olabilir. */
export function hucreKanitliHazirMi(h: YetenekHucresi): boolean {
  return h.durum === 'hazir' && h.kanit !== null && h.gozlemZamani !== null;
}

/** Ekranda gösterilecek durum: sunucu "hazır" dese bile kanıt yoksa "bilinmiyor". */
export function hucreGorunenDurum(h: YetenekHucresi): YetenekDurumu {
  if (h.durum === 'hazir' && !hucreKanitliHazirMi(h)) return 'bilinmiyor';
  return h.durum;
}

export function satirKanitliHazirMi(s: YetenekSatiri): boolean {
  return s.durum === 'hazir' && s.hucreler.some(hucreKanitliHazirMi);
}

export function satirGorunenDurum(s: YetenekSatiri): YetenekDurumu {
  if (s.durum === 'hazir' && !satirKanitliHazirMi(s)) return 'bilinmiyor';
  return s.durum;
}

/** Satır etiketi: doğrudan üretim yoksa açıkça yazılır. */
export function satirDurumEtiketi(s: YetenekSatiri): string {
  const d = satirGorunenDurum(s);
  if (d === 'desteklenmiyor' && s.dogrudanUretimYok) return 'Doğrudan üretim yok';
  return DURUM_ETIKETLERI[d];
}

export const DURUM_RENKLERI: Readonly<Record<YetenekDurumu, string>> = {
  hazir: 'yesil', baglanti_gerekli: 'sari', bilinmiyor: 'gri', kapali: 'kirmizi', desteklenmiyor: 'kirmizi',
};

/** Görev başlatma kapısı: sunucu izin verse bile kanıtsız "hazır" başlatılmaz (savunma katmanı). */
export function gorevBaslatilabilirMi(s: YetenekSatiri): boolean {
  return s.gorevBaslatilabilir && satirKanitliHazirMi(s);
}

/** Pasif satırın tek cümlelik gerekçesi (kanıtsız hazır için sabit cümle). */
export function pasifGerekce(s: YetenekSatiri): string {
  if (s.gorevBaslatilabilir && !satirKanitliHazirMi(s)) return 'Yoklama kaydı yok; kanıtlanana kadar hazır sayılmaz.';
  return s.gerekce;
}

export function satirSuz(
  satirlar: readonly YetenekSatiri[], saglayici: YetenekSaglayici | '', durum: YetenekDurumu | '',
): YetenekSatiri[] {
  return satirlar.filter((s) => {
    if (saglayici !== '' && !s.hucreler.some((h) => h.saglayici === saglayici)) return false;
    return durum === '' || satirGorunenDurum(s) === durum;
  });
}

/** Elle yoklama sonrası gösterilecek notlar: süre aşımı ve sağlayıcı hataları. */
export function yoklamaNotlari(s: YetenekYoklaSonucu): string[] {
  const notlar = s.zamanAsimi === true ? ['Yoklama süre sınırını aştı; kalan adımlar "Test edilmedi" yazıldı.'] : [];
  for (const h of s.hatalar ?? []) notlar.push(`${SAGLAYICI_ETIKETLERI[h.saglayici]}: ${h.mesaj}`);
  return [...new Set(notlar)];
}
