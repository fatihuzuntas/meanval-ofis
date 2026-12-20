// Önizleme: okunur satırlar (satirlar.ts) ve Showcase kayıt gövdesi. Saf; dosya yazmaz.
import { INTAKE_ALAN_ETIKETLERI, IntakeAlanAdiSemasi, type IntakeOnayHazirlaParams, type IntakeTaslagi } from '@ofis/contracts';
import { ShowcaseIntakeSemasi, type ShowcaseIntake } from '../showcase/intakeSemasi.js';
import { dogrula } from './dogrulama.js';
import { gunEkle, istanbulGunu } from './tarih.js';

export { satirlariUret } from './satirlar.js';

const HIZMET_TURU = { domain: 'alan_adi', hosting: 'sunucu', bakim: 'bakim' } as const;

/** Mesaj insan dilinde ve sabit metinden (alan etiketi + neden); kayıt modunda da ad taşımaz. */
export class IntakeOnizlemeHatasi extends Error {
  constructor(readonly kod: string, readonly alanlar: string[], nedenler: Readonly<Record<string, string>> = {}) {
    const parcalar = alanlar.flatMap(alan => {
      const ad = IntakeAlanAdiSemasi.safeParse(alan.replace(/\[\d+\]$/, ''));
      if (!ad.success) return [];
      const neden = nedenler[ad.data];
      return [`${INTAKE_ALAN_ETIKETLERI[ad.data]}${neden === undefined ? '' : ` (${neden})`}`];
    });
    super(parcalar.length > 0 ? `Kayda hazırlamadan önce tamamlayın: ${[...new Set(parcalar)].join(', ')}.`
      : 'Önizleme alanlarını gözden geçirin.');
  }
}

/** Yenilenen hizmet satırının kayda engel ilk nedeni. */
function hizmetEksigi(t: IntakeTaslagi, hizmetler: NonNullable<IntakeTaslagi['yenilenenHizmetler']['deger']>): string | undefined {
  if (hizmetler.some(h => !h.periodEnd)) return 'dönem sonu tarihi yok';
  if (hizmetler.some(h => h.type === 'diger')) return 'hizmet türü seçilmeli';
  if (hizmetler.some(h => h.periodStart !== null && h.periodEnd !== null && h.periodStart > h.periodEnd)) return 'dönem başı sonundan sonra';
  if (hizmetler.some(h => h.tutarKurus !== null && (h.paraBirimi === null || t.hizmetFiyataDahil.deger === null))) {
    return 'para birimi ya da fiyata dahil kararı yok';
  }
  return tekrarliMi(hizmetler) ? 'aynı hizmet iki kez' : undefined;
}

function tutar(kurus: number | null): string | null {
  if (kurus === null) return null;
  const mutlak = Math.abs(kurus);
  return `${kurus < 0 ? '-' : ''}${Math.trunc(mutlak / 100)}.${String(mutlak % 100).padStart(2, '0')}`;
}

function tekrarliMi(kalemler: readonly { key: string }[]): boolean {
  return new Set(kalemler.map((k) => k.key)).size !== kalemler.length;
}

