// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SimdiDurumSonucu, YetenekSatiri } from '@ofis/contracts';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { Hesaplar } from '../../src/renderer/sekmeler/Hesaplar.js';
import { Ortamlar } from '../../src/renderer/sekmeler/Ortamlar.js';
import { Rutinler } from '../../src/renderer/sekmeler/Rutinler.js';
import { SuAn } from '../../src/renderer/sekmeler/SuAn.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ZAMAN = 1_800_000_000_000;
const GOZLEM = { observedAt: ZAMAN, confidence: 'verified', stale: false } as const;
const PROC_ID = '123e4567-e89b-42d3-a456-426614174101';

function simdi(ek: Partial<SimdiDurumSonucu> = {}): SimdiDurumSonucu {
  return {
    observedAt: ZAMAN, eventCursor: 0, employees: [], applications: [], sessions: [], deployments: [],
    quotas: [], kurumKullanimi: [], bekleyenOnay: 0, ...ek,
  };
}

function kadro() {
  return {
    kayitModu: false, observedAt: ZAMAN, calisiyor: [],
    girdi: {
      kurumlar: [], odalar: [], calisanlar: [{ id: 'editor', oda: 'yazi', tur: 'rol' }],
      projeler: [{ id: 'proje-1', kurum: 'ark', durum: 'aktif' }, { id: 'uzak-1', kurum: 'ark', durum: 'beklemede', uzak: true }],
    },
  };
}

