import type { Olay } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { SahneModeli } from '../src/index.js';
import type { KarakterIstegi, ModelCiktisi } from '../src/index.js';

const kosu = { provider: 'demo', accountId: 'demo', runId: 'r1', seq: 0, ts: 0 } as const;

function modelKur(kayitModu = false): SahneModeli {
  return new SahneModeli({
    gmId: 'gm',
    calisanlar: ['seo'],
    projeler: [
      { id: 'site', durum: 'aktif' }, { id: 'salon-p', durum: 'beklemede' },
      { id: 'kutu-p', durum: 'arsiv' }, { id: 'gecici-p', durum: 'gecici' },
    ],
    kayitModu,
    saatDilimi: 'Europe/Istanbul',
  });
}

function bagla(m: SahneModeli, calisanId: string, runId = 'r1'): void {
  m.uygula({ type: 'adim.basladi', ts: 0, gorevId: 'g', runId, calisanId } as Olay);
}

function karakter(c: ModelCiktisi[]): KarakterIstegi {
  const k = c.find((x): x is KarakterIstegi => x.tur === 'karakter');
  if (!k) throw new Error('karakter isteği yok');
  return k;
}

const arac = (kind: string, ad: string, ozet: string): Olay => ({ ...kosu, type: 'tool_use', phase: 'start', kind, ad, ozet } as Olay);

