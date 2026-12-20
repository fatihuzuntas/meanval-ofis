// Önizleme satırları insan dilinde: alan etiketi, okunur değer ve kaynak (ham anahtar, enum ya da JSON yok).
import { INTAKE_ALAN_ADLARI, intakeSatiri, type IntakeAlanAdi, type IntakeTaslagi } from '@ofis/contracts';
import { tutarYaz } from './dogrulama.js';
import { gecerliTarih, gunAdi } from './tarih.js';

type Deger<K extends IntakeAlanAdi> = NonNullable<IntakeTaslagi[K]['deger']>;

const HIZMET_ADLARI = { domain: 'alan adı', hosting: 'barındırma', bakim: 'bakım', diger: 'diğer' } as const;

function tarih(t: string | null): string {
  if (t === null) return 'tarih yok';
  return gecerliTarih(t) ? `${t}, ${gunAdi(t)}` : t;
}

const evetHayir = (b: boolean) => (b ? 'Evet' : 'Hayır');
const liste = (l: readonly string[]) => (l.length === 0 ? 'yok' : l.join(', '));
const parcalar = (...p: (string | null | undefined | false)[]) => p.filter((x): x is string => typeof x === 'string' && x !== '').join(', ');

const BICIMLER: { [K in IntakeAlanAdi]: (d: Deger<K>) => string } = {
  customerId: (d) => d, musteriAd: (d) => d, firma: (d) => d, mevcutMusteri: evetHayir,
  kurum: (d) => (d.secim === 'meanval' ? 'Meanval' : parcalar('Diğer kurum', d.kurumId)),
  iletisimKisi: (d) => d, email: (d) => d, telefon: (d) => d, iletisimTercihi: (d) => d,
  baslik: (d) => d, aciklama: (d) => d, sayfalar: liste, ornekler: liste, kapsamDisi: liste,
  fiyat: (d) => parcalar(tutarYaz(d.tutarKurus, d.paraBirimi), d.aciklama),
  odemePlani: (d) => (d.length === 0 ? 'yok' : `${d.length} taksit: ${d.map((o) =>
    `${tutarYaz(o.tutarKurus, o.paraBirimi)} (${o.vade === null ? 'vade yok' : tarih(o.vade)})`).join('; ')}`),
  hizmetFiyataDahil: evetHayir,
  baslangic: tarih, bitis: tarih,
  yenilenenHizmetler: (d) => (d.length === 0 ? 'yok' : d.map((h) => `${h.label} (${HIZMET_ADLARI[h.type]}${
    h.periodEnd === null ? '' : `, bitiş ${tarih(h.periodEnd)}`})`).join('; ')),
  domain: (d) => parcalar(d.alanAdi, d.registrar && `kayıt firması ${d.registrar}`, d.bitis && `bitiş ${tarih(d.bitis)}`),
  coolifyHedefi: (d) => parcalar(d.panelId && `panel ${d.panelId}`, d.applicationUuid && `uygulama ${d.applicationUuid}`, d.hedefNotu)
    || 'belirtilmedi',
  gecerlilik: (d) => parcalar(d.gun !== null && `${d.gun} gün`, d.tarih && `${tarih(d.tarih)} tarihine kadar`) || 'belirtilmedi',
  proje: (d) => parcalar(d.projeAdi, d.durum === 'aktif' ? 'aktif' : 'geçici', d.yerelKlasor && `klasör ${d.yerelKlasor}`,
    d.repo && `depo ${d.repo}`),
  musteridenBeklenenler: (d) => (d.length === 0 ? 'yok' : d.map((b) => b.soru).join('; ')),
};

function degerMetni<K extends IntakeAlanAdi>(ad: K, deger: Deger<K>): string {
  return BICIMLER[ad](deger);
}

export function satirlariUret(taslak: IntakeTaslagi): string[] {
  return INTAKE_ALAN_ADLARI.map((ad) => {
    const a = taslak[ad];
    return intakeSatiri(ad, a, a.deger === null ? '' : degerMetni(ad, a.deger as Deger<typeof ad>));
  });
}