describe('P1 canlı panoları', () => {
  it('Şu An gerçek portu, belirsiz bağı ve dış CLI sayısını gösterir; filtre ve günlük için yalnız kimlik gönderir', async () => {
    const surec = { pid: 500, ppid: 1, pgid: 500, baslangic: ZAMAN };
    const kopru = sahteKopru({
      'sahne.yerlesim': kadro,
      'simdi.durum': () => simdi({
        bekleyenOnay: 2,
        applications: [{
          ...GOZLEM, source: 'lsof', confidence: 'inferred', procId: PROC_ID, projeId: 'proje-1',
          kurumId: 'ark', profilId: 'dev', baslatan: 'ofis', runId: null, surec, surecler: [surec],
          actualPorts: [3101], portIliskisi: 'unknown', portObservedAt: ZAMAN, durum: 'saglikli', uptimeMs: 500,
        }],
        sessions: [{
          ...GOZLEM, source: 'ps', kapsam: 'dis', runId: null, saglayici: 'claude', surec,
          cwd: '/gizli/musteri', projeId: null, kurumId: null, hesapId: null, model: null, sessionId: null,
          durum: 'acik', eszamanliYazmaOlasiligi: false,
        }],
      }),
      'calistir.log': () => ({ procId: PROC_ID, satirlar: ['Yerel günlük'], kesik: false }),
    });
    const { olaylar } = ofisIle(createElement(SuAn, { aktif: true }), { kopru, kurum: 'ark' });
    expect(await screen.findByText('1 dış CLI')).toBeTruthy();
    expect(screen.getByText('2 bekleyen onay')).toBeTruthy();
    expect(screen.getByText(/:3101.*Port eşleşmesi belirsiz/)).toBeTruthy();
    expect(screen.getByText(/Model bilinmiyor · Hesap bilinmiyor/)).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'simdi.durum', params: { kurumId: 'ark' } });

    const uygulama = within(screen.getByRole('region', { name: 'Uygulamalar' }));
    const gunluk = uygulama.getByText('Uygulama günlüğü').closest('details');
    if (gunluk === null) throw new Error('Günlük ayrıntısı yok');
    fireEvent.click(uygulama.getByText('Uygulama günlüğü'));
    expect(await uygulama.findByText('Yerel günlük')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'calistir.log', params: { procId: PROC_ID } });

    await screen.findByRole('option', { name: 'editor' });
    fireEvent.change(screen.getByLabelText('Çalışan'), { target: { value: 'editor' } });
    const filtre = { method: 'simdi.durum', params: { kurumId: 'ark', calisanId: 'editor' } };
    await waitFor(() => expect(kopru.cagrilar).toContainEqual(filtre));
    await screen.findByText('1 dış CLI');
    act(() => olaylar.ekle(olay('now.updated')));
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'simdi.durum')).toHaveLength(3));
    expect(kopru.cagrilar.at(-1)).toEqual(filtre);
    expect(kopru.cagrilar.every((c) => ['simdi.durum', 'sahne.yerlesim', 'calistir.log', 'ozet.brifing'].includes(c.method))).toBe(true);
  });

  it('Ortamlar incelenmemiş paneli, eski gözlemi ve salt okunur envanteri gösterir', async () => {
    const kopru = sahteKopru({
      'ortam.yenile': () => ({
        observedAt: ZAMAN,
        coolify: [
          { ...GOZLEM, source: 'coolify', panelId: 'ana', kurumId: 'ark', durum: 'incelenmedi', surum: null, uygulamalar: [] },
          {
            ...GOZLEM, stale: true, source: 'coolify', panelId: 'diger', kurumId: 'ark', durum: 'incelendi', surum: '4',
            uygulamalar: [{
              uuid: 'app-1', ad: 'Örnek uygulama', durum: 'running', saglik: 'healthcheck_yok', fqdn: [],
              deployIncelendi: true, sonDeploy: {
                deploymentUuid: 'deploy-1', deploymentStatus: 'in_progress', deploymentStartedAt: ZAMAN, deploymentFinishedAt: null,
              },
            }],
          },
        ],
        hijyen: {
          ...GOZLEM, source: 'yerel_dosya', mcp: [{ saglayici: 'codex', ad: 'belge', tur: 'stdio' }],
          uyarilar: [{ tur: 'ayristirma', yol: '/gecici/ayar.json', satir: 7, hesapId: null, projeId: 'proje-1', oneri: 'Ayar biçimini denetle.' }],
        },
      }),
    });
    ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kurum: 'ark' });
    expect(await screen.findByText('ana · İncelenmedi')).toBeTruthy();
    expect(screen.getByText('Eski veri')).toBeTruthy();
    expect(screen.getByText(/Son dağıtım Sürüyor/)).toBeTruthy();
    expect(screen.getByText('codex · belge · stdio')).toBeTruthy();
    expect(screen.getByText('/gecici/ayar.json:7')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    // Keşif kartı kendi `kesif.liste` isteğini atar; burada yalnız ortam yenilemesi sayılır.
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'ortam.yenile')).toEqual([
      { method: 'ortam.yenile', params: { kurumId: 'ark' } },
      { method: 'ortam.yenile', params: { kurumId: 'ark' } },
    ]));
  });

  it('kayıt modunda host takma adlarını gösterir ve eski yanıtı bırakır', async () => {
    let eskiYanit: ((d: unknown) => void) | undefined;
    const kopru = sahteKopru({
      'ortam.yenile': () => new Promise((coz) => { eskiYanit = coz; }),
    });
    const { istemci } = ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kayitModu: true, kurum: 'ark' });
    await waitFor(() => expect(eskiYanit).toBeDefined());
    istemci.kabulEt(0);
    kopru.modRev = 1;
    kopru.isleyiciler['ortam.yenile'] = () => ({
      observedAt: ZAMAN,
      coolify: [{
        ...GOZLEM, source: 'coolify', panelId: 'Panel 1', kurumId: 'Kurum 2', durum: 'incelenmedi',
        surum: null, uygulamalar: [],
      }],
      hijyen: {
        ...GOZLEM, source: 'yerel_dosya', mcp: [],
        uyarilar: [{ tur: 'git_yok', yol: '/gecici/yol', satir: null, hesapId: null, projeId: 'Proje 3', oneri: 'Git kaydını kontrol et.' }],
      },
    });
    act(() => { istemci.kabulEt(1); });
    expect(await screen.findByText('Panel 1 · İncelenmedi')).toBeTruthy();
    expect(screen.getByText(/Proje 3/)).toBeTruthy();
    expect(screen.queryByText('/gecici/yol')).toBeNull();
    await act(async () => {
      eskiYanit?.({
        observedAt: ZAMAN, coolify: [{
          ...GOZLEM, source: 'coolify', panelId: 'eski-musteri', kurumId: 'eski-kurum', durum: 'incelenmedi', surum: null, uygulamalar: [],
        }],
        hijyen: { ...GOZLEM, source: 'yerel_dosya', mcp: [], uyarilar: [] },
      });
    });
    expect(screen.queryByText(/eski-musteri/)).toBeNull();
    expect(kopru.cagrilar.every((c) => ['ortam.yenile', 'kesif.liste'].includes(c.method) && JSON.stringify(c.params) === '{}')).toBe(true);
  });
});

