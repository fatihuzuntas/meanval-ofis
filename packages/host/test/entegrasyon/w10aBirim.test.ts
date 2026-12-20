// W10a (D9 son inceleme) birim testleri: serbest kimliklerin opak takma adı (Şu An, Hesaplar, Rutinler,
// MCP), hijyen uyarı yolu, tekil sözlük takma adı + ters eşleme, takvim satır sınıfı, Google kaynak
// türlerinin bağımsız eşitlenmesi, abonelik bölümünün yokluğu ve not Mac göndericisi.
import { OfisYamlSemasi, type HijyenRaporu, type SimdiDurumSonucu, type TakvimListeSonucu } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { rutinKayitGorunumu } from '../../src/baslat/hesapRutin.js';
import { calisiyor } from '../../src/baslat/sahne.js';
import { dbAc } from '../../src/db.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { abonelikKasasi, ozelVadeIzniKur, vadeRpcKaynagi, type KasaTutucu } from '../../src/baslat/kisisel.js';
import { notMacGondericisi } from '../../src/baslat/kisiselMk.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { sozlukOlustur } from '../../src/cikis/sozluk.js';
import { parametreleriCoz } from '../../src/cikis/tersEsleme.js';
import { GoogleHatasi } from '../../src/google/oauth.js';
import type { Kasa } from '../../src/kisisel/kasa.js';
import { takvimDeposuKur } from '../../src/kisisel/takvim/depo.js';
import { googleKaynaklariEsitle } from '../../src/kisisel/takvim/googleKaynak.js';
import { takvimKayitGorunumu } from '../../src/kisisel/takvim/gorunum.js';
import { hijyenKayitGorunumu } from '../../src/ortamlar/coolify/rpc.js';
import { simdiKayitGorunumu } from '../../src/simdi/rpc.js';
import { kasaErisimiKur } from '../kisisel/takvim/kurulum.js';

const yaml = (ek: Record<string, unknown> = {}) => OfisYamlSemasi.parse({
  surum: 4, ofis: { ad: 'T' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } }, ...ek,
});

