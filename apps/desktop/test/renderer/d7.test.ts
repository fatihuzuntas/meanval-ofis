// @vitest-environment jsdom
// Dalga 7 renderer bulguları (d6 yüksekleri): uzlaştırma, mod revizyonu kilidi, Mac uyarısı, kota yoklaması,
// ilaç planı formu, politika kartı. Ağ yok; sahte köprü.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { useSahneGirdisi } from '../../src/renderer/durum/sahneGirdisi.js';
import type { Uzlastirma } from '../../src/renderer/durum/uzlastirma.js';
import { KotaCubugu } from '../../src/renderer/ortak/KotaCubugu.js';
import { CanliAkis, bekleyenKartSayisi } from '../../src/renderer/sekmeler/CanliAkis.js';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { Kisisel, izinliEylemler } from '../../src/renderer/sekmeler/Kisisel.js';
import { PolitikaKabulu } from '../../src/renderer/sekmeler/PolitikaKarti.js';
import { acikEylemler, bekleyenOnaylar } from '../../src/renderer/sekmeler/canli/canliDurum.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { ofisIle, olay, SahteHata, sahteKopru, type SahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';

// İlaç askıda (ILAC_ACIK=false); bu dosya ilaç arayüzünü dener.
vi.mock('../../src/renderer/ozellikler.js', async (orijinal) => ({ ...(await orijinal<typeof import('../../src/renderer/ozellikler.js')>()), ilacAcik: () => true }));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const durum = (ek: Record<string, unknown> = {}) => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: false, ...ek });
function uygulamaAc(ek: Record<string, () => unknown> = {}): SahteKopru {
  const kopru = sahteKopru({ 'ofis.durum': () => durum(), 'kurum.eslemeKartlari': () => [], ...ek });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(Uygulama));
  return kopru;
}

describe('host uzlaştırması (açık onay, eylem, görev)', () => {
  const onayOlayi = (onayId: string) => olay('onay.bekliyor', { runId: 'r1', onayId, tur: 'deploy', ozet: `özet ${onayId}` });

  it('görüntüden önceki eski açılış olayı yeniden görünmez; görüntüdeki ve sonradan açılan kart görünür', () => {
    const eski = onayOlayi('eski'); // olaysız süresi dolmuş (host görüntüsünde yok)
    const yeni = onayOlayi('yeni');
    const uz: Uzlastirma = {
      sonOlayId: eski.id,
      onaylar: [{ onayId: 'taşan', runId: 'r0', gorevId: null, tur: 'git.push', ozet: 'tampondan taşmış', ts: 5, olayId: 0 }],
      eylemler: null, gorevler: null,
    };
    expect(bekleyenOnaylar([eski, yeni])).toHaveLength(2); // uzlaştırma yok: eski davranış
    const ids = bekleyenOnaylar([eski, yeni], uz).map((o) => o.onayId).sort();
    expect(ids).toEqual(['taşan', 'yeni']);
    // Görüntüdeki kart sonradan kapanırsa düşer.
    const kapat = olay('onay.cozuldu', { runId: 'r0', onayId: 'taşan', durum: 'izin' });
    expect(bekleyenOnaylar([eski, yeni, kapat], uz).map((o) => o.onayId)).toEqual(['yeni']);
    expect(bekleyenKartSayisi([eski, yeni], uz)).toBe(2);
  });

  it('eylem kartı: host görüntüsü ve null (kaynak yok) davranışı', () => {
    const kart = { oneri: { tur: 'komut', neden: 'derle', komut: 'pnpm build' }, bilesik: false };
    const o = olay('eylem.onerildi', { runId: 'r1', eylemId: 'e1', tur: 'komut', kart });
    expect(acikEylemler([o], { sonOlayId: o.id, onaylar: null, eylemler: [], gorevler: null })).toHaveLength(0);
    expect(acikEylemler([o], { sonOlayId: o.id - 1, onaylar: null, eylemler: [], gorevler: null })).toHaveLength(1);
    expect(acikEylemler([o], { sonOlayId: 999, onaylar: null, eylemler: null, gorevler: null })).toHaveLength(1);
  });

  it('görev tabanı: tampondan düşen görev listede kalır; eski olay host durumunu geri sarmaz', () => {
    const eski = olay('gorev.basladi', { gorevId: 'g1', runId: 'r1', calisanId: 'c', durum: 'suruyor' });
    const uz: Uzlastirma = {
      sonOlayId: eski.id, onaylar: null, eylemler: null,
      gorevler: [
        { gorevId: 'g1', calisanId: 'c', projeId: null, durum: 'hata', neden: 'host_cokus', ts: 1, sonRunId: 'r1' },
        { gorevId: 'g2', calisanId: 'c', projeId: null, durum: 'plan_bekliyor', neden: null, ts: 2, sonRunId: null },
      ],
    };
    const k = gorevKayitlari([eski], uz);
    expect(k.find((x) => x.gorevId === 'g1')?.durum).toBe('hata');
    expect(k.find((x) => x.gorevId === 'g2')?.durum).toBe('plan_bekliyor');
    expect(gorevKayitlari([eski]).find((x) => x.gorevId === 'g1')?.durum).toBe('suruyor');
  });

  it('Uygulama bağlantıda onay.liste ve gorev.liste ile kartları host kaydından yükler', async () => {
    const kopru = uygulamaAc({
      'onay.liste': () => ({ onaylar: [{ onayId: 'o9', runId: 'r9', tur: 'deploy', ozet: 'coolify restart', ts: 1 }] }),
      'eylem.liste': () => ({ eylemler: [] }),
      'gorev.liste': () => ({ gorevler: [{ gorevId: 'gA', calisanId: 'ofis-1', durum: 'plan_bekliyor', ts: 3 }] }),
    });
    fireEvent.click(await screen.findByRole('tab', { name: /Canlı akış/ }));
    expect(await screen.findByText('coolify restart')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Canlı akış/ }).textContent).toContain('1');
    sekmeyeGit('Görevler');
    expect(await screen.findByText('Plan onayı bekliyor')).toBeTruthy();
    expect(kopru.cagrilar.filter((c) => c.method === 'onay.liste')).toHaveLength(1);
  });

  it('CanliAkis: kaynak yoksa (liste RPC yok) olay tamponundan türetmeye döner', async () => {
    const kopru = sahteKopru();
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru });
    act(() => olaylar.ekle(onayOlayi('o1')));
    expect(await screen.findByRole('listitem', { name: 'Onay bekliyor' })).toBeTruthy();
    expect(createElement(Gorevler)).toBeTruthy();
  });
});

