// Dalga 9 (Fable 1, 3, 4): varsayılan red tutar maskesi, finans sorularının sabit metni, maskeli kanıt,
// formdan girilen hizmet tutarının model güncellemesinde korunması.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INTAKE_SORU_METINLERI, OfisDurumuSemasi, OfisYetenekleriSemasi, YanitSemasi } from '@ofis/contracts';
import { TUTAR_GIZLI, tutarMaskele } from '../../src/intake/finans.js';
import { tokenOku } from '../../src/ipc/token.js';
import { hostBaslat } from '../../src/main.js';
import { idIle, Istemci } from '../yardimci/istemci.js';
import { bos, cevap, servis } from './yardimci.js';

let kok = '';
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'intake-d9-')); });
afterEach(() => { rmSync(kok, { recursive: true, force: true }); });

/** fable3.md 1. bulgudaki ifadelerin tamamı. */
const SIZANLAR = [
  "Ahmet'le 45000'e anlaştık",
  '20 bine anlaştık',
  '1500 dolara site',
  '500 liraya bakım',
  '2500 Euroya',
  '15k dedim',
  '15K dedim',
  'aylık 750 bakım ücreti',
  'kırk beş bine',
  '45 BİN TL',
  'İLK TAKSİT 5000',
  'KDV dahil 18 bin 500',
  'toplamda 3 taksit, ilki 15000',
  'bin liraya anlaştık',
  'yüzde kırk peşin',
  '12,5 milyon',
  '3 sayfa',
  'Bölüm 2',
];

describe('Fable 1: varsayılan red maske', () => {
  it.each(SIZANLAR)('"%s" içinde rakam, sayı sözcüğü ya da birim kalmaz', (ifade) => {
    const m = tutarMaskele(ifade);
    expect(m).toContain(TUTAR_GIZLI);
    expect(m).not.toMatch(/\d/);
    expect(m.toLocaleLowerCase('tr')).not.toMatch(/(?<!\p{L})(?:bin|bine|kırk|beş|dolar|lira|euro|tl|k)(?!\p{L})/u);
  });

  it('bitişik tutar parçaları tek işarete iner', () => {
    expect(tutarMaskele('KDV dahil 18 bin 500')).toBe(`KDV dahil ${TUTAR_GIZLI}`);
    expect(tutarMaskele("Ahmet'le 45000'e anlaştık")).toBe(`Ahmet'le ${TUTAR_GIZLI} anlaştık`);
  });

  it('tarih ve telefon biçimleri korunur', () => {
    for (const m of ['2026-12-01', '15.12.2026', '15/12', '15/12/2026', '0555 123 45 67', '+90 555 123 45 67', '(0212) 555 12 34']) {
      expect(tutarMaskele(`başlangıç ${m} olsun`)).toBe(`başlangıç ${m} olsun`);
    }
  });

  it('geçersiz tarih ve telefon biçimi korunmaz', () => {
    for (const m of ['45.13.2026', '32/12', '12345 67 89']) expect(tutarMaskele(m)).not.toMatch(/\d/);
  });
});

describe('Fable 1 ikincil: finans sorusu isteme sabit metinle girer', () => {
  it('çoklu para birimi sorusu sonraki istemde para birimi taşımaz', async () => {
    const { query, oturumlar } = servis(kok, cevap(bos()));
    const { oturumId } = await oturumlar.baslat();
    const d = await oturumlar.yanitla({ oturumId, alanlar: {
      fiyat: { tutarKurus: 1_000_000, paraBirimi: 'TRY' },
      odemePlani: [{ key: 't1', tutarKurus: 500_000, paraBirimi: 'USD', vade: null, aciklama: null }],
    } });
    // Ekrandaki soru ayrıntılı kalır (yerel); isteme giren çalışan mesajı sabit metindir.
    expect(d.sorular.find((s) => s.alan === 'odemePlani')?.soru).toContain('USD');
    await oturumlar.yanitla({ oturumId, mesaj: 'iletişim e-postası sonra gelecek' });
    const istem = String(query.mock.calls[0]?.[0].prompt);
    expect(istem).not.toMatch(/USD|TRY/);
    expect(istem).toContain(INTAKE_SORU_METINLERI.odemePlani);
  });
});

describe('Fable 3: kanıt maskeli metinde de aranır', () => {
  it('model maskeli alıntı verse de finans dışı alanlar taslağa girer', async () => {
    const kanit = `domain yıllık ${TUTAR_GIZLI} ayrıca, hosting dahil`;
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'hizmetFiyataDahil', durum: 'dolu', deger: false, kanit },
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit, deger: [{ key: 'domain', type: 'domain', label: 'Domain',
        provider: null, periodStart: null, periodEnd: null, tutarKurus: null, paraBirimi: null }] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'domain yıllık 500 TL ayrıca, hosting dahil' });
    // Fiyata dahil kararı yalnız yerel formdan (dalga 15): model güncellemesi atılır, form sorusu açılır.
    expect(d.reddedilenler).toEqual([{ alan: 'hizmetFiyataDahil', neden: 'finans_formda' }]);
    expect(d.taslak.hizmetFiyataDahil.durum).toBe('bilinmiyor');
    expect(d.sorular.map((s) => s.alan)).toContain('hizmetFiyataDahil');
    expect(d.taslak.yenilenenHizmetler.deger?.[0]?.key).toBe('domain');
  });
});

