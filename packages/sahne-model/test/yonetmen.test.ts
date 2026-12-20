import type { Olay } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { BALON_EN_AZ_MS, SahneModeli, SahneYonetmeni, ZIYARETCI_IDLERI } from '../src/index.js';
import type { YonetmenSecenekleri } from '../src/index.js';

const kosu = { provider: 'demo', accountId: 'demo', runId: 'r1', seq: 0, ts: 0 } as const;
const arac = (kind: string, ozet: string): Olay => ({ ...kosu, type: 'tool_use', phase: 'start', kind, ad: kind, ozet } as Olay);

function kur(s: YonetmenSecenekleri = {}): SahneYonetmeni {
  const m = new SahneModeli({ gmId: 'gm', calisanlar: ['seo'], projeler: [{ id: 'site', durum: 'aktif' }] });
  const y = new SahneYonetmeni(m, s);
  y.gonder({ type: 'adim.basladi', ts: 0, gorevId: 'g', runId: 'r1', calisanId: 'seo' } as Olay);
  return y;
}

describe('SahneYonetmeni (§12.6)', () => {
  it('başlangıçta herkes dinlenmede', () => {
    const y = kur();
    expect(y.karakter('gm')).toMatchObject({ durum: 'bosta', konum: 'masa', balon: null });
    // Ziyaretçi yuvaları (M7) boşken çizilmez.
    expect([...y.goruntu().keys()].sort()).toEqual(['gm', 'seo', 'site', ...ZIYARETCI_IDLERI]);
    for (const id of ZIYARETCI_IDLERI) expect(y.karakter(id)?.konum).toBe('gizli');
  });

  it('balon en az 1,2 sn görünür; sonraki olay bekler', () => {
    const y = kur();
    y.gonder(arac('read', 'CLAUDE.md'));
    expect(y.karakter('seo')?.balon).toBe('CLAUDE.md okuyor');
    y.ilerletSahne(300);
    y.gonder(arac('file_change', 'a.ts'));
    expect(y.karakter('seo')?.durum).toBe('okuyor');
    y.ilerletSahne(BALON_EN_AZ_MS - 300 - 1);
    expect(y.karakter('seo')?.durum).toBe('okuyor');
    y.ilerletSahne(1);
    expect(y.karakter('seo')).toMatchObject({ durum: 'yaziyor', balon: 'dosya yazıyor' });
  });

  it('hızlı ardışık olaylar birleşir: bekleyen yalnız sonuncusu', () => {
    const y = kur();
    y.gonder(arac('read', 'a.md'));
    y.gonder(arac('file_change', 'b'));
    y.gonder(arac('search', 'c'));
    y.gonder(arac('command', 'pnpm test'));
    expect(y.birlesenSayisi('seo')).toBe(2);
    y.ilerletSahne(BALON_EN_AZ_MS);
    expect(y.karakter('seo')).toMatchObject({ durum: 'komut', balon: 'pnpm test çalıştırıyor' });
  });

  it('bitti 3 sn sonra dinlenmeye döner; balon süresi dolar ama durum kalır', () => {
    const y = kur();
    y.gonder({ ...kosu, type: 'started' });
    y.ilerletSahne(2000);
    expect(y.karakter('seo')).toMatchObject({ durum: 'basladi', balon: null });
    y.gonder({ ...kosu, type: 'done', rapor: '' });
    expect(y.karakter('seo')).toMatchObject({ durum: 'bitti', balon: 'Rapor hazır' });
    y.ilerletSahne(2999);
    expect(y.karakter('seo')?.durum).toBe('bitti');
    y.ilerletSahne(1);
    expect(y.karakter('seo')).toMatchObject({ durum: 'bosta', balon: null });
  });

  it('teslim kapısı: GM yolu uzunsa hedefin çalışma görseli en geç 6 sn sonra başlar', () => {
    const y = kur({ yurumeSuresi: () => 10_000 });
    y.gonder({ type: 'plan.hazir', ts: 0, gorevId: 'g', hedefCalisanId: 'seo' } as Olay);
    expect(y.karakter('gm')).toMatchObject({ durum: 'dagitim', konum: 'yolda' });
    const yuru = y.efektleriAl().find((e) => e.efekt.tur === 'yuru');
    expect(yuru?.efekt).toMatchObject({ karakterId: 'gm', sureMs: 12_000, donus: true });
    y.gonder({ ...kosu, type: 'started' });
    y.gonder(arac('web_search', 'q'));
    y.ilerletSahne(5999);
    expect(y.karakter('seo')?.durum).toBe('bosta');
    y.ilerletSahne(1);
    expect(y.karakter('seo')).toMatchObject({ durum: 'ariyor', balon: 'internette arıyor' });
    y.ilerletSahne(6000);
    expect(y.karakter('gm')?.durum).toBe('bosta');
  });

  it('teslim kapısı: GM varınca hemen açılır', () => {
    const y = kur({ yurumeSuresi: () => 5000 });
    y.gonder({ type: 'plan.hazir', ts: 0, gorevId: 'g', hedefCalisanId: 'seo' } as Olay);
    y.gonder(arac('web_search', 'q'));
    y.ilerletSahne(2000);
    expect(y.karakter('seo')?.durum).toBe('bosta');
    y.gmVardi('seo');
    expect(y.karakter('seo')?.durum).toBe('ariyor');
  });

  it('hız çarpanı yalnız yönetmen saatine uygulanır (x8)', () => {
    const y = kur({ hizCarpani: 8 });
    y.ilerlet(150);
    expect(y.saat).toBe(1200);
    y.hizAyarla(1);
    y.ilerlet(150);
    expect(y.saat).toBe(1350);
    expect(() => y.hizAyarla(0)).toThrow();
    expect(() => y.ilerletSahne(-1)).toThrow();
  });

  it('taşınma: yürüyüş efekti ve varışta yeni yer', () => {
    const y = kur({ yurumeSuresi: () => 3000 });
    y.gonder({ type: 'proje.durum', ts: 0, projeId: 'site', oncekiDurum: 'aktif', durum: 'beklemede' } as Olay);
    expect(y.karakter('site')).toMatchObject({ durum: 'tasiniyor', konum: 'yolda', balon: 'Salona geçiyorum' });
    expect(y.efektleriAl().map((e) => e.efekt.tur)).toEqual(['yuru']);
    y.ilerletSahne(3000);
    expect(y.karakter('site')).toMatchObject({ durum: 'salonda', konum: 'kanepe' });
  });

  describe('geçmiş olay (canlı tur bulgu 21): durum kurulur, animasyon oynatılmaz', () => {
    it('plan.hazir geçmişse GM yürümez, balon ve teslim kapısı yok; hedef hemen çalışır', () => {
      const y = kur({ yurumeSuresi: () => 10_000 });
      y.efektleriAl();
      y.gonder({ type: 'plan.hazir', ts: 0, gorevId: 'g', hedefCalisanId: 'seo' } as Olay, true);
      expect(y.karakter('gm')).toMatchObject({ durum: 'bosta', konum: 'masa', balon: null });
      expect(y.efektleriAl().filter((e) => e.efekt.tur === 'yuru' && e.efekt.sureMs > 0)).toEqual([]);
      y.gonder({ ...kosu, type: 'started' }, true);
      y.gonder(arac('web_search', 'q'), true);
      // Teslim kapısı beklenmez; süren etkinliğin balonu durumun parçasıdır.
      expect(y.karakter('seo')).toMatchObject({ durum: 'ariyor', balon: 'internette arıyor' });
      expect(y.karakter('gm')?.balon).toBeNull();
    });

    it('proje taşınması geçmişse yürüyüş süresiz (yalnız yeniden yerleşim), son konum dinlenme', () => {
      const y = kur();
      y.efektleriAl();
      y.gonder({ type: 'proje.durum', ts: 0, projeId: 'site', oncekiDurum: 'aktif', durum: 'beklemede' } as Olay, true);
      expect(y.karakter('site')).toMatchObject({ durum: 'salonda', konum: 'kanepe', balon: null });
      const yuru = y.efektleriAl().filter((e) => e.efekt.tur === 'yuru');
      expect(yuru.map((e) => e.efekt)).toEqual([expect.objectContaining({ karakterId: 'site', sureMs: 0 })]);
    });

    it('kalıcı balon (onay bekliyor) geçmişte de kurulur; ışık izi ve artefakt efekti düşer', () => {
      const y = kur();
      y.efektleriAl();
      y.gonder({ ...kosu, type: 'waiting_permission', reqId: 'q', tur: 'deploy', ozet: 'x' } as Olay, true);
      expect(y.karakter('seo')).toMatchObject({ durum: 'onay_bekliyor', balon: 'Onay bekliyor: deploy' });
      y.gonder({ type: 'adim.devir', ts: 0, gorevId: 'g', calisanId: 'seo', hedefCalisanId: 'site' } as Olay, true);
      expect(y.efektleriAl().map((e) => e.efekt.tur)).not.toContain('isik-izi');
    });
  });
});