describe('SahneModeli — koşu olayları (§12.5, §12.7)', () => {
  it('bağlanmamış koşu olayı yok sayılır; usage çıktı üretmez', () => {
    const m = modelKur();
    expect(m.uygula({ ...kosu, type: 'started' })).toEqual([]);
    bagla(m, 'seo');
    expect(m.uygula({ ...kosu, type: 'usage', in: 1, out: 1 })).toEqual([]);
  });

  it.each([
    ['read', 'Read', '/x/CLAUDE.md', 'okuyor', 'CLAUDE.md okuyor'],
    ['read', 'Read', 'src/app/page.tsx', 'okuyor', 'page.tsx okuyor'],
    ['search', 'Grep', 'foo', 'okuyor', 'kodda arıyor'],
    ['web_search', 'web', 'q', 'ariyor', 'internette arıyor'],
    ['file_change', 'Edit', 'a.ts', 'yaziyor', 'dosya yazıyor'],
    ['command', 'Bash', 'pnpm build', 'komut', 'pnpm build çalıştırıyor'],
    ['mcp', 'mcp__coolify-ark__list', '', 'ariyor', 'coolify-ark kullanıyor'],
    ['subagent', 'Task', '', 'dusunuyor', 'yardımcı çağırıyor'],
  ])('tool_use.%s → %s / balon', (kind, ad, ozet, durum, balon) => {
    const m = modelKur();
    bagla(m, 'seo');
    const k = karakter(m.uygula(arac(kind, ad, ozet)));
    expect(k.gosterim).toMatchObject({ durum, balon, konum: 'masa', nokta: 'yesil' });
  });

  it('kayıt modunda dosya, komut, sunucu ve görev özeti gösterilmez', () => {
    const m = modelKur(true);
    const basla = m.uygula({ type: 'adim.basladi', ts: 0, gorevId: 'g', runId: 'r1', calisanId: 'seo', ozet: 'Müşteri X sitesi' } as Olay);
    expect(karakter(basla).gosterim.balon).toBe('Yeni görev');
    expect(karakter(m.uygula(arac('read', 'Read', 'gizli/musteri.md'))).gosterim.balon).toBe('dosya okuyor');
    expect(karakter(m.uygula(arac('command', 'Bash', 'curl musteri.example'))).gosterim.balon).toBe('komut çalıştırıyor');
    expect(karakter(m.uygula(arac('mcp', 'mcp__musteri__x', ''))).gosterim.balon).toBe('araç kullanıyor');
  });

  it('onay bekliyor → çözülünce önceki etkinliğe döner; limit saat dilimiyle', () => {
    const m = modelKur();
    bagla(m, 'seo');
    m.uygula(arac('file_change', 'Edit', 'a'));
    const bekle = karakter(m.uygula({ ...kosu, type: 'waiting_permission', reqId: 'q', tur: 'git.push', ozet: 'push' }));
    expect(bekle.gosterim).toMatchObject({ durum: 'onay_bekliyor', balon: 'Onay bekliyor: git push', nokta: 'turuncu', ekran: 'sari-cerceve' });
    expect(karakter(m.uygula({ ...kosu, type: 'permission_resolved', reqId: 'q', izin: true })).gosterim.durum).toBe('yaziyor');
    const limit = karakter(m.uygula({ ...kosu, type: 'rate_limit', status: 'rejected', window: '5h', resetsAt: Date.UTC(2026, 10, 22, 11, 30) }));
    expect(limit.gosterim).toMatchObject({ durum: 'limit', balon: 'Limit doldu · 14:30' });
    expect(m.uygula({ ...kosu, type: 'rate_limit', status: 'allowed_warning', window: '5h' })).toEqual([]);
  });

  it('done → 3 sn "Rapor hazır", sonra dinlenme; koşu bağı çözülür', () => {
    const m = modelKur();
    bagla(m, 'seo');
    const k = karakter(m.uygula({ ...kosu, type: 'done', rapor: 'x' }));
    expect(k).toMatchObject({ sureMs: 3000, gosterim: { durum: 'bitti', balon: 'Rapor hazır' }, sonra: { durum: 'bosta', konum: 'masa' } });
    expect(m.uygula({ ...kosu, type: 'reasoning', text: '' })).toEqual([]);
  });

  it('uzak izin yanıtını gösterirken önceki etkinliğe döner', () => {
    const m = modelKur();
    bagla(m, 'seo');
    m.uygula(arac('file_change', 'Edit', 'a'));
    m.uygula({ ...kosu, type: 'waiting_permission', reqId: 'q', tur: 'git.push', ozet: 'push' });
    const k = karakter(m.uygula({ ...kosu, type: 'permission_resolved', reqId: 'q', izin: false, uzak: true }));
    expect(k.gosterim).toMatchObject({ durum: 'yaziyor', balon: "claude.ai'de cevaplandı" });
  });

  it('salon ve arşiv projesinde koşu: salonda_calisiyor, ekran alttaki etkinlikten', () => {
    const m = modelKur();
    bagla(m, 'salon-p', 'r2');
    const k = karakter(m.uygula({ ...kosu, runId: 'r2', type: 'tool_use', phase: 'start', kind: 'file_change', ad: 'e', ozet: 'a' }));
    expect(k.gosterim).toMatchObject({ durum: 'salonda_calisiyor', etkinlik: 'yaziyor', ekran: 'parlak-turkuaz', konum: 'kanepe' });
    bagla(m, 'kutu-p', 'r3');
    const a = karakter(m.uygula({ ...kosu, runId: 'r3', type: 'started' }));
    expect(a.gosterim).toMatchObject({ durum: 'salonda_calisiyor', konum: 'okuma' });
    expect(karakter(m.uygula({ ...kosu, runId: 'r3', type: 'done', rapor: '' })).sonra).toMatchObject({ konum: 'gizli' });
    expect(m.dinlenme('salon-p')).toMatchObject({ durum: 'salonda', nokta: 'soluk-gri', konum: 'kanepe' });
  });

  it('hata ve kesinti', () => {
    const m = modelKur();
    bagla(m, 'seo');
    expect(karakter(m.uygula({ ...kosu, type: 'error', mesaj: 'x', kurtarilabilir: false })).gosterim).toMatchObject({ durum: 'hata', balon: 'Hata', nokta: 'kirmizi' });
    bagla(m, 'seo', 'r9');
    const k = karakter(m.uygula({ type: 'adim.hata', ts: 0, gorevId: 'g', calisanId: 'seo', neden: 'interrupted' } as Olay));
    expect(k.gosterim).toMatchObject({ durum: 'kesildi', balon: 'Yarım kaldı' });
  });
});