export function kayitOnizle(
  t: IntakeTaslagi,
  secim: IntakeOnayHazirlaParams,
  niyet: ShowcaseIntake['intent'],
  revizyon: number,
  simdi: number,
): ShowcaseIntake {
  const eksik: string[] = [];
  const ilkIs = niyet === 'is_kabul';
  const tahakkuk = niyet !== 'teklif_hazirla';
  const odemeler = tahakkuk ? t.odemePlani.deger ?? [] : [];
  const hizmetler = ilkIs ? t.yenilenenHizmetler.deger ?? [] : [];
  if (ilkIs) {
    if (t.proje.deger === null) eksik.push('proje');
    for (const a of ['baslangic', 'bitis'] as const) {
      if (t[a].durum === 'bilinmiyor') eksik.push(a);
    }
  }
  if (tahakkuk && ((t.fiyat.deger !== null && t.odemePlani.durum === 'bilinmiyor') ||
      odemeler.some(o => !o.vade) || tekrarliMi(odemeler))) eksik.push('odemePlani');
  const hizmetNedeni = hizmetEksigi(t, hizmetler);
  if (hizmetNedeni !== undefined) eksik.push('yenilenenHizmetler');

  if (t.baslik.deger === null) eksik.push('baslik');
  if (secim.musteri.tur === 'yeni') {
    if (t.mevcutMusteri.deger === true || t.customerId.deger !== null) eksik.push('customerId');
    if (t.musteriAd.deger === null && t.firma.deger === null) eksik.push('musteriAd');
  }
  const sorunlar = dogrula(t, simdi).filter(s => {
    if (s.alan.startsWith('odemePlani')) return tahakkuk && s.kod !== 'vade_gecmis';
    if (['bitis', 'domain', 'hizmetFiyataDahil'].includes(s.alan) || s.alan.startsWith('yenilenenHizmetler')) return ilkIs;
    return s.siddet !== 'uyari';
  });
  eksik.push(...sorunlar.map(s => s.alan));
  if (eksik.length > 0) {
    throw new IntakeOnizlemeHatasi('onizleme_eksik', [...new Set(eksik)],
      hizmetNedeni === undefined ? {} : { yenilenenHizmetler: hizmetNedeni });
  }

  const f = t.fiyat.deger;
  const teknik = t.domain.deger || t.coolifyHedefi.deger
    ? JSON.stringify({ domain: t.domain.deger, coolify: t.coolifyHedefi.deger }) : null;
  const g = t.gecerlilik.deger;
  const ham = {
    mutation_key: `${secim.oturumId}:${revizyon}`, revision: revizyon, intent: niyet,
    customer: secim.musteri.tur === 'mevcut' ? { mode: 'existing', id: secim.musteri.id.toLowerCase() } : {
      mode: 'new', slug: secim.musteri.slug, name: t.musteriAd.deger ?? t.firma.deger,
      company: t.firma.deger, email: t.email.deger, phone: t.telefon.deger,
      description: t.iletisimKisi.deger || t.iletisimTercihi.deger
        ? [t.iletisimKisi.deger, t.iletisimTercihi.deger].filter(Boolean).join(' — ') : null,
    },
    proposal: {
      title: t.baslik.deger, description: t.aciklama.deger, publish: secim.yayin,
      total_price: tutar(f?.tutarKurus ?? null), currency: f?.paraBirimi ?? 'TRY',
      valid_until: g?.tarih ?? gunEkle(istanbulGunu(simdi), g?.gun ?? 30),
      sections: (t.sayfalar.deger ?? []).map(title => ({ title })),
      examples: (t.ornekler.deger ?? []).map(url => ({ title: url.slice(0, 300), url })),
    },
    project: ilkIs ? { start_date: t.baslangic.deger, end_date: t.bitis.deger, technical_notes: teknik } : null,
    payments: odemeler.map(o => ({
      key: o.key, amount: tutar(o.tutarKurus), currency: o.paraBirimi, due_date: o.vade, description: o.aciklama,
    })),
    services: hizmetler.map(h => ({
      key: h.key, type: h.type === 'diger' ? undefined : HIZMET_TURU[h.type], label: h.label, provider: h.provider,
      period_start: h.periodStart, period_end: h.periodEnd,
      amount: tutar(t.hizmetFiyataDahil.deger ? null : h.tutarKurus), currency: h.paraBirimi ?? f?.paraBirimi ?? 'TRY',
    })),
  };
  const dogru = ShowcaseIntakeSemasi.safeParse(ham);
  if (!dogru.success) {
    const alanlar = [...new Set(dogru.error.issues.map(s => String(s.path[0] ?? 'teklif')))];
    throw new IntakeOnizlemeHatasi('gecersiz_onizleme', alanlar);
  }
  return dogru.data;
}