describe('serbest kimliklerin opak takma adı (W10a genel kuralı)', () => {
  const mod = () => new KayitModu({ takmaAdlar: () => ({ 'kuzey-insaat': 'Proje 1' }) });

  it('aynı kimlik kararlı aynı ada iner; sözlük anahtarı ham kalır (çıkışta sunum çevirir)', () => {
    const m = mod();
    expect(m.opakAd('hesap', 'musteri-x-hesabi')).toBe('hesap-1');
    expect(m.opakAd('hesap', 'diger')).toBe('hesap-2');
    expect(m.opakAd('hesap', 'musteri-x-hesabi')).toBe('hesap-1');
    expect(m.opakAd('rutin', 'musteri-x-raporu')).toBe('rutin-1');
    expect(m.opakAd('calisan', 'kuzey-insaat')).toBe('kuzey-insaat');
    // Sözlük yoksa da opak (fail-closed).
    expect(new KayitModu().opakAd('calisan', 'kuzey-insaat')).toBe('calisan-1');
  });

  it('D9 simdi/rpc.ts:18: Şu An ve Hesaplar aynı hesabı aynı opak kimlikle görür', () => {
    const m = mod();
    const kayit = { acik: () => true, etkin: () => yaml(), opakAd: m.opakAd.bind(m) };
    const s = {
      observedAt: 1, eventCursor: 0, applications: [], deployments: [], bekleyenOnay: 0, kurumKullanimi: [],
      employees: [{ calisanId: 'musteri-x-botu', hesapId: 'musteri-x-hesabi', hesapEtiketi: 'X' }],
      sessions: [{ cwd: '/Users/f/musteri-x', hesapId: 'musteri-x-hesabi' }],
      quotas: [{ hesapId: 'musteri-x-hesabi', hesapEtiketi: 'X' }],
    } as unknown as SimdiDurumSonucu;
    const g = simdiKayitGorunumu(s, kayit);
    expect(JSON.stringify(g)).not.toMatch(/musteri/);
    expect(g.employees[0]).toMatchObject({ calisanId: 'calisan-1', hesapId: 'hesap-1', hesapEtiketi: null });
    expect(g.sessions[0]).toMatchObject({ hesapId: 'hesap-1', cwd: null });
    expect(g.quotas[0]?.hesapId).toBe('hesap-1');
  });

  it('D9 Rutinler.tsx:90: rutin, çalışan ve proje kimliği hostta opaklaşır', () => {
    const m = mod();
    const l = rutinKayitGorunumu({ rutinler: [{
      rutinId: 'musteri-x-haftalik', calisanId: 'musteri-x-botu', her: 'hafta', saat: '09:00', etkin: true, telafi: 'sor',
      sonraki: null, bekleyenZaman: null, projeId: 'musteri-x-projesi',
    }] }, (t, g) => m.opakAd(t, g));
    expect(l.rutinler[0]).toMatchObject({ rutinId: 'rutin-1', calisanId: 'calisan-1', projeId: 'proje-1' });
    expect(JSON.stringify(l)).not.toMatch(/musteri/);
  });

  it('rutin kayıt görünümü kabul ölçütünü (serbest metin) tamamen çıkarır', () => {
    const m = mod();
    const l = rutinKayitGorunumu({ rutinler: [{
      rutinId: 'a', calisanId: 'b', her: 'gun', saat: '09:00', etkin: true, telafi: 'sor',
      sonraki: null, bekleyenZaman: null, kabulOlcutu: 'ZZ-DENEME-OLCUT-77',
    }] }, (t, g) => m.opakAd(t, g));
    expect(l.rutinler[0]).not.toHaveProperty('kabulOlcutu');
    expect(JSON.stringify(l)).not.toContain('ZZ-DENEME');
  });

  it('D9 coolify/rpc.ts:21: MCP adı opaklaşır, uyarının yolu ve satırı düşer', () => {
    const h: HijyenRaporu = {
      observedAt: 1, stale: false, source: 'yerel_dosya',
      mcp: [{ saglayici: 'claude', ad: 'musteri-x-crm', tur: 'stdio' }],
      uyarilar: [{ tur: 'duz_metin_sir', yol: '/Users/f/musteri-x/.mcp.json', satir: 3, hesapId: 'musteri-x-hesabi', projeId: null, oneri: 'Sırrı Keychain’e taşıyın' }],
    } as HijyenRaporu;
    const g = hijyenKayitGorunumu(h, { acik: () => true, etkin: () => null });
    expect(JSON.stringify(g)).not.toMatch(/musteri/);
    expect(g.mcp[0]?.ad).toBe('mcp-1');
    expect(g.uyarilar[0]).toMatchObject({ yol: null, satir: null, hesapId: 'hesap-1' });
  });
});

describe('D9 tersEsleme.ts:21: takma ad varlık başına tekildir', () => {
  it('elle "Proje 1" adı verilen proje ile otomatik ad çakışmaz; ters eşleme doğru projeye çözülür', () => {
    const veri = yaml({ projeler: {
      ilk: { kurum: 'meanval', durum: 'aktif' },
      elle: { kurum: 'meanval', durum: 'aktif', takmaAd: 'Proje 1' },
    } });
    const sozluk = sozlukOlustur(veri);
    expect(sozluk['elle']).toBe('Proje 1');
    expect(sozluk['ilk']).toBe('Proje 2');
    const mod = new KayitModu({ takmaAdlar: () => sozluk, baslangicAcik: true });
    expect(parametreleriCoz('proje.durumDegistir', { projeId: 'Proje 1', durum: 'aktif' }, mod)).toEqual({ projeId: 'elle', durum: 'aktif' });
    expect(parametreleriCoz('proje.durumDegistir', { projeId: 'Proje 2', durum: 'aktif' }, mod)).toEqual({ projeId: 'ilk', durum: 'aktif' });
  });

  it('aynı elle yazılmış takma ad ikinci varlıkta ekle ayrışır', () => {
    const sozluk = sozlukOlustur(yaml({ projeler: {
      a: { kurum: 'meanval', durum: 'aktif', takmaAd: 'Vitrin' },
      b: { kurum: 'meanval', durum: 'aktif', takmaAd: 'Vitrin' },
    } }));
    expect([sozluk['a'], sozluk['b']]).toEqual(['Vitrin', 'Vitrin (2)']);
    expect(sozluk['Meanval']).toBe('Kurum 1');
    expect(sozluk['T']).toBe('Ofis');
  });
});

