// Eksikler kartının onay diyaloğu metinleri: changeset alanları Türkçe etiket ve değerle (ham `amount_minor=…` yok).

type Alanlar = Readonly<Record<string, unknown>>;

const ETIKETLER: Readonly<Record<string, string>> = {
  identifier: 'Tanımlayıcı', provider: 'Sağlayıcı', amount_minor: 'Tutar', currency: 'Para birimi',
  period_start: 'Dönem başlangıcı', period_end: 'Dönem bitişi', account_owner: 'Hesap sahibi', payer: 'Ödeyen',
  charge_mode: 'Yansıtma', is_active: 'Durum',
};
const SAHIP: Readonly<Record<string, string>> = { biz: 'Biz', musteri: 'Müşteri', bilinmiyor: 'Bilinmiyor' };
const YANSITMA: Readonly<Record<string, string>> = {
  ayri: 'Ayrı', bakima_dahil: 'Bakıma dahil', yok: 'Yok', dogrulanacak: 'Doğrulanacak',
};

const paraBicimleri = new Map<string, Intl.NumberFormat>();

/** Kuruş → tr-TR para metni (masaüstü `paraMetni` ile aynı biçim). */
export function tutarMetni(kurus: number, paraBirimi: string): string {
  let bicim = paraBicimleri.get(paraBirimi);
  if (bicim === undefined) {
    bicim = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: paraBirimi });
    paraBicimleri.set(paraBirimi, bicim);
  }
  return bicim.format(kurus / 100);
}

function degerMetni(alan: string, d: unknown, paraBirimi: string): string {
  if (d === null || d === undefined) return '—';
  if (alan === 'amount_minor' && typeof d === 'number') return tutarMetni(d, paraBirimi);
  if (alan === 'is_active') return d === true ? 'Etkin' : 'Pasif';
  if (alan === 'account_owner' || alan === 'payer') return SAHIP[String(d)] ?? String(d);
  if (alan === 'charge_mode') return YANSITMA[String(d)] ?? String(d);
  return String(d);
}

/** "Etiket: değer · …"; tutar verilen para biriminde biçimlenir. */
export function alanMetni(o: Alanlar, paraBirimi: string): string {
  return Object.entries(o).map(([k, d]) => `${ETIKETLER[k] ?? k}: ${degerMetni(k, d, paraBirimi)}`).join(' · ');
}
