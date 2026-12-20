// @vitest-environment jsdom
// Dalga 9 W9d regresyon testleri: bulgular-d8.md renderer/pano bulguları.
// SuAn/Hesaplar/Ortamlar kayıt modu, YapilandirmaOnayi canlı izleme, uzlastirma olay imleci,
// sahneGirdisi calisiyor anlığı, Vadeler + KisiselAbonelikler kurum seçicisi ve iş abonelikleri.
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { useSahneAnligi } from '../../src/renderer/durum/sahneGirdisi.js';
import { uzlastirmaYukle } from '../../src/renderer/durum/uzlastirma.js';
import { YapilandirmaOnayi } from '../../src/renderer/ortak/YapilandirmaOnayi.js';
import { Hesaplar } from '../../src/renderer/sekmeler/Hesaplar.js';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { Ortamlar } from '../../src/renderer/sekmeler/Ortamlar.js';
import { SuAn } from '../../src/renderer/sekmeler/SuAn.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { acikEylemler, bekleyenOnaylar } from '../../src/renderer/sekmeler/canli/canliDurum.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ZAMAN = 1_800_000_000_000;
const GOZLEM = { observedAt: ZAMAN, confidence: 'verified', stale: false } as const;
const OZET = Array(4).fill('b'.repeat(16)).join('-');
const BILL_ID = '22222222-2222-4222-8222-222222222222';
const toplam = () => ({
  TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0,
});
const vadeBos = (kalemler: unknown[] = []) => ({
  isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler,
  toplamlar: { tahsil: toplam(), yenile: toplam(), ode: toplam() }, ipuclari: [],
});