describe('D9 gorunum.ts:85: takvim satırının tamamı sınıflanır', () => {
  it('kayıt modunda `is` dışı kaynağın olay ve görevi (zaman, kaynak kimliği) dönmez', () => {
    const metin = (deger: string) => ({ sinif: 'saglik' as const, deger });
    const s = {
      kaynaklar: [{ id: 'k-saglik', tur: 'google', icerik: 'takvim', sinif: 'saglik', telegramGorunumu: 'sayi', mantiksalId: null,
        durum: 'tamam', sonBasari: 1, kullaniliyor: true, ad: metin('Doktor') }],
      olaylar: [{ kaynakId: 'k-saglik', baslangic: 10, bitis: 20, tumGun: false, baslangicGun: null, bitisGun: null, rozet: 'google', baslik: metin('Randevu') }],
      gorevler: [{ kaynakId: 'k-saglik', vadeGun: '2026-11-23', vadeAni: null, rozet: 'google', baslik: metin('İlaç al') }],
      eski: false, sonYenileme: 1, mac: null, google: { istemci: 'hazir', akis: 'yok', baglantilar: [] },
    } as unknown as TakvimListeSonucu;
    const g = takvimKayitGorunumu(s);
    expect(g.olaylar).toEqual([]);
    expect(g.gorevler).toEqual([]);
    expect(g.kaynaklar).toEqual([]);
    expect(g.google).toEqual(s.google);
  });
});

describe('D9 googleKaynak.ts:104: takvim ve görev listeleri bağımsız eşitlenir', () => {
  const kur = () => {
    const erisim = kasaErisimiKur(':memory:');
    const depo = takvimDeposuKur(() => erisim);
    return { erisim, depo };
  };

  it('yalnız takvim izni (Tasks 403): takvimler eklenir, var olan görev kaynağı silinmez', async () => {
    const { erisim, depo } = kur();
    try {
      depo.baglantiEkle('b1', 1);
      const eskiGorev = depo.kaynakBulVeyaEkle({ tur: 'google', icerik: 'gorev', baglantiId: 'b1', varsayilanGorunum: 'sayi',
        veri: { harici: 'l1', ad: 'Liste', hesap: 'h' } });
      const api = {
        takvimler: vi.fn(async () => [{ id: 't1', ad: 'Takvim', birincil: true }]),
        gorevListeleri: vi.fn(async () => { throw new GoogleHatasi('yanit'); }),
      };
      await googleKaynaklariEsitle({ api: api as never, depo, simdi: 1, ufukGun: 7 }, 'b1', 'sayi');
      const kaynaklar = depo.kaynaklar();
      expect(kaynaklar.map((k) => [k.icerik, k.veri.harici]).sort()).toEqual([['gorev', 'l1'], ['takvim', 't1']]);
      expect(kaynaklar.some((k) => k.id === eskiGorev.id)).toBe(true);
    } finally {
      erisim.db.kapat();
    }
  });

  it('yeniden bağlanma hatası ve iki türün birden başarısızlığı fırlatılır', async () => {
    const { erisim, depo } = kur();
    try {
      depo.baglantiEkle('b1', 1);
      const hata = (kod: 'yeniden_baglan' | 'ag') => async () => { throw new GoogleHatasi(kod); };
      const b = (takvimler: () => Promise<unknown>, gorevListeleri: () => Promise<unknown>) =>
        ({ api: { takvimler, gorevListeleri } as never, depo, simdi: 1, ufukGun: 7 });
      await expect(googleKaynaklariEsitle(b(async () => [], hata('yeniden_baglan')), 'b1', 'sayi')).rejects.toMatchObject({ kod: 'yeniden_baglan' });
      await expect(googleKaynaklariEsitle(b(hata('ag'), hata('ag')), 'b1', 'sayi')).rejects.toMatchObject({ kod: 'ag' });
    } finally {
      erisim.db.kapat();
    }
  });
});