describe('Uygulama: mod revizyonu kilidi', () => {
  it('bağlıyken revizyon değişir, ofis.durum hata verir: kurum adları ve paneller kilitlenir', async () => {
    const kopru = uygulamaAc();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    kopru.modRev = 7; // host yeni revizyonla yanıtlar
    kopru.isleyiciler['ofis.durum'] = () => { throw new SahteHata('ic_hata', 'durum okunamadı'); };
    act(() => kopru.olayGonder(olay('gorev.olustu', { gorevId: 'g', calisanId: 'c' }), 7));
    await waitFor(() => expect(screen.queryByRole('radiogroup', { name: 'Kurum' })).toBeNull());
    expect(await screen.findByText(/paneller kilitli/)).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'İş Kabul' })).not.toBeNull(); // sekme başlıkları içerik değildir
    expect(screen.queryByRole('tabpanel')).toBeNull();
    // Düzelince yeniden dene doğrulanmış yanıtla açar.
    kopru.isleyiciler['ofis.durum'] = () => durum({ kayitModu: false });
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
    await screen.findByRole('radiogroup', { name: 'Kurum' });
  });

});

describe('KotaCubugu: açılışta sağlayıcı yoklaması yok', () => {
  const saklanan = (ek: Record<string, unknown> = {}) => ({
    observedAt: Date.now(), source: 'kosu', stale: false, confidence: 'verified', hesapId: 'cl', saglayici: 'claude', hesapEtiketi: null,
    saglik: 'hazir', limitBitis: null,
    pencereler: [{ ad: 'seven_day', kullanim: 0.4, sifirlanma: null, durum: 'allowed', observedAt: Date.now(), stale: false, confidence: 'verified' }], ...ek,
  });
  const simdi = (quotas: unknown[]) => ({
    observedAt: 1, eventCursor: 1, employees: [], applications: [], sessions: [], deployments: [], quotas, bekleyenOnay: 0, kurumKullanimi: [],
  });

  it('saklanan gözlem simdi.durum ile okunur; hesap.yokla yalnız tıklamayla', async () => {
    const kopru = sahteKopru({ 'simdi.durum': () => simdi([saklanan()]), 'hesap.yokla': () => ({ hesaplar: [] }) });
    ofisIle(createElement(KotaCubugu, { bagli: true }), { kopru });
    expect(await screen.findByText('7g %40')).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.yokla')).toBe(false);
  });

  it('hesap.durum olayı yeni yoklama başlatmaz; limit durumunu yerelde günceller', async () => {
    const kopru = sahteKopru({ 'simdi.durum': () => simdi([saklanan()]) });
    const { olaylar } = ofisIle(createElement(KotaCubugu, { bagli: true }), { kopru });
    await screen.findByText('7g %40');
    act(() => olaylar.ekle(olay('hesap.durum', { hesapId: 'cl', durum: 'limitli', limitBitis: 1_700_000_100_000 })));
    expect(await screen.findByText(/Limitli/)).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.yokla')).toBe(false);
  });
});

