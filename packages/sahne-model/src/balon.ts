// Faaliyet balonları (plan §12.5, §12.7). Kayıt modunda dosya, komut, sunucu ve görev adı gösterilmez.
import type { GorselDurum } from './gorsel.js';

export type AracTuru = 'command' | 'file_change' | 'read' | 'search' | 'mcp' | 'web_search' | 'subagent';

const EN_FAZLA = 40;

function kisalt(metin: string): string {
  const tek = metin.replace(/\s+/g, ' ').trim();
  return tek.length > EN_FAZLA ? `${tek.slice(0, EN_FAZLA - 1)}…` : tek;
}

function dosyaAdi(yol: string): string {
  const parca = yol.trim().split(/[\\/]/).filter((p) => p.length > 0);
  return parca.at(-1) ?? yol.trim();
}

function sunucuAdi(ad: string, ozet: string): string {
  // `mcp__sunucu__arac` biçimi; değilse özet.
  const m = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec(ad);
  return m?.[1] ?? (ozet.trim() || ad);
}

export interface AracBalonu {
  readonly durum: GorselDurum;
  readonly balon: string;
}

export function aracBalonu(tur: AracTuru, ad: string, ozet: string, kayitModu: boolean): AracBalonu {
  switch (tur) {
    case 'read': {
      const dosya = dosyaAdi(ozet || ad);
      if (dosya === 'CLAUDE.md') return { durum: 'okuyor', balon: 'CLAUDE.md okuyor' };
      return { durum: 'okuyor', balon: kayitModu || dosya === '' ? 'dosya okuyor' : `${kisalt(dosya)} okuyor` };
    }
    case 'search':
      return { durum: 'okuyor', balon: 'kodda arıyor' };
    case 'web_search':
      return { durum: 'ariyor', balon: 'internette arıyor' };
    case 'file_change':
      return { durum: 'yaziyor', balon: 'dosya yazıyor' };
    case 'command': {
      const komut = ozet.trim() || ad;
      return { durum: 'komut', balon: kayitModu || komut === '' ? 'komut çalıştırıyor' : `${kisalt(komut)} çalıştırıyor` };
    }
    case 'mcp':
      return { durum: 'ariyor', balon: kayitModu ? 'araç kullanıyor' : `${kisalt(sunucuAdi(ad, ozet))} kullanıyor` };
    case 'subagent':
      return { durum: 'dusunuyor', balon: 'yardımcı çağırıyor' };
  }
}

const DIS_EYLEM_ETIKETI: Readonly<Record<string, string>> = {
  'git.push': 'git push', deploy: 'deploy', yayin: 'yayın', mesaj: 'mesaj', odeme: 'ödeme',
  'db.canli': 'canlı veritabanı', 'silme.kalici': 'kalıcı silme', 'uzak.kabuk': 'uzak kabuk', 'mcp.dis': 'dış MCP', tarayici: 'tarayıcı eylemi',
};

export function onayBalonu(tur: string): string {
  return `Onay bekliyor: ${DIS_EYLEM_ETIKETI[tur] ?? 'dış eylem'}`;
}

export function limitBalonu(resetsAt: number | undefined, saatDilimi: string): string {
  if (resetsAt === undefined) return 'Limit doldu';
  const saat = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: saatDilimi }).format(new Date(resetsAt));
  return `Limit doldu · ${saat}`;
}

export function gorevBalonu(ozet: unknown, kayitModu: boolean): string {
  if (kayitModu || typeof ozet !== 'string' || ozet.trim() === '') return 'Yeni görev';
  return kisalt(ozet);
}

export const IPUCU_METNI: Readonly<Record<string, string>> = {
  salona: 'Uzun süredir iş yok — salona geçeyim mi?',
  arsive: 'Uzun süredir etkinlik yok — arşive kalkayım mı?',
  cagir: 'Yeni commit var — ana ofise döneyim mi?',
  // Hedefler kanıta göre daralır (arşiv kapalı olabilir); metin seçenek saymaz.
  gecici_bitti: 'Geçici süre doldu — iş bitti mi?',
};

export const SABIT_BALON = {
  dagitim: 'Yeni iş geldi!',
  devir: 'Benim kısmım bitti, sıra sende',
  bitti: 'Rapor hazır',
  hata: 'Hata',
  kesildi: 'Yarım kaldı',
  dusunuyor: 'düşünüyor',
  calisiyor: 'çalışıyor',
  salona: 'Salona geçiyorum',
  anaOfise: 'Ana ofise dönüyorum!',
  geciciye: 'Geçici ofise geçiyorum',
  arsiveGiris: 'Arşive kaldırıldı',
  arsivdenCikis: 'Geri döndüm',
  dosyaTeslim: 'Proje dosyası getiriyorum',
  dosyaGeldi: 'Yeni proje dosyası',
  resimHazir: 'Resim çıktısı hazır',
} as const;

/** GM dağıtım balonu: kayıt modunda gerçek ad geçmez (canlı tur bulgu 6). */
export function dagitimBalonu(kayitModu: boolean): string {
  return kayitModu ? 'Yeni iş!' : SABIT_BALON.dagitim;
}