const hosting = (key: string, ek: object = {}) => ({
  key, type: 'hosting', label: 'Hosting', provider: null, periodStart: null, periodEnd: null,
  tutarKurus: null, paraBirimi: null, ...ek,
});

describe('Fable 4: formdan girilen hizmet tutarı model güncellemesinde korunur', () => {
  async function formluOturum(...siralar: (readonly unknown[])[]) {
    const s = servis(kok, ...siralar);
    const { oturumId } = await s.oturumlar.baslat();
    await s.oturumlar.yanitla({ oturumId, alanlar: {
      yenilenenHizmetler: [hosting('hosting', { tutarKurus: 120_000, paraBirimi: 'TRY' })],
    } });
    return { ...s, oturumId };
  }

  it('anahtar değişse de tür + etiket eşleşen kaleme tutar geri konur', async () => {
    const { oturumlar, oturumId } = await formluOturum(cevap(bos({ guncellemeler: [
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: 'hosting yıllık', deger: [hosting('hosting-yillik', { provider: 'Sağlayıcı' })] },
    ] })));
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'hosting yıllık, sağlayıcı Sağlayıcı' });
    expect(d.reddedilenler).toEqual([]);
    expect(d.taslak.yenilenenHizmetler.deger).toEqual([
      hosting('hosting-yillik', { provider: 'Sağlayıcı', tutarKurus: 120_000, paraBirimi: 'TRY' }),
    ]);
  });

  it('tutarlı kalem yeni listede eşleşmezse güncelleme reddedilir, tutar kaybolmaz', async () => {
    const { oturumlar, oturumId } = await formluOturum(cevap(bos({ guncellemeler: [
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: 'bakım da var', deger: [
        { ...hosting('bakim'), type: 'bakim', label: 'Bakım' },
      ] },
    ] })));
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'bakım da var' });
    expect(d.reddedilenler).toContainEqual({ alan: 'yenilenenHizmetler', neden: 'hizmet_tutari_eslesmedi' });
    expect(d.taslak.yenilenenHizmetler.deger).toEqual([hosting('hosting', { tutarKurus: 120_000, paraBirimi: 'TRY' })]);
  });

  it('model gördüğü listeyi (tutarsız) aynen geri yollarsa çelişki reddi üretmez', async () => {
    const { oturumlar, oturumId } = await formluOturum(
      cevap(bos()),
      // Model istemde gördüğü opak kimliği (h1) geri yazar.
      cevap(bos({ guncellemeler: [{ alan: 'yenilenenHizmetler', durum: 'dolu', kanit: 'hosting var', deger: [hosting('h1')] }] })),
    );
    await oturumlar.yanitla({ oturumId, mesaj: 'hosting var' });
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'e-posta sonra' });
    expect(d.reddedilenler).toEqual([]);
    expect(d.taslak.yenilenenHizmetler.deger?.[0]).toMatchObject({ tutarKurus: 120_000, paraBirimi: 'TRY' });
  });
});

describe('Fable 2: host İş Kabul finans yerelliğini ofis.yetenekler ile bildirir', () => {
  it('ofis.yetenekler sonucu intakeFinansYerel: true taşır; ofis.durum bayrak taşımaz (astra 6)', async () => {
    const host = await hostBaslat({ veri: join(kok, 'v'), takmaAdlar: () => ({}) });
    const i = await Istemci.ac(host.yollar.hostSock);
    try {
      i.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'ui' });
      await i.bekle(1);
      i.gonder({ v: 1, id: 'd', method: 'ofis.durum', params: {} });
      i.gonder({ v: 1, id: 'y', method: 'ofis.yetenekler', params: {} });
      const durum = YanitSemasi.parse(await i.bul(idIle('d')));
      const yetenek = YanitSemasi.parse(await i.bul(idIle('y')));
      expect(durum.ok && Object.keys(durum.result as object).sort()).toEqual(['hostVersion', 'kayitModu', 'lastEventId', 'protocolVersion']);
      expect(yetenek.ok && OfisYetenekleriSemasi.parse(yetenek.result)).toEqual({ intakeFinansYerel: true });
    } finally {
      i.soket.destroy();
      await host.kapat();
    }
  });

  it('yetenek şeması yalnız true kabul eder; bilinmeyen yetenek istemciyi kilitlemez (atılır)', () => {
    expect(OfisYetenekleriSemasi.parse({})).toEqual({});
    expect(OfisYetenekleriSemasi.safeParse({ intakeFinansYerel: false }).success).toBe(false);
    expect(OfisYetenekleriSemasi.parse({ intakeFinansYerel: true, gelecek: 1 })).toEqual({ intakeFinansYerel: true });
    // Ara sürüm (26b0b21..e8e98cb) host'unun ofis.durum bayrağı yeni istemciyi de kilitlemez.
    const ara = { hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 0, kayitModu: false, intakeFinansYerel: true };
    expect(OfisDurumuSemasi.safeParse(ara).success).toBe(true);
  });
});
