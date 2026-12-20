// 12 aylık bakım görünümü için saf yerleşim: ay sütunları ve dört satır (dönem, alacak, bitiş, ödeme).
import type { BakimSeritSonucu } from '@ofis/contracts';
import { paraMetni } from '../../ortak/bicim.js';
import type { Ton } from '../../tasarim/ton.js';

export interface SeritOgesi {
  readonly metin: string;
  readonly ton: Ton;
}
export interface SeritSatiri {
  readonly anahtar: 'donem' | 'alacak' | 'bitis' | 'odeme';
  readonly baslik: string;
  /** Ay sırasına göre 12 hücre. */
  readonly hucreler: readonly (readonly SeritOgesi[])[];
}
export interface SeritYerlesimi {
  readonly aylar: readonly { ay: string; etiket: string }[];
  readonly satirlar: readonly SeritSatiri[];
}

const ayBicimi = new Intl.DateTimeFormat('tr-TR', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function ayEtiketi(ay: string): string {
  const t = new Date(`${ay}-15T12:00:00Z`);
  return Number.isNaN(t.getTime()) ? ay : ayBicimi.format(t);
}

/** `YYYY-MM` başlangıcından itibaren n ay. */
export function ayListesi(baslangicAy: string, adet = 12): string[] {
  const [y, m] = baslangicAy.split('-').map(Number);
  if (y === undefined || m === undefined || Number.isNaN(y) || Number.isNaN(m)) return [];
  return Array.from({ length: adet }, (_, i) => {
    const toplam = y * 12 + (m - 1) + i;
    return `${Math.floor(toplam / 12)}-${String((toplam % 12) + 1).padStart(2, '0')}`;
  });
}

const DONEM_DURUMU: Readonly<Record<string, { metin: string; ton: Ton }>> = {
  dahil: { metin: 'bakıma dahil', ton: 'durgun' },
  gelecek: { metin: 'gelecek', ton: 'durgun' },
  alacak_yok: { metin: 'alacak yok', ton: 'hata' },
  acik: { metin: 'açık alacak', ton: 'uyari' },
  odendi: { metin: 'ödendi', ton: 'iyi' },
  kismi: { metin: 'kısmi ödeme', ton: 'uyari' },
};
const ALACAK_DURUMU = { bekliyor: 'bekliyor', odendi: 'ödendi', gecikti: 'gecikti' } as const;
const ALACAK_TONU: Readonly<Record<'bekliyor' | 'odendi' | 'gecikti', Ton>> = { bekliyor: 'uyari', odendi: 'iyi', gecikti: 'hata' };

export function seritYerlesimi(s: BakimSeritSonucu): SeritYerlesimi {
  const aylar = s.baslangicAy === null ? [] : ayListesi(s.baslangicAy, s.aylar);
  const yerlestir = (ekle: (ay: string, kovalar: Map<string, SeritOgesi[]>) => void): SeritOgesi[][] => {
    const kovalar = new Map<string, SeritOgesi[]>(aylar.map((a) => [a, []]));
    ekle('', kovalar);
    return aylar.map((a) => kovalar.get(a) ?? []);
  };
  const koy = (kovalar: Map<string, SeritOgesi[]>, gun: string, oge: SeritOgesi): void => {
    kovalar.get(gun.slice(0, 7))?.push(oge);
  };
  const donem = yerlestir((_, k) => {
    for (const d of s.bakim?.donemler ?? []) {
      const durum = DONEM_DURUMU[d.durum] ?? { metin: d.durum, ton: 'bilinmiyor' as Ton };
      koy(k, d.baslangic, { metin: `${d.k}. dönem başlar`, ton: 'durgun' });
      koy(k, d.bitis, { metin: `${d.k}. dönem biter · ${durum.metin}`, ton: durum.ton });
    }
  });
  const alacak = yerlestir((_, k) => {
    for (const a of s.alacaklar) {
      const bol = a.bolunenId === null ? '' : ' · bölünmüş';
      koy(k, a.vade, { metin: `${paraMetni(a.tutarKurus, a.paraBirimi)} · ${ALACAK_DURUMU[a.durum]}${bol}`, ton: ALACAK_TONU[a.durum] });
    }
  });
  const bitis = yerlestir((_, k) => { for (const b of s.bitisler) koy(k, b.bitis, { metin: `Sicil bitişi ${b.bitis}`, ton: 'surec' }); });
  const odeme = yerlestir((_, k) => {
    for (const o of s.odemeler) koy(k, o.tarih, { metin: `${paraMetni(o.tutarKurus, o.paraBirimi)} · ${o.tarih}`, ton: 'iyi' });
  });
  return {
    aylar: aylar.map((ay) => ({ ay, etiket: ayEtiketi(ay) })),
    satirlar: [
      { anahtar: 'donem', baslik: 'Bakım dönemi', hucreler: donem },
      { anahtar: 'alacak', baslik: 'Alacaklar', hucreler: alacak },
      { anahtar: 'bitis', baslik: 'Sicil bitişleri', hucreler: bitis },
      { anahtar: 'odeme', baslik: 'Ödemeler', hucreler: odeme },
    ],
  };
}