describe('P1 açık kullanıcı kararları', () => {
  it('Kime boşta çalışanı doğrudan seçer ve kanıtsız yeteneği pasif tutar; GM kartı kimlikle onaylanır', async () => {
    const yetenek: YetenekSatiri = {
      id: 'kod', ad: 'Kod', durum: 'hazir', gorevBaslatilabilir: true, dogrudanUretimYok: false,
      rota: ['codex'], gerekce: 'Sahte yetenek', elleDevam: null, hucreler: [{
        saglayici: 'codex', durum: 'hazir', kanit: null, tohumKanit: 'denendi', gozlemZamani: null, gerekce: 'Yoklama yok',
      }],
    };
    const plan = {
      tur: 'gorev', gorevId: 'plan-1', durum: 'plan_bekliyor', kaynak: 'router', ozet: 'İki işi sırayla yap.',
      routerCagrisi: 1, adimlar: [
        { idx: 0, calisanId: 'editor', projeId: 'proje-1', saglayici: 'claude', yetenek: 'kod', kosuId: null, sira: null, durum: 'bekliyor' },
        { idx: 1, calisanId: 'inceleyici', projeId: 'proje-1', saglayici: 'codex', yetenek: null, kosuId: null, sira: null, durum: 'bekliyor' },
      ],
    };
    const hazir: YetenekSatiri = {
      ...yetenek, id: 'repo_oku', ad: 'Depo okuma',
      hucreler: [{ saglayici: 'codex', durum: 'hazir', kanit: 'denendi', tohumKanit: null, gozlemZamani: ZAMAN, gerekce: 'Yoklandı' }],
    };
    const kopru = sahteKopru({
      'sahne.yerlesim': kadro,
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'yetenek.liste': () => ({ satirlar: [yetenek, hazir], mcp: [], sonYoklama: ZAMAN }),
      'simdi.durum': () => simdi({ employees: [{
        ...GOZLEM, source: 'kosu', calisanId: 'editor', gorevId: 'g-0', runId: 'r-0',
        projeId: null, kurumId: null, saglayici: 'claude', hesapId: 'claude-ana', hesapEtiketi: null,
        istenenModel: null, gercekModel: null, sessionId: null, durum: 'calisiyor', sonArac: null, ustRunId: null,
      }] }),
      'gorev.olustur': () => ({ gorevId: 'g-1', kosuId: 'r-1', durum: 'kuyrukta' }),
      'gm.planla': () => plan,
      'gm.planOnayla': () => ({ ...plan, durum: 'suruyor', routerCagrisi: 0 }),
    });
    ofisIle(createElement(Gorevler), { kopru });
    fireEvent.click(screen.getByText('Kime görev verilsin?'));
    await screen.findByRole('option', { name: 'editor' });
    const kanitsiz = await screen.findByRole<HTMLOptionElement>('option', { name: /Kod.*Yoklama kaydı yok/ });
    expect(kanitsiz.disabled).toBe(true);
    const kime = screen.getByLabelText('Kime');
    expect((kime as HTMLSelectElement).selectedOptions[0]?.textContent).toBe('Genel müdür karar versin');
    fireEvent.change(kime, { target: { value: 'editor' } });
    fireEvent.change(screen.getByLabelText('Proje'), { target: { value: 'proje-1' } });
    fireEvent.change(screen.getByLabelText(/Görev metni/), { target: { value: 'Belgeyi değerlendir' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    await screen.findByText('Görev oluşturuldu.');
    expect(kopru.cagrilar).toContainEqual({
      method: 'gorev.olustur', params: { prompt: 'Belgeyi değerlendir', calisanId: 'editor', projeId: 'proje-1' },
    });
    expect(kopru.cagrilar.some((c) => c.method === 'gm.planla')).toBe(false);

    const yetenekSecimi = screen.getByLabelText('Yetenek');
    fireEvent.change(yetenekSecimi, { target: { value: 'repo_oku' } });
    const uyumsuz = await screen.findByRole<HTMLOptionElement>('option', { name: /editor.*Bu sağlayıcıda yetenek yok/ });
    expect(uyumsuz.disabled).toBe(true);
    fireEvent.change(yetenekSecimi, { target: { value: '' } });
    fireEvent.change(kime, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/Görev metni/), { target: { value: 'Bir plan hazırla' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    expect(await screen.findByText('İki işi sırayla yap.')).toBeTruthy();
    expect(screen.getByText('inceleyici')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Planı onayla' }));
    expect(await screen.findByText('Plan onaylandı.')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'gm.planOnayla', params: { gorevId: 'plan-1', onay: true } });
  });

  it('Hesaplar limitte kendiliğinden atamaz, yalnız elle yoklar ve kimlikle atar', async () => {
    const hesap = {
      ...GOZLEM, source: 'yokla' as const, hesapId: 'claude-ek1', hesapEtiketi: 'İş hesabı',
      saglayici: 'claude' as const, saglik: 'limitli' as const, limitBitis: ZAMAN + 1000, pencereler: [],
    };
    const kopru = sahteKopru({
      'sahne.yerlesim': kadro,
      'simdi.durum': () => simdi({ quotas: [hesap] }),
      'hesap.yokla': () => ({ hesaplar: [{
        hesapId: hesap.hesapId, saglayici: 'claude', saglik: 'limitli', pencereler: [], haftalik: 0.95,
        limitBitis: hesap.limitBitis, gozlemTs: ZAMAN, kaynak: 'yokla', ofisDurUstunde: true, tasarrufUstunde: true, not: null,
      }] }),
      'calisan.hesapAta': () => ({ calisanId: 'editor', hesapId: hesap.hesapId, saglayici: 'claude' }),
      'hesap.ekle': () => ({ hesapId: 'codex-ek1', saglayici: 'codex', durum: 'girisBekliyor' }),
      'hesap.kaldir': () => ({ hesapId: hesap.hesapId, mod: 'kayit', cikisYapildi: false, klasorSilindi: false }),
    });
    ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
    expect(await screen.findByText(/Limitli · Limit bitişi/)).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.yokla' || c.method === 'calisan.hesapAta')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Yokla' }));
    expect(await screen.findByText(/Ofis durdurma eşiği · Aşıldı/)).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'hesap.yokla', params: { hesapId: 'claude-ek1' } });

    fireEvent.change(screen.getByLabelText('Çalışan (zorunlu)'), { target: { value: 'editor' } });
    fireEvent.change(screen.getByLabelText('Hesap (zorunlu)'), { target: { value: hesap.hesapId } });
    fireEvent.click(screen.getByRole('button', { name: 'Hesabı ata' }));
    expect(await screen.findByText('editor için hesap atandı.')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'calisan.hesapAta', params: { calisanId: 'editor', hesapId: 'claude-ek1' } });

    fireEvent.change(screen.getByLabelText('Sağlayıcı'), { target: { value: 'codex' } });
    fireEvent.change(screen.getByLabelText(/Hesap etiketi/), { target: { value: 'Ek hesap' } });
    fireEvent.click(screen.getByRole('button', { name: 'Terminal’de giriş yap' }));
    expect(await screen.findByText(/Terminal açıldı/)).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'hesap.ekle', params: { saglayici: 'codex', etiket: 'Ek hesap' } });

    fireEvent.click(screen.getByRole('button', { name: 'Kaydı kaldır' }));
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.kaldir')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
    expect(await screen.findByText('Hesap kaydı kaldırıldı.')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'hesap.kaldir', params: { hesapId: 'claude-ek1', mod: 'kayit' } });
  });

  it('olaydan gelen GM plan adımlarını sırayla gösterir ve planı reddeder', async () => {
    const gorevId = 'gm-2';
    const kopru = sahteKopru({
      'gm.planOnayla': () => ({
        tur: 'gorev', gorevId, kaynak: 'router', durum: 'iptal', ozet: null, adimlar: [], routerCagrisi: 0,
      }),
    });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => {
      olaylar.ekle(olay('gorev.olustu', { gorevId, calisanId: 'editor', durum: 'plan_bekliyor' }));
      olaylar.ekle(olay('plan.hazir', { gorevId, adimlar: [{ calisanId: 'editor' }, { calisanId: 'inceleyici' }] }));
    });
    const kart = within(screen.getByRole('listitem', { name: /Genel müdür planı/ }));
    expect(kart.getAllByRole('listitem').map((a) => a.textContent)).toEqual(['editor', 'inceleyici']);
    fireEvent.click(kart.getByRole('button', { name: 'Planı reddet' }));
    expect(await kart.findByText('Plan reddedildi.')).toBeTruthy();
    expect(kopru.cagrilar).toEqual([{ method: 'gm.planOnayla', params: { gorevId, onay: false } }]);
  });

  it.each([true, false])('rutin telafisi için yalnız seçilen karar gönderilir (çalıştır=%s)', async (calistir) => {
    const rutinId = 'gunluk';
    const rutin = { rutinId, calisanId: 'editor', her: 'gun', saat: '10:00', etkin: true, telafi: 'sor', sonraki: ZAMAN + 1000 };
    const metot = calistir ? 'rutin.calistir' : 'rutin.atla';
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [{ ...rutin, bekleyenZaman: ZAMAN }] }),
      [metot]: () => ({ rutinId, zaman: ZAMAN, durum: calistir ? 'calisti' : 'atlandi' }),
    });
    const { olaylar } = ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/Telafi kararı bekliyor/)).toBeTruthy();
    // Haftalık özet kartı kendi sorgusunu yapar; burada yalnız rutin çağrıları denetlenir.
    const rutinCagrilari = () => kopru.cagrilar.filter((c) => c.method.startsWith('rutin.'));
    expect(rutinCagrilari()).toEqual([{ method: 'rutin.liste', params: {} }]);
    fireEvent.click(screen.getByRole('button', { name: calistir ? 'Çalıştır' : 'Atla' }));
    expect(await screen.findByText(calistir ? 'Telafi görevi oluşturuldu.' : 'Telafi atlandı.')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: metot, params: { rutinId, zaman: ZAMAN } });
    expect(screen.queryByRole('button', { name: 'Atla' })).toBeNull();
    act(() => olaylar.ekle(olay('rutin.tetik', { rutinId, calisanId: 'editor', zaman: ZAMAN + 1000, durum: 'atlandi', neden: 'ofis_dur' })));
    expect(await screen.findByText(/Atlandı · Ofis durdurma eşiği aşıldı/)).toBeTruthy();
  });
});