describe('D9 kisisel.ts:84: abonelik yalnız `etkin: true` iken açık', () => {
  it('bölüm YAML\'dan kaldırılınca okuma, yazma ve bildirim izni kapanır', () => {
    const fatura = { id: 'f1', active: true, olayDurumu: 'bekliyor' };
    const depo = { faturalar: () => [fatura], baglar: () => [], donemleriYaz: () => undefined };
    const kasa = { durum: 'acik', abonelik: () => depo } as unknown as Kasa;
    const t = { al: () => kasa, vekil: kasa, denetle: () => undefined, kapat: () => undefined } as KasaTutucu;
    let veri: ReturnType<typeof yaml> | null = yaml({ abonelik: { etkin: true } });
    const etkin = () => veri;
    expect(ozelVadeIzniKur(t, etkin)('f1')).toBe(true);
    veri = yaml({ kisisel: { notlar: { etkin: true } } });
    expect(vadeRpcKaynagi(t, etkin).faturalar()).toEqual([]);
    expect(ozelVadeIzniKur(t, etkin)('f1')).toBe(false);
    expect(abonelikKasasi(t, etkin).durum).toBe('kapali');
    veri = null;
    expect(ozelVadeIzniKur(t, etkin)('f1')).toBe(false);
  });
});

describe('D9 kisiselMk.ts:99: not bildirimi gerçek Mac kanalına gider', () => {
  it('nötr `hatirlatma` yükü; metin yalnız ad alanında (MacKanali ad kapısından geçer)', () => {
    const gonder = vi.fn(() => 'iletildi' as const);
    const sonuc = notMacGondericisi({ gonder })({ outboxId: 'not:abc', metin: '  Not\nbaşlığı ' }, 99);
    expect(sonuc).toBe('iletildi');
    expect(gonder).toHaveBeenCalledWith({ outboxId: 'not:abc', tur: 'hatirlatma', ad: 'Not başlığı', eylemler: [] }, 99);
  });
});

describe('D9 sahneGirdisi.ts:52 (host yarısı): sahnenin çalışan listesi görev hassasiyetine göre süzülür', () => {
  it('kayıt modunda özel görevi koşan çalışan "çalışıyor" görünmez', () => {
    const db = dbAc(':memory:');
    try {
      cekirdek001.uygula(db);
      for (const [id, sinif, calisan] of [['g-is', 'is', 'yazar'], ['g-ozel', 'ozel', 'asistan']] as const) {
        db.run("INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES (?, 1, 'kullanici', 'p', ?, 'suruyor', ?)", id, calisan, sinif);
        db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES (?, ?, 0, ?, '', 'calisiyor')", `s-${id}`, id, calisan);
        db.run("INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status) VALUES (?, ?, 1, 'claude', 'h', '/x', 'x', 'calisiyor')", `r-${id}`, `s-${id}`);
      }
      expect(calisiyor(db)).toEqual(['asistan', 'yazar']);
      expect(calisiyor(db, true)).toEqual(['yazar']);
    } finally {
      db.kapat();
    }
  });
});
