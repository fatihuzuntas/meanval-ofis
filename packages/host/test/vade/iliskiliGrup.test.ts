// İlişkili vade grubu: önerilen ve onaylı bağ ayrımı; toplam, bildirim ve kayıt modu değişmez (v4 §27.2 kabul 2).
import { describe, expect, it, vi } from 'vitest';
import { VadeListeSonucuSemasi, type ShowcaseFinansOzeti } from '@ofis/contracts';
import { finansGorunumuHesapla } from '../../src/finans/hesap.js';
import { finansMetotlariKaydet } from '../../src/finans/kayit.js';
import { FinansServisi } from '../../src/finans/zamanlayici.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { birlestir, type FaturaBagi, type KasaFaturaKaydi } from '../../src/vade/birlestir.js';
import { uretici } from '../../src/vade/uretici.js';

const simdiMs = Date.parse('2026-06-01T09:00:00.000Z');

const ozet: ShowcaseFinansOzeti = {
  as_of: '2026-06-01T09:00:00.000Z',
  payments: [],
  services: [
    { id: 'srv-dom', customer_id: 'c1', customer_name: 'Kanarya Müşteri', type: 'alan_adi', label: 'kanarya.com',
      domain: 'kanarya.com', period_end: '2026-06-20', is_active: true, amount: 25, currency: 'USD' },
    { id: 'srv-vps', customer_id: 'c2', customer_name: 'Kanarya İkinci', type: 'sunucu', label: 'VPS',
      period_end: '2026-06-15', is_active: true, amount: 300, currency: 'EUR' },
  ],
};

function finans() {
  return finansGorunumuHesapla({
    ozet, simdiMs, sonBasariliYenilemeMs: simdiMs, durum: 'guncel', elleYenileGerekli: false, hatalar: [],
  });
}

const faturalar: KasaFaturaKaydi[] = [
  // Aynı FQDN: sağlayıcıya ödeme 3 Haziran, müşteri yenilemesi 20 Haziran.
  { id: 'bill-dom', orgId: 'meanval', kind: 'domain', cycle: 'yillik', nextDue: '2026-06-03', autoPay: false,
    active: true, etiket: 'Kanarya kayıt firması', tutarKurus: 1200, paraBirimi: 'USD', fqdn: 'kanarya.com' },
  // FQDN yok: yalnız bill_link bağı grup kurar.
  { id: 'bill-vps', orgId: 'meanval', kind: 'sunucu', cycle: 'aylik', nextDue: '2026-06-10', autoPay: true,
    active: true, etiket: 'Kanarya bulut', tutarKurus: 9000, paraBirimi: 'TRY' },
];

function kalem(sonuc: ReturnType<typeof birlestir>, kaynakId: string) {
  return sonuc.kalemler.find((k) => k.kaynakId === kaynakId);
}