describe('SuAn / Hesaplar / Ortamlar: kayıt modu şeması, serbest hesap etiketi ve PID gizleme (d8)', () => {
  const kayitSimdi = () => ({
    observedAt: ZAMAN,
    eventCursor: 5,
    bekleyenOnay: 1,
    employees: [{
      ...GOZLEM, source: 'kosu', calisanId: 'Çalışan 1', gorevId: 'gorev-gizli-1234', runId: 'run-1',
      projeId: 'Proje 1', kurumId: 'Kurum 1', saglayici: 'claude', hesapId: 'claude-musteri',
      hesapEtiketi: 'Acme Müşteri Hesabı', istenenModel: null, gercekModel: 'claude-sonnet',
      sessionId: null, durum: 'calisiyor', sonArac: null, ustRunId: 'ust-run-gizli',
    }],
    applications: [{
      ...GOZLEM, source: 'proc', procId: 'Proc 1', projeId: 'Proje 1', kurumId: 'Kurum 1', profilId: 'Profil 1',
      baslatan: 'ofis', runId: 'run-1',
      surec: { pid: 43210, ppid: 1, pgid: 43210, baslangic: ZAMAN },
      surecler: [{ pid: 43210, ppid: 1, pgid: 43210, baslangic: ZAMAN }],
      actualPorts: [3000], portIliskisi: 'verified', portObservedAt: ZAMAN, durum: 'saglikli', uptimeMs: 1000,
    }],
    sessions: [{
      ...GOZLEM, source: 'ps', kapsam: 'dis', runId: null, saglayici: 'codex',
      surec: { pid: 98765, ppid: 1, pgid: 98765, baslangic: ZAMAN },
      cwd: null, projeId: 'Proje 1', kurumId: 'Kurum 1', hesapId: 'codex-musteri',
      model: 'gpt-5', sessionId: null, durum: 'acik', eszamanliYazmaOlasiligi: false,
    }],
    deployments: [{
      ...GOZLEM, source: 'coolify', panelId: 'Panel 1', kurumId: 'Kurum 1', durum: 'incelendi', surum: '4',
      uygulamalar: [{
        uuid: 'Uygulama 1', ad: 'Uygulama 1', durum: 'running', saglik: 'saglikli', fqdn: [],
        deployIncelendi: true,
        sonDeploy: { deploymentUuid: 'Deploy 1', deploymentStatus: 'finished', deploymentStartedAt: ZAMAN, deploymentFinishedAt: ZAMAN },
      }],
    }],
    quotas: [{
      ...GOZLEM, source: 'kosu', hesapId: 'claude-musteri', saglayici: 'claude',
      hesapEtiketi: 'Acme Müşteri Hesabı', saglik: 'hazir', limitBitis: null, pencereler: [],
    }],
    kurumKullanimi: [{ kurumId: 'Kurum 1', tokenGirdi: 100, tokenCikti: 50, maliyetUsd: 0.1 }],
  });

  it('SuAn kayıt modunda boşluklu takma adları kabul eder, serbest hesap etiketini ve PID’leri gizler', async () => {
    const kopru = sahteKopru({ 'simdi.durum': kayitSimdi });
    const { container } = ofisIle(createElement(SuAn, { aktif: true }), { kopru, kayitModu: true });
    expect(await screen.findByText('1 çalışan')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.textContent).toContain('Hesap 1');
    expect(container.textContent).not.toContain('Acme Müşteri Hesabı');
    expect(container.textContent).not.toContain('claude-musteri');
    expect(container.textContent).not.toContain('codex-musteri');
    expect(container.textContent).not.toContain('98765');
    expect(container.textContent).not.toContain('43210');
    expect(container.textContent).not.toContain('ust-run-gizli');
    expect(container.textContent).not.toContain('gorev-gi');
  });

  it('Hesaplar kayıt modunda boşluklu takma adları kabul eder ve serbest hesap etiketini göstermez', async () => {
    const kopru = sahteKopru({ 'simdi.durum': kayitSimdi });
    const { container } = ofisIle(createElement(Hesaplar, { aktif: true }), { kopru, kayitModu: true });
    expect(await screen.findByText('Hesap 1 · claude')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.textContent).not.toContain('Acme Müşteri Hesabı');
    expect(container.textContent).not.toContain('claude-musteri');
  });

  it('Ortamlar kayıt modunda boşluklu Coolify uuid ve deploymentUuid takma adlarını kabul eder', async () => {
    const kopru = sahteKopru({
      'ortam.yenile': () => ({
        observedAt: ZAMAN,
        coolify: kayitSimdi().deployments,
        hijyen: { ...GOZLEM, source: 'yerel_dosya', mcp: [], uyarilar: [] },
      }),
    });
    ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kayitModu: true });
    expect(await screen.findByText('Uygulama 1')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('YapilandirmaOnayi: açık pencerede yeni onay taleplerini izleme (d8 YapilandirmaOnayi.tsx:107)', () => {
  it('başlangıçta onay yokken config olayı veya pencere odağı gelince kart belirir', async () => {
    let bekleyen: Record<string, unknown> = { durum: 'guncel', ozet: OZET, bekleyenOzet: null, degisiklikler: [] };
    const kopru = sahteKopru({ 'config.yenidenYukle': () => bekleyen });
    const { olaylar } = ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru });
    await waitFor(() => expect(kopru.cagrilar).toHaveLength(1));
    expect(screen.queryByRole('region', { name: 'Yapılandırma onayı' })).toBeNull();

    // Kullanıcı YAML'a riskli hedef ekler ve host olay yayımlar:
    bekleyen = {
      durum: 'onay_bekliyor', ozet: null, bekleyenOzet: OZET, toplam: 102,
      degisiklikler: [{ yol: 'projeler.a.calistir', kategori: 'komut', aciklama: 'Komut değişti', hedef: 'pnpm dev' }],
    };
    act(() => {
      olaylar.ekle({ id: 90, ts: ZAMAN, type: 'config.onayBekliyor' } as unknown as KayitliOlay);
    });
    const kart = await screen.findByRole('region', { name: 'Yapılandırma onayı' });
    expect(kart.textContent).toContain('102 değişiklik');
    expect(kart.textContent).toContain('pnpm dev');
    expect((within(kart).getByRole('button', { name: 'Değişiklikleri onayla' }) as HTMLButtonElement).disabled).toBe(true);

    // Pencere yeniden odaklandığında onay başka yerde çözülmüşse kart kapanır:
    bekleyen = { durum: 'guncel', ozet: OZET, bekleyenOzet: null, degisiklikler: [] };
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Yapılandırma onayı' })).toBeNull());
  });
});

describe('uzlastirmaYukle: liste bazlı tutarlı olay imleci (d8 uzlastirma.ts:128)', () => {
  it('hostun döndürdüğü sonOlayId/eventCursor değerlerini kullanır ve yalnız sonraki olayları uygular', async () => {
    const kopru = sahteKopru({
      'onay.liste': () => ({
        sonOlayId: 50,
        onaylar: [{ onayId: 'o-acik', runId: 'r1', tur: 'deploy', ozet: 'bekleyen', ts: 1 }],
      }),
      'eylem.liste': () => ({ eventCursor: 60, eylemler: [] }),
      'gorev.liste': () => ({
        lastEventId: 70,
        gorevler: [{ gorevId: 'g1', calisanId: 'c1', durum: 'bitti', ts: 2 }],
      }),
    });
    const u = await uzlastirmaYukle(new RpcIstemcisi(kopru), 10);
    expect(u.onaySonOlayId).toBe(50);
    expect(u.eylemSonOlayId).toBe(60);
    expect(u.gorevSonOlayId).toBe(70);

    const eskiOnay = { ...olay('onay.bekliyor', { runId: 'r0', onayId: 'o-eski', tur: 'deploy', ozet: 'eski' }), id: 45 };
    const yeniOnay = { ...olay('onay.bekliyor', { runId: 'r2', onayId: 'o-yeni', tur: 'deploy', ozet: 'yeni' }), id: 55 };
    expect(bekleyenOnaylar([eskiOnay, yeniOnay], u).map((o) => o.onayId)).toEqual(['o-acik', 'o-yeni']);

    const kart = { oneri: { tur: 'komut', neden: 'derle', komut: 'pnpm build' }, bilesik: false };
    const eskiEylem = { ...olay('eylem.onerildi', { runId: 'r1', eylemId: 'e-eski', tur: 'komut', kart }), id: 58 };
    const yeniEylem = { ...olay('eylem.onerildi', { runId: 'r1', eylemId: 'e-yeni', tur: 'komut', kart }), id: 62 };
    expect(acikEylemler([eskiEylem, yeniEylem], u).map((e) => e.eylemId)).toEqual(['e-yeni']);

    const eskiGorev = { ...olay('gorev.basladi', { gorevId: 'g1', calisanId: 'c1', durum: 'suruyor' }), id: 65 };
    expect(gorevKayitlari([eskiGorev], u).find((g) => g.gorevId === 'g1')?.durum).toBe('bitti');
  });
});

describe('useSahneAnligi: calisiyor listesi ve gözlem zamanı aktarımı (d8 sahneGirdisi.ts:20)', () => {
  it('sahne.yerlesim yanıtındaki calisiyor listesini ve observedAt değerini korur', async () => {
    const kopru = sahteKopru({
      'sahne.yerlesim': () => ({
        girdi: { kurumlar: [{ id: 'meanval', ad: 'Meanval' }], odalar: [{ id: 'o1', ad: 'Oda 1', kurum: 'meanval' }], calisanlar: [{ id: 'editor', oda: 'o1' }], projeler: [] },
        kayitModu: false,
        calisiyor: ['editor'],
        observedAt: ZAMAN,
      }),
    });
    const istemci = new RpcIstemcisi(kopru);
    const { result } = renderHook(() => useSahneAnligi(istemci, true, 0, false));
    await waitFor(() => expect(result.current?.calisiyor).toEqual(['editor']));
    expect(result.current?.observedAt).toBe(ZAMAN);
    expect(result.current?.girdi.kurumlar[0]?.id).toBe('meanval');
  });
});

describe('Vadeler ve KisiselAbonelikler: iş kurumu abonelikleri yönetimi (d8 KisiselAbonelikler.tsx:195)', () => {
  it('Vadeler sekmesinde iş kurumu aboneliği eklenir, ödendi işaretlenir ve Showcase’e bağlanır', async () => {
    const isFaturasi = {
      kaynak: 'bill', kaynakId: BILL_ID, kurum: 'ark', tur: 'sunucu', yon: 'ode',
      vade: '2026-12-01', kalanGun: 9, dilim: 'gun_8_30',
      tutar: { kurus: 120000, paraBirimi: 'TRY' }, etiket: 'ARK Sunucu', sinif: 'is',
    };
    const showcase = {
      kaynak: 'customer_service', kaynakId: 'srv-9', kurum: 'meanval', tur: 'sunucu', yon: 'yenile',
      vade: '2026-12-01', kalanGun: 9, dilim: 'gun_8_30', etiket: 'Hetzner VPS', sinif: 'is',
    };
    const kopru = sahteKopru({
      'vade.liste': (p) => ((p as { kurum?: string }).kurum === 'meanval' ? vadeBos([showcase]) : vadeBos([isFaturasi])),
      'abonelik.kaydet': () => ({ sinif: 'is', deger: { id: BILL_ID } }),
      'abonelik.odendi': () => ({ sinif: 'is', deger: { id: BILL_ID } }),
      'abonelik.bagla': () => ({ sinif: 'is', deger: { id: BILL_ID } }),
    });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kurum: 'ark' });

    // Ödendi
    fireEvent.click(await screen.findByRole('button', { name: 'Ödendi · ARK Sunucu' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'abonelik.odendi')?.params).toEqual({
      id: BILL_ID, vade: '2026-12-01',
    }));

    // Showcase bağı
    fireEvent.click(screen.getByRole('button', { name: 'Showcase bağı · ARK Sunucu' }));
    const bagKart = await screen.findByRole('region', { name: 'Showcase bağı · ARK Sunucu' });
    const secici = await within(bagKart).findByRole('combobox', { name: 'Showcase kaydı:' });
    fireEvent.change(secici, { target: { value: 'srv-9' } });
    fireEvent.click(within(bagKart).getByRole('button', { name: 'İlişkili' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'abonelik.bagla')?.params).toEqual({
      id: BILL_ID, kaynak: 'customer_service', kaynakId: 'srv-9', iliski: 'iliskili', onay: 'onayli',
    }));

    // Yeni iş aboneliği ekle (varsayılan seçili kurum: ark, meanval'e değiştirip kaydet)
    const form = screen.getByRole('form', { name: 'Fatura / abonelik ekle' });
    const kurumSec = within(form).getByLabelText('Kurum:') as HTMLSelectElement;
    expect(kurumSec.value).toBe('ark');
    fireEvent.change(kurumSec, { target: { value: 'meanval' } });
    fireEvent.change(within(form).getByLabelText('Etiket:'), { target: { value: 'Alan adı yenileme' } });
    fireEvent.change(within(form).getByLabelText('Vade:'), { target: { value: '2026-12-15' } });
    fireEvent.change(within(form).getByLabelText('Tutar:'), { target: { value: '450' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Fatura kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'abonelik.kaydet')?.params).toMatchObject({
      kurum: 'meanval', etiket: 'Alan adı yenileme', vade: '2026-12-15', tutarKurus: 45000,
    }));
  });

  it('Vadeler kayıt modunda abonelik formunu ve yazma eylemlerini gizler', async () => {
    const isFaturasi = {
      kaynak: 'bill', kaynakId: BILL_ID, kurum: 'ark', tur: 'sunucu', yon: 'ode',
      vade: '2026-12-01', kalanGun: 9, dilim: 'gun_8_30', etiket: 'ARK Sunucu', sinif: 'is',
    };
    const kopru = sahteKopru({ 'vade.liste': () => vadeBos([isFaturasi]) });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByText('ARK Sunucu');
    expect(screen.queryByRole('form', { name: 'Fatura / abonelik ekle' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ödendi/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Showcase bağı/ })).toBeNull();
  });

  it('KisiselAbonelikler kurum seçicisiyle başka kuruma da kayıt açabilir', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
      'vade.liste': () => vadeBos(),
      'abonelik.kaydet': () => ({ sinif: 'is', deger: { id: BILL_ID } }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    const form = await screen.findByRole('form', { name: 'Fatura / abonelik ekle' });
    fireEvent.change(within(form).getByLabelText('Kurum:'), { target: { value: 'ark' } });
    fireEvent.change(within(form).getByLabelText('Etiket:'), { target: { value: 'ARK Alan Adı' } });
    fireEvent.change(within(form).getByLabelText('Vade:'), { target: { value: '2026-12-20' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Fatura kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'abonelik.kaydet')?.params).toMatchObject({
      kurum: 'ark', etiket: 'ARK Alan Adı', vade: '2026-12-20',
    }));
  });
});