describe('Kişisel: ilaç planı ve satır eylemleri', () => {
  const liste = {
    hatirlatmalar: [
      { id: 'h1', dilim: 'sabah', durum: 'bildirildi', zaman: 1_700_000_000_000, ad: 'Vit', revizyon: 3, eylemler: ['aldim', 'ertele', 'atla'] },
      { id: 'h2', dilim: 'aksam', durum: 'planlandi', zaman: 1_700_000_100_000, ad: 'Vit2' },
    ],
  };
  const bos = { isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [], toplamlar: {}, ipuclari: [] };

  it('plan formu hatirlatma.kaydet, deneme düğmesi hatirlatma.dene çağırır', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': () => liste, 'vade.liste': () => bos,
      'hatirlatma.kaydet': () => ({ sinif: 'saglik', id: crypto.randomUUID() }),
      'hatirlatma.dene': () => ({
        denemeler: [{ sinif: 'saglik', kanal: 'mac', id: crypto.randomUUID() }],
        kanallar: [{ sinif: 'saglik', kanal: 'mac', dogrulandi: true }, { sinif: 'saglik', kanal: 'telegram', dogrulandi: false }],
      }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    const form = await screen.findByRole('region', { name: 'İlaç planı' });
    expect((within(form).getByRole('button', { name: 'Planı kaydet' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText(/İlaç adı/), { target: { value: ' Metformin ' } });
    fireEvent.change(within(form).getByLabelText(/Doz/), { target: { value: '500 mg' } });
    fireEvent.change(within(form).getByLabelText(/Saat/), { target: { value: '21:30' } });
    fireEvent.change(within(form).getByLabelText(/Dilim/), { target: { value: 'aksam' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Planı kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'hatirlatma.kaydet')?.params).toEqual({
      dilim: 'aksam', zamanlama: { saat: '21:30', kanallar: ['mac'] }, saglik: { ad: 'Metformin', doz: '500 mg' }, etkin: true,
    }));
    expect(await within(form).findByText('Plan kaydedildi.')).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'Deneme bildirimi' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'hatirlatma.dene', params: {} }));
    expect((await within(form).findByRole('alert')).textContent).toContain('Telegram');
  });

  it('her satırda hostun izin verdiği eylemler görünür; revizyonsuz satırda yok', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': () => liste, 'vade.liste': () => bos,
      'hatirlatma.yanitla': () => ({ sinif: 'saglik', id: crypto.randomUUID(), durum: 'ertelendi', revizyon: 4, uygulandi: true }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    const tablo = await screen.findByRole('table', { name: 'Bugünkü hatırlatmalar' });
    expect(within(tablo).getAllByRole('button', { name: /Aldım|Ertele|Atla/ })).toHaveLength(3);
    fireEvent.click(within(tablo).getByRole('button', { name: 'Ertele' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'hatirlatma.yanitla')?.params).toEqual({ id: 'h1', revizyon: 3, eylem: 'ertele' }));
    expect(izinliEylemler({ id: 'x', dilim: null, durum: 'planlandi', zaman: null, ad: null, doz: null, not: null, revizyon: null, eylemler: ['aldim'] })).toEqual([]);
  });
});