describe('SahneModeli — ofis olayları', () => {
  const efektler = (c: ModelCiktisi[]) => c.flatMap((x) => (x.tur === 'efekt' ? [x.efekt.tur] : []));
  const durum = (projeId: string, oncekiDurum: string, d: string): Olay => ({ type: 'proje.durum', ts: 0, projeId, oncekiDurum, durum: d } as Olay);

  it('plan.hazir: GM dağıtıma yürür, hedefe teslim isteği; adim.kuyrukta sıra no', () => {
    const m = modelKur();
    const c = m.uygula({ type: 'plan.hazir', ts: 0, gorevId: 'g', hedefCalisanId: 'seo' } as Olay);
    expect(karakter(c)).toMatchObject({ karakterId: 'gm', yuruyus: { tur: 'teslim', calisanId: 'seo' }, donus: true, gosterim: { durum: 'dagitim', balon: 'Yeni iş geldi!' } });
    expect(c).toContainEqual({ tur: 'teslim', gmId: 'gm', hedefId: 'seo' });
    const s = karakter(m.uygula({ type: 'adim.kuyrukta', ts: 0, gorevId: 'g', calisanId: 'seo', sira: 2 } as Olay));
    expect(s.gosterim).toMatchObject({ durum: 'kuyrukta', siraNo: 2, nokta: 'sari' });
  });

  it('plan.hazir kayıt modunda: dağıtım balonu nötr, gerçek ad yok (canlı tur bulgu 6)', () => {
    const m = modelKur(true);
    const yuruyen = m.uygula({ type: 'plan.hazir', ts: 0, gorevId: 'g', hedefCalisanId: 'seo' } as Olay);
    const yerinde = m.uygula({ type: 'plan.hazir', ts: 0, gorevId: 'g', hedefCalisanId: 'yok' } as Olay);
    for (const c of [yuruyen, yerinde]) {
      expect(karakter(c).gosterim).toMatchObject({ durum: 'dagitim', balon: 'Yeni iş!' });
      expect(JSON.stringify(c)).not.toContain('Kullanıcı');
    }
  });

  it('adim.devir: devir balonu ve ışık izi', () => {
    const m = modelKur();
    const c = m.uygula({ type: 'adim.devir', ts: 0, gorevId: 'g', calisanId: 'seo', hedefCalisanId: 'site' } as Olay);
    expect(karakter(c).gosterim).toMatchObject({ durum: 'devir', balon: 'Benim kısmım bitti, sıra sende' });
    expect(c).toContainEqual({ tur: 'efekt', efekt: { tur: 'isik-izi', kaynak: 'seo', hedef: 'site' } });
  });

  it('proje.durum: taşınma, pod kur/kaldır, arşive giriş/çıkış', () => {
    const m = modelKur();
    const salona = m.uygula(durum('site', 'aktif', 'beklemede'));
    expect(karakter(salona)).toMatchObject({ gosterim: { durum: 'tasiniyor', balon: 'Salona geçiyorum', konum: 'yolda' }, sonra: { durum: 'salonda' } });
    expect(efektler(m.uygula(durum('salon-p', 'beklemede', 'gecici')))).toEqual(['pod-kur']);
    const arsive = m.uygula(durum('gecici-p', 'gecici', 'arsiv'));
    expect(karakter(arsive).gosterim).toMatchObject({ durum: 'arsive_giris', balon: 'Arşive kaldırıldı' });
    expect(efektler(arsive)).toEqual(['kutu-belir', 'pod-kaldir']);
    const cikis = m.uygula(durum('kutu-p', 'arsiv', 'aktif'));
    expect(karakter(cikis)).toMatchObject({ gosterim: { durum: 'arsivden_cikis', balon: 'Geri döndüm' }, sonra: { konum: 'masa' } });
    expect(efektler(cikis)).toEqual(['kutu-son']);
    expect(m.proje('kutu-p')?.yasam).toBe('aktif');
    expect(m.uygula(durum('kutu-p', 'aktif', 'aktif'))).toEqual([]);
    expect(m.uygula(durum('yok', 'aktif', 'arsiv'))).toEqual([]);
  });

  it('calistir.durum ve proje.ipucu', () => {
    const m = modelKur();
    const ac = m.uygula({ type: 'calistir.durum', ts: 0, projeId: 'kutu-p', durum: 'hazir', port: 4310 } as Olay);
    expect(ac).toEqual([{ tur: 'efekt', efekt: { tur: 'uygulama', projeId: 'kutu-p', port: 4310 } }]);
    m.uygula({ type: 'calistir.durum', ts: 0, projeId: 'kutu-p', durum: 'durdu', port: 4310 } as Olay);
    expect(m.proje('kutu-p')?.uygulamaPort).toBeNull();
    m.uygula({ type: 'proje.ipucu', ts: 0, projeId: 'site', kural: 'salona' } as Olay);
    expect(m.proje('site')?.ipucu).toMatch(/salona geçeyim mi/);
    // gecici_bitti hedefleri kanıta göre daralır; balon arşiv gibi seçenek vaat etmez.
    m.uygula({ type: 'proje.ipucu', ts: 0, projeId: 'gecici-p', kural: 'gecici_bitti' } as Olay);
    expect(m.proje('gecici-p')?.ipucu).toBe('Geçici süre doldu — iş bitti mi?');
  });

  it('kayıt modunda ozel ve finans görev/koşu olayları karakteri çalışıyor göstermez', () => {
    const m = modelKur(true);
    expect(m.uygula({ type: 'gorev.basladi', ts: 0, gorevId: 'g-ozel', calisanId: 'seo', sensitivity: 'ozel' } as Olay)).toEqual([]);
    expect(m.uygula({ type: 'adim.basladi', ts: 1, gorevId: 'g-ozel', adimId: 'a-ozel', runId: 'r-ozel', calisanId: 'seo', ozet: 'İlaç' } as Olay)).toEqual([]);
    expect(m.uygula({ ...kosu, runId: 'r-ozel', type: 'started' })).toEqual([]);
    expect(m.uygula({ ...kosu, runId: 'r-ozel', type: 'tool_use', phase: 'start', kind: 'read', ad: 'Read', ozet: 'gizli' } as Olay)).toEqual([]);
    expect(m.uygula({ type: 'adim.kuyrukta', ts: 2, gorevId: 'g-fin', runId: 'r-fin', calisanId: 'site', sensitivity: 'finans', sira: 1 } as Olay)).toEqual([]);
    expect(m.uygula({ ...kosu, runId: 'r-fin', type: 'started' })).toEqual([]);
    // Aynı modelde normal `is` görevi çalışır.
    const isAdim = m.uygula({ type: 'adim.basladi', ts: 3, gorevId: 'g-is', runId: 'r-is', calisanId: 'seo', sensitivity: 'is', ozet: 'iş' } as Olay);
    expect(karakter(isAdim).gosterim.durum).toBe('basladi');
  });

  it('calisiyor anlığıyla kurulan karakterler başlangıçta çalışıyor görünür ve adim.bitti ile dinlenmeye döner', () => {
    const m = new SahneModeli({
      gmId: 'gm', calisanlar: ['seo'], projeler: [{ id: 'site', durum: 'aktif' }], calisiyor: ['seo', 'yok'],
    });
    expect(m.baslangic('seo')).toMatchObject({ durum: 'dusunuyor', konum: 'masa', nokta: 'yesil' });
    expect(m.baslangic('site')).toMatchObject({ durum: 'bosta', konum: 'masa' });
    const bit = m.uygula({ type: 'adim.bitti', ts: 5, gorevId: 'g', calisanId: 'seo' } as Olay);
    expect(karakter(bit)).toMatchObject({ gosterim: { durum: 'bitti' }, sonra: { durum: 'bosta', konum: 'masa' } });
  });
});
