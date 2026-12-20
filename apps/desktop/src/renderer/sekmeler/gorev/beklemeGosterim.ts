// Bekleyen görev kartının saf metinleri (öneri 6): neden host zamanlayıcısının kararıdır (`gorev.liste` satırının
// `bekleme` alanı); burada kural hesaplanmaz, yalnız metne çevrilir. Kayıt modunda hesap host'tan opak gelir.
import type { BeklemeTuru, GorevBeklemesi, KayitliOlay } from '@ofis/contracts';
import { zamanMetni } from '../../ortak/bicim.js';
import type { GorevKaydi } from './gorevDurumu.js';

const SAGLAYICI_ADLARI: Readonly<Record<string, string>> = { claude: 'Claude', codex: 'Codex', agy: 'agy', demo: 'Demo' };

export const BEKLEME_BASLIKLARI: Readonly<Record<BeklemeTuru, string>> = {
  genelDolu: 'Kapasite dolu',
  saglayiciDolu: 'Sağlayıcı kapasitesi dolu',
  calisanSirasi: 'Çalışanın önceki işi bekleniyor',
  limitli: 'Hesap limitinde',
  depoYaziliyor: 'Aynı depoya başka ajan yazıyor',
  depoEylemde: 'Depo onay bekleyen bir eylemde',
  tarayiciMesgul: 'Bu hesabın tarayıcısı başka işte',
  kaynakKritik: 'Bellek kritik: başlaması bekleniyor',
  ofisDur: 'ofisDur eşiği: otomatik devam durdu',
  gunlukTavan: 'Günlük Claude tavanı: otomatik devam durdu',
};

export interface BeklemeGorunumu {
  baslik: string;
  aciklama: string;
  satirlar: { etiket: string; deger: string }[];
}

function saglayiciAdi(id: string): string {
  return SAGLAYICI_ADLARI[id] ?? id;
}

function aciklama(b: GorevBeklemesi): string {
  switch (b.tur) {
    case 'genelDolu': return `Aynı anda en çok ${b.sinir ?? '?'} koşu çalışır; bir yuva boşalınca başlar.`;
    case 'saglayiciDolu': return `${saglayiciAdi(b.saglayici)} için aynı anda en çok ${b.sinir ?? '?'} koşu; yuva boşalınca başlar.`;
    case 'calisanSirasi': return 'Her çalışan aynı anda tek iş yapar; öndeki iş bitince başlar.';
    case 'limitli': return 'Hesap değiştirilmez; limit bitince aynı hesapla sürer.';
    case 'depoYaziliyor': return 'Bir depoya aynı anda tek ajan yazar; o görev bitince başlar.';
    case 'depoEylemde': return 'Eylem kartı onaylanınca ya da reddedilince başlar.';
    case 'tarayiciMesgul': return 'Bir hesabın Chrome tarayıcısını aynı anda tek iş kullanır; o görev bitince başlar.';
    case 'kaynakKritik': return 'Bellek veya disk baskısı kritik düzeyde; baskı azalınca kendiliğinden başlar.';
    case 'ofisDur':
    case 'gunlukTavan': return 'Tıklamasız devam yok; istersen elle sürdürebilirsin.';
    case null: return 'Zamanlayıcı bu koşu için henüz karar vermedi.';
  }
}

/**
 * Host satırından kart görünümü. `limitGorunuyor`: adım çubuğu sıfırlanmayı zaten gösteriyorsa tekrar yazılmaz.
 * `adimLimitte`: olaydan çıkan son adım limitte; zamanlayıcı henüz karar vermediyse (tur null) bölüm "Kuyrukta"
 * yerine adımla aynı durumu (hesap limiti) söyler (canlı 5 bulgu 6).
 */
export function beklemeGorunumu(b0: GorevBeklemesi, kayitModu: boolean, limitGorunuyor = false, adimLimitte = false): BeklemeGorunumu {
  const b: GorevBeklemesi = b0.tur === null && adimLimitte ? { ...b0, tur: 'limitli' } : b0;
  const satirlar: BeklemeGorunumu['satirlar'] = [];
  if (b.sira !== null) satirlar.push({ etiket: 'Sıra', deger: String(b.sira) });
  // Mod geçişi yarışında açık kimlik gelse de kayıt modunda gösterilmez.
  const hesap = kayitModu && !b.hesapGizli ? 'Kayıt modunda gizli' : b.hesap;
  satirlar.push({ etiket: 'Hesap', deger: `${saglayiciAdi(b.saglayici)} · ${hesap}${b.hesapGizli ? ' (opak)' : ''}` });
  if (b.limitBitis !== null && !limitGorunuyor) satirlar.push({ etiket: 'Limit bitişi', deger: zamanMetni(b.limitBitis) });
  if (b.engelGorevId !== null) satirlar.push({ etiket: 'Beklediği görev', deger: b.engelGorevId.slice(0, 8) });
  return { baslik: b.tur === null ? 'Kuyrukta' : BEKLEME_BASLIKLARI[b.tur], aciklama: aciklama(b), satirlar };
}

/** Kart bekleme bilgisini ister mi: süren görevin son adımı kuyrukta/limitte (adım bilinmiyorsa host'a sorulur). */
export function beklemedeMi(g: GorevKaydi): boolean {
  if (g.durum !== 'suruyor') return false;
  const son = g.adimlar.at(-1);
  return son === undefined || son.durum === 'kuyrukta' || son.durum === 'limit';
}

/** Zamanlayıcı kararını değiştirebilecek son olay (adım/görev/hesap durumu); kart bununla tazelenir. */
export function kuyrukImleci(olaylar: readonly KayitliOlay[]): number {
  for (let i = olaylar.length - 1; i >= 0; i -= 1) {
    const o = olaylar[i];
    if (o !== undefined && (o.type.startsWith('adim.') || o.type.startsWith('gorev.') || o.type === 'hesap.durum')) return o.id;
  }
  return 0;
}