describe('Bildirim politikası kabul kartı', () => {
  const H = Array(4).fill('a'.repeat(16)).join('-');
  const onizleme = (kabul: unknown = null) => ({ kanal: 'telegram', configHash: H, alici: '…4321', olaylar: ['gunluk_ozet', 'bill_due'], ucuncuTaraf: true, kabul });

  it('alıcı takma etiketi, sabit olay türleri ve üçüncü taraf notu; kabul tek tıkla özetle gider', async () => {
    let kabul: unknown = null;
    const kopru = sahteKopru({
      'bildirim.politikaKabul': (p) => {
        if ((p as { karar: string }).karar === 'kabul') kabul = { revizyon: crypto.randomUUID(), kabulAni: 1_700_000_000_000 };
        return onizleme(kabul);
      },
    });
    ofisIle(createElement(PolitikaKabulu), { kopru });
    const kart = await screen.findByRole('region', { name: 'Bildirim politikası' });
    expect(kart.textContent).toContain('…4321');
    expect(kart.textContent).toContain('Telegram üçüncü taraftır');
    expect(within(kart).getByText('Günlük özet')).toBeTruthy();
    expect(within(kart).getByText('Fatura vadesi')).toBeTruthy();
    expect(kopru.cagrilar[0]?.params).toEqual({ kanal: 'telegram', karar: 'onizle' });
    fireEvent.click(within(kart).getByRole('button', { name: 'Kabul ediyorum' }));
    expect(await within(kart).findByText(/politika kabul edildi/)).toBeTruthy();
    expect(kopru.cagrilar.find((c) => (c.params as { karar: string }).karar === 'kabul')?.params).toEqual({
      kanal: 'telegram', karar: 'kabul', configHash: H, olaylar: ['gunluk_ozet', 'bill_due'],
    });
  });

  it('kabul reddedilirse hata görünür ve kart yeniden alınır; metot yoksa kart yok; kayıt modunda alıcı gizli', async () => {
    let cagri = 0;
    const kopru = sahteKopru({
      'bildirim.politikaKabul': (p) => {
        cagri += 1;
        if ((p as { karar: string }).karar === 'kabul') throw new SahteHata('gecersiz_istek', 'yapılandırma değişti');
        return onizleme();
      },
    });
    ofisIle(createElement(PolitikaKabulu), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Kabul ediyorum' }));
    expect((await screen.findByRole('alert')).textContent).toContain('yapılandırma değişti');
    await waitFor(() => expect(cagri).toBe(3)); // önizle, kabul, yeniden önizle
    cleanup();

    const yok = ofisIle(createElement(PolitikaKabulu), { kopru: sahteKopru() });
    await waitFor(() => expect(yok.container.textContent).toBe(''));
    yok.unmount();
    ofisIle(createElement(PolitikaKabulu), { kopru: sahteKopru({ 'bildirim.politikaKabul': () => onizleme() }), kayitModu: true });
    const kart = await screen.findByRole('region', { name: 'Bildirim politikası' });
    expect(kart.textContent).not.toContain('…4321');
    expect((within(kart).getByRole('button', { name: 'Kabul ediyorum' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Sahne yerleşimi: sahne.yerlesim', () => {
  const sonuc = (kayitModu: boolean) => ({
    girdi: { kurumlar: [{ id: 'meanval', ad: 'Meanval' }], odalar: [{ id: 'o1', ad: 'Oda 1', kurum: 'meanval' }], calisanlar: [{ id: 'c1', oda: 'o1' }], projeler: [] },
    kayitModu, calisiyor: [], observedAt: 1,
  });

  it('host girdisi alınır; yanıt başka kayıt modundansa kullanılmaz; revizyon değişince düşer', async () => {
    const kopru = sahteKopru({ 'sahne.yerlesim': () => sonuc(false) });
    const istemci = new RpcIstemcisi(kopru);
    const { result, rerender } = renderHook((p: { rev: number; mod: boolean | null }) => useSahneGirdisi(istemci, true, p.rev, p.mod), { initialProps: { rev: 0, mod: false } });
    await waitFor(() => expect(result.current?.kurumlar[0]?.id).toBe('meanval'));
    rerender({ rev: 1, mod: false });
    expect(result.current).toBeNull(); // eski revizyonun girdisi hemen düşer
    await waitFor(() => expect(result.current).not.toBeNull());
    rerender({ rev: 2, mod: true }); // host false döndürüyor, beklenen true: tohum kalır
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current).toBeNull();
  });

  it('metot yoksa null kalır (tohum)', async () => {
    const istemci = new RpcIstemcisi(sahteKopru());
    const { result } = renderHook(() => useSahneGirdisi(istemci, true, 0, false));
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current).toBeNull();
  });
});

describe('Görev kartı: oturumdan sürdürme', () => {
  it('kosu.devam devam_edilemez derse baştan çalıştırma önerilir; kosu.devam oturumsuz çağrılmaz', async () => {
    const kopru = sahteKopru({ 'kosu.devam': () => { throw new SahteHata('devam_edilemez', 'oturum yok'); } });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => olaylar.ekle(olay('gorev.hata', { gorevId: 'g1', runId: 'r1', calisanId: 'c', durum: 'hata' })));
    fireEvent.click(await screen.findByRole('button', { name: 'Kaldığı yerden' }));
    expect((await screen.findByRole('alert')).textContent).toContain('oturumdan sürdürülemez');
    // Koşu kimliği olmayan görevde yalnız baştan çalıştırma var.
    const ikinci = ofisIle(createElement(Gorevler), { kopru: sahteKopru() });
    act(() => ikinci.olaylar.ekle(olay('gorev.hata', { gorevId: 'g2', calisanId: 'c', durum: 'hata' })));
    const kartlar = await screen.findAllByRole('listitem', { name: /Görev g2/ });
    expect(within(kartlar[0] as HTMLElement).queryByRole('button', { name: 'Kaldığı yerden' })).toBeNull();
    expect(within(kartlar[0] as HTMLElement).getByRole('button', { name: 'Adımı baştan çalıştır' })).toBeTruthy();
  });
});