describe('ilişkili vade grubu bağ durumu', () => {
  it('aynı FQDN önerilen, onaylı iliskili bağ onaylı; toplamlar ve bildirim adayları değişmez', () => {
    const bagsiz = birlestir({ finans: finans(), faturalar, simdiMs });
    expect(kalem(bagsiz, 'bill-dom')).toMatchObject({ bagDurumu: 'oneri', yon: 'ode', vade: '2026-06-03' });
    expect(kalem(bagsiz, 'srv-dom')).toMatchObject({ bagDurumu: 'oneri', yon: 'yenile', vade: '2026-06-20' });
    expect(kalem(bagsiz, 'bill-dom')?.grup).toBe(kalem(bagsiz, 'srv-dom')?.grup);
    expect(kalem(bagsiz, 'bill-vps')).not.toHaveProperty('grup');
    expect(kalem(bagsiz, 'bill-vps')).not.toHaveProperty('bagDurumu');

    const baglar: FaturaBagi[] = [
      { billId: 'bill-dom', kaynak: 'customer_service', kaynakId: 'srv-dom', iliski: 'iliskili', onay: 'onayli' },
      { billId: 'bill-vps', kaynak: 'customer_service', kaynakId: 'srv-vps', iliski: 'iliskili', onay: 'oneri' },
    ];
    const bagli = birlestir({ finans: finans(), faturalar, baglar, simdiMs });
    expect(kalem(bagli, 'bill-dom')?.bagDurumu).toBe('onayli');
    expect(kalem(bagli, 'srv-dom')?.bagDurumu).toBe('onayli');
    expect(kalem(bagli, 'bill-vps')?.bagDurumu).toBe('oneri');
    expect(kalem(bagli, 'srv-vps')?.bagDurumu).toBe('oneri');
    expect(kalem(bagli, 'bill-vps')?.grup).toBe(kalem(bagli, 'srv-vps')?.grup);
    // Grup kimliği bağ durumundan bağımsızdır: bildirim teslim grubu aynı kalır.
    expect(kalem(bagli, 'bill-dom')?.grup).toBe(kalem(bagsiz, 'bill-dom')?.grup);
    // Para birimleri ayrı kalır, kur çevrimi yok.
    expect(bagli.toplamlar).toEqual(bagsiz.toplamlar);
    expect(bagli.toplamlar.ode.USD.toplamKurus).toBe(1200);
    expect(bagli.toplamlar.ode.TRY.toplamKurus).toBe(9000);
    expect(bagli.toplamlar.yenile.EUR.toplamKurus).toBe(30000);

    // Bildirim adayları bağ durumuyla değişmez: aynı anahtarlar, aynı grup üyeliği.
    const adaylar = (s: ReturnType<typeof birlestir>) => uretici({ ...s, simdiMs, saatKontrolu: false }).adaylar
      .map((a) => `${a.dedupeKey}|${a.grup === undefined ? '-' : 'g'}`).sort();
    expect(adaylar(bagsiz).length).toBeGreaterThan(0);
    expect(adaylar(bagsiz).filter((a) => a.includes('srv-vps') || a.includes('bill-vps')).every((a) => a.endsWith('-')))
      .toBe(true);
    expect(adaylar(bagli).map((a) => a.split('|')[0])).toEqual(adaylar(bagsiz).map((a) => a.split('|')[0]));
  });

  it('karma grupta öneri bağı olan kalem önerilen, reddedilen bağ grup kurmaz', () => {
    const ikinci: KasaFaturaKaydi = { ...faturalar[0]!, id: 'bill-dom-2', etiket: 'Kanarya DNS', nextDue: '2026-06-05' };
    const baglar: FaturaBagi[] = [
      { billId: 'bill-dom', kaynak: 'customer_service', kaynakId: 'srv-dom', iliski: 'iliskili', onay: 'onayli' },
      { billId: 'bill-vps', kaynak: 'customer_service', kaynakId: 'srv-vps', iliski: 'iliskili', onay: 'ret' },
    ];
    const s = birlestir({ finans: finans(), faturalar: [...faturalar, ikinci], baglar, simdiMs });
    expect(kalem(s, 'bill-dom')?.bagDurumu).toBe('onayli');
    expect(kalem(s, 'bill-dom-2')?.bagDurumu).toBe('oneri');
    expect(kalem(s, 'srv-dom')?.bagDurumu).toBe('oneri');
    expect(new Set([kalem(s, 'bill-dom')?.grup, kalem(s, 'bill-dom-2')?.grup, kalem(s, 'srv-dom')?.grup]).size).toBe(1);
    expect(kalem(s, 'bill-vps')).not.toHaveProperty('grup');
  });

  it('vade.liste kayıt modunda grubu opak kimlik ve bağ durumuyla korur, ad sızdırmaz', async () => {
    const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmayan.sock', token: 'cd'.repeat(32), hostVersion: 'test' });
    const kaydet = vi.spyOn(sunucu, 'metotKaydet');
    const finansServisi = new FinansServisi();
    vi.spyOn(finansServisi, 'gorunumAl').mockReturnValue(finans());
    const baglar: FaturaBagi[] = [
      { billId: 'bill-vps', kaynak: 'customer_service', kaynakId: 'srv-vps', iliski: 'iliskili', onay: 'onayli' },
    ];
    finansMetotlariKaydet(sunucu, { finansServisi, saat: () => simdiMs,
      kasaKaynak: { faturalar: () => faturalar, baglar: () => baglar } });
    const vade = kaydet.mock.calls.find(([ad]) => ad === 'vade.liste')?.[1];
    if (!vade) throw new Error('Vade RPC yok');
    const cagri = {
      baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
      kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
    };
    const acik = VadeListeSonucuSemasi.parse(await vade({}, cagri));
    sunucu.kayitModu.ayarla(true);
    const kayit = VadeListeSonucuSemasi.parse(await vade({}, cagri));

    expect(kayit.kalemler).toHaveLength(acik.kalemler.length);
    const gruplar = (v: typeof kayit) => v.kalemler.map((k) => [k.yon, k.vade, k.grup !== undefined, k.bagDurumu]);
    expect(gruplar(kayit)).toEqual(gruplar(acik));
    const kayitGrup = new Map<string, number>();
    for (const k of kayit.kalemler) if (k.grup !== undefined) kayitGrup.set(k.grup, (kayitGrup.get(k.grup) ?? 0) + 1);
    expect([...kayitGrup.values()].sort()).toEqual([2, 2]);
    for (const g of kayitGrup.keys()) expect(acik.kalemler.some((k) => k.grup === g)).toBe(false);
    expect(JSON.stringify(kayit)).not.toMatch(/Kanarya|kanarya|srv-|bill-/);
  });
});
