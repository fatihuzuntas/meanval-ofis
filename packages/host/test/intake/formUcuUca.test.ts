// Modelsiz uçtan uca: Claude çalışanı yokken (çıkarım her zaman form) yalnız form yanıtlarıyla sıfırdan
// önizlemeye ve kayda kadar gidilir. Değerler renderer form çözücüsünün ürettiği biçimdedir.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntakeAlanAdi } from '@ofis/contracts';
import { govdeAl, makbuzUret, makbuzYanit, onay, secim, testKur } from './m1aYardimci.js';

let kok = '';
const temizlik: (() => void)[] = [];
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'intake-form-')); });
afterEach(() => {
  for (const fn of temizlik.splice(0).reverse()) fn();
  rmSync(kok, { recursive: true, force: true });
});

/** Her soru için formun gönderdiği değer (FormAlanlari + formCoz çıktısı). */
const FORM: Partial<Record<IntakeAlanAdi, unknown>> = {
  musteriAd: 'Sentetik Müşteri', firma: 'Sentetik Ltd', mevcutMusteri: false,
  email: 'iletisim@sentetik.example', telefon: '0555 123 45 67', iletisimKisi: 'Sentetik Kişi',
  baslik: 'Kurumsal site', aciklama: 'Beş sayfalık kurumsal site', sayfalar: ['Ana sayfa', 'İletişim'],
  fiyat: { tutarKurus: 2_000_000, paraBirimi: 'TRY' }, hizmetFiyataDahil: false,
  odemePlani: [
    { key: 'taksit-1', tutarKurus: 1_000_000, paraBirimi: 'TRY', vade: '2026-11-30', aciklama: 'Peşinat' },
    { key: 'taksit-2', tutarKurus: 1_000_000, paraBirimi: 'TRY', vade: '2026-12-30', aciklama: null },
  ],
  baslangic: '2026-11-24', bitis: '2026-12-20', gecerlilik: { gun: 30, tarih: null },
  yenilenenHizmetler: [{
    key: 'hizmet-1', type: 'domain', label: 'Alan adı', provider: null, periodStart: null, periodEnd: '2027-11-24',
    tutarKurus: 50_000, paraBirimi: 'TRY',
  }],
  domain: { alanAdi: 'sentetik2go.com', registrar: null, sahibi: null, bitis: '2027-11-24' },
  coolifyHedefi: { panelId: null, applicationUuid: null, hedefNotu: 'Meanval ana panel' },
  proje: { projeAdi: 'Sentetik site', yerelKlasor: null, repo: null, durum: 'gecici' },
  musteridenBeklenenler: [{ soru: 'Logo dosyası', yanit: null, tarih: null, sorumlu: null }],
  kapsamDisi: ['Mobil uygulama'], iletisimTercihi: 'E-posta', ornekler: ['https://ornek.example'],
};

describe('modelsiz form yolu uçtan uca', () => {
  it('her soru formdan yanıtlanır; önizleme tam, onay kartı ve kayıt çalışır', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
    const f = testKur(kok, fetchFn);
    const { db, kayit } = f.ac();
    temizlik.push(() => db.kapat());

    const d = await kayit.oturumlar.baslat();
    let sorular = d.sorular;
    const sorulan: string[] = [];
    for (let tur = 0; sorular.length > 0; tur += 1) {
      expect(tur).toBeLessThan(20);
      const alanlar: Record<string, unknown> = {};
      for (const s of sorular) {
        expect(FORM, `formda karşılığı olmayan soru: ${s.alan}`).toHaveProperty(s.alan);
        alanlar[s.alan] = FORM[s.alan as IntakeAlanAdi];
        sorulan.push(s.alan);
      }
      const y = await kayit.oturumlar.yanitla({ oturumId: d.oturumId, alanlar });
      expect(y.reddedilenler).toEqual([]);
      sorular = y.sorular;
    }
    for (const ad of ['yenilenenHizmetler', 'domain', 'coolifyHedefi', 'proje', 'musteridenBeklenenler']) expect(sorulan).toContain(ad);

    const o = kayit.oturumlar.onizle(d.oturumId);
    expect(o.eksikler).toEqual([]);
    expect(o.kabulTamam).toBe(true);
    expect(o.sorunlar.filter((s) => s.siddet !== 'uyari')).toEqual([]);
    expect(o.satirlar.find((s) => s.startsWith('Alan adı:'))).toContain('sentetik2go.com');

    const kart = await kayit.onayHazirla(secim(d.oturumId));
    expect(kart.kart).toBeDefined();
    const k = await kayit.kaydet(onay(kart));
    expect(k.asama).toBe('kaydedildi');
    const govde = govdeAl(fetchFn.mock.calls[0]?.[1]);
    expect(govde.services.map((h) => h.key)).toEqual(['hizmet-1']);
    expect(govde.payments).toHaveLength(2);
  });
});
