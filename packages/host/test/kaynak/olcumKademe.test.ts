// Kaynak ölçüm ayrıştırma, kademe histerezisi ve bellek içi günlük halkası birim testleri.
import { describe, expect, it, vi } from 'vitest';
import {
  BASLANGIC_BELLEK_DURUMU,
  basincDuzeyiAyristir,
  BELLEK_KRITIK_CIKIS_MS,
  bellekKademesiGuncelle,
  DISK_HISTEREZIS_BAYT,
  DISK_KRITIK_ESIK_BAYT,
  DISK_UYARI_ESIK_BAYT,
  diskKademesiGuncelle,
  GIB,
  GUNLUK_AZAMI_KAYIT,
  GUNLUK_OMUR_MS,
  hamBellekKademesi,
  KaynakGunlugu,
  kaynakOlc,
  takasAyristir,
  type KomutCalistirici,
} from '../../src/kaynak/index.js';

describe('kaynak ölçüm ayrıştırma', () => {
  it('basincDuzeyiAyristir yalnız 1, 2 ve 4 değerlerini kabul eder', () => {
    expect(basincDuzeyiAyristir('1\n')).toBe(1);
    expect(basincDuzeyiAyristir('  2  ')).toBe(2);
    expect(basincDuzeyiAyristir('4')).toBe(4);
    for (const gecersiz of ['', '0', '3', '5', '-1', '1.5', 'hata']) {
      expect(basincDuzeyiAyristir(gecersiz), gecersiz).toBeNull();
    }
  });

  it('takasAyristir macOS vm.swapusage biçimini ve birimleri ayrıştırır', () => {
    const ornek = 'total = 3072.00M  used = 2076.50M  free = 995.50M  (encrypted)\n';
    expect(takasAyristir(ornek)).toEqual({
      toplamBayt: Math.round(3072 * 1024 * 1024),
      kullanilanBayt: Math.round(2076.5 * 1024 * 1024),
    });
    expect(takasAyristir('total = 4.00G  used = 512.00K  free = 3.99G')).toEqual({
      toplamBayt: 4 * 1024 ** 3,
      kullanilanBayt: 512 * 1024,
    });
    expect(takasAyristir('total = 0.00M  used = 0.00M  free = 0.00M  (encrypted)')).toEqual({
      toplamBayt: 0,
      kullanilanBayt: 0,
    });
    expect(takasAyristir('bozuk çıktı')).toBeNull();
    expect(takasAyristir('total = 100M')).toBeNull();
  });

  it('kaynakOlc hatalarda asla fırlatmaz, bilinmeyenleri null döner', async () => {
    // Tek sysctl çağrısı iki anahtarı birlikte okur (tur başına bir alt süreç).
    const komut = vi.fn<KomutCalistirici>(async () => '2\ntotal = 3072.00M  used = 2304.00M  free = 768.00M  (encrypted)\n');
    const sonuc = await kaynakOlc('/tmp', {
      platform: 'darwin',
      komut,
      statfs: async () => ({ bavail: 1000, bsize: 4096 }),
      rss: () => 50_000_000,
    });
    expect(komut).toHaveBeenCalledTimes(1);
    expect(komut.mock.calls[0]?.[1]).toEqual(['-n', 'kern.memorystatus_vm_pressure_level', 'vm.swapusage']);
    expect(sonuc).toEqual({
      basincDuzeyi: 2,
      takasKullanilanBayt: 2304 * 1024 * 1024,
      takasToplamBayt: 3072 * 1024 * 1024,
      bosBayt: 4_096_000,
      rssBayt: 50_000_000,
    });

    // Hata durumunda fırlatmaz; tüm okunamayanlar null.
    const hatali = await kaynakOlc('/yok', {
      platform: 'darwin',
      komut: async () => { throw new Error('zaman aşımı'); },
      statfs: async () => { throw new Error('ENOENT'); },
      rss: () => { throw new Error('hata'); },
    });
    expect(hatali).toEqual({
      basincDuzeyi: null,
      takasKullanilanBayt: null,
      takasToplamBayt: null,
      bosBayt: null,
      rssBayt: 0,
    });

    // Darwin dışında sysctl çağrılmaz.
    const linuxKomut = vi.fn(async () => '4');
    const linux = await kaynakOlc('/tmp', {
      platform: 'linux',
      komut: linuxKomut,
      statfs: async () => ({ bavail: 20, bsize: 1024 }),
      rss: () => 1024,
    });
    expect(linuxKomut).not.toHaveBeenCalled();
    expect(linux.basincDuzeyi).toBeNull();
    expect(linux.bosBayt).toBe(20_480);

    // Asılan statfs zaman aşımıyla null döner (izleyici son durumda donmaz).
    const asili = await kaynakOlc('/tmp', {
      platform: 'linux', zamanAsimiMs: 20, statfs: () => new Promise<never>(() => undefined), rss: () => 1,
    });
    expect(asili.bosBayt).toBeNull();
  });
});

describe('bellek ve disk kademe histerezisi', () => {
  it('ham bellek kademesi: düzey 4 kritik, düzey 2 veya takas >= %75 uyarı, yoksa normal', () => {
    expect(hamBellekKademesi({ basincDuzeyi: 4, takasKullanilanBayt: 0, takasToplamBayt: 100 })).toBe('kritik');
    expect(hamBellekKademesi({ basincDuzeyi: 2, takasKullanilanBayt: 0, takasToplamBayt: 100 })).toBe('uyari');
    expect(hamBellekKademesi({ basincDuzeyi: 1, takasKullanilanBayt: 75, takasToplamBayt: 100 })).toBe('uyari');
    expect(hamBellekKademesi({ basincDuzeyi: 1, takasKullanilanBayt: 74, takasToplamBayt: 100 })).toBe('normal');
    expect(hamBellekKademesi({ basincDuzeyi: null, takasKullanilanBayt: null, takasToplamBayt: null })).toBe('normal');
  });

  it('bellek kritikten çıkış için 60 sn kesintisiz kritik-dışı bekler', () => {
    const kritikGirdi = { basincDuzeyi: 4, takasKullanilanBayt: 0, takasToplamBayt: 100 };
    const uyariGirdi = { basincDuzeyi: 2, takasKullanilanBayt: 0, takasToplamBayt: 100 };
    const normalGirdi = { basincDuzeyi: 1, takasKullanilanBayt: 10, takasToplamBayt: 100 };

    let d = bellekKademesiGuncelle(BASLANGIC_BELLEK_DURUMU, kritikGirdi, 1_000);
    expect(d.kademe).toBe('kritik');

    // İlk kritik-dışı ölçüm sayacı başlatır, hâlâ kritik.
    d = bellekKademesiGuncelle(d, normalGirdi, 10_000);
    expect(d.kademe).toBe('kritik');
    expect(d.kritikDisiBaslangic).toBe(10_000);

    // 59.999 sn sonra hâlâ kritik.
    d = bellekKademesiGuncelle(d, normalGirdi, 10_000 + BELLEK_KRITIK_CIKIS_MS - 1);
    expect(d.kademe).toBe('kritik');

    // Arada tekrar kritik gelirse sayaç sıfırlanır.
    d = bellekKademesiGuncelle(d, kritikGirdi, 70_000);
    expect(d.kademe).toBe('kritik');
    expect(d.kritikDisiBaslangic).toBeNull();

    // Yeni kesintisiz 60 sn kritik-dışı: 60 sn dolunca ham kademeye (uyarı) iner.
    d = bellekKademesiGuncelle(d, uyariGirdi, 80_000);
    expect(d.kademe).toBe('kritik');
    d = bellekKademesiGuncelle(d, uyariGirdi, 80_000 + BELLEK_KRITIK_CIKIS_MS);
    expect(d.kademe).toBe('uyari');
    expect(d.kritikDisiBaslangic).toBeNull();
  });

  it('basınç okunamazsa (null) önceki bellek durumu aynen korunur; koruma kendiliğinden kalkmaz', () => {
    const bos = { basincDuzeyi: null, takasKullanilanBayt: null, takasToplamBayt: null };
    let d = bellekKademesiGuncelle(BASLANGIC_BELLEK_DURUMU, { basincDuzeyi: 4, takasKullanilanBayt: 0, takasToplamBayt: 100 }, 0);
    for (const t of [30_000, 60_000, 120_000, 600_000]) d = bellekKademesiGuncelle(d, bos, t);
    expect(d).toEqual({ kademe: 'kritik', kritikDisiBaslangic: null });
  });

  it('disk kademesi 5/10 GiB eşiklerini ve 1 GiB dönüş histerezisini uygular', () => {
    expect(diskKademesiGuncelle('normal', DISK_UYARI_ESIK_BAYT)).toBe('normal');
    expect(diskKademesiGuncelle('normal', DISK_UYARI_ESIK_BAYT - 1)).toBe('uyari');
    expect(diskKademesiGuncelle('normal', DISK_KRITIK_ESIK_BAYT - 1)).toBe('kritik');

    // Kritik → uyarı için ≥ 6 GiB, normal için ≥ 11 GiB.
    expect(diskKademesiGuncelle('kritik', DISK_KRITIK_ESIK_BAYT + DISK_HISTEREZIS_BAYT - 1)).toBe('kritik');
    expect(diskKademesiGuncelle('kritik', DISK_KRITIK_ESIK_BAYT + DISK_HISTEREZIS_BAYT)).toBe('uyari');
    expect(diskKademesiGuncelle('kritik', DISK_UYARI_ESIK_BAYT + DISK_HISTEREZIS_BAYT)).toBe('normal');

    // Uyarı → normal için ≥ 11 GiB; < 5 GiB tekrar kritik.
    expect(diskKademesiGuncelle('uyari', 10.5 * GIB)).toBe('uyari');
    expect(diskKademesiGuncelle('uyari', DISK_UYARI_ESIK_BAYT + DISK_HISTEREZIS_BAYT)).toBe('normal');
    expect(diskKademesiGuncelle('uyari', DISK_KRITIK_ESIK_BAYT - 1)).toBe('kritik');

    // Okunamayan (null) mevcut kademeyi korur.
    expect(diskKademesiGuncelle('normal', null)).toBe('normal');
    expect(diskKademesiGuncelle('kritik', null)).toBe('kritik');
  });
});

describe('KaynakGunlugu halkası', () => {
  it('en çok 500 kayıt tutar ve 2 saatten eski kayıtları budar', () => {
    const g = new KaynakGunlugu();
    const taban = Date.parse('2026-12-10T10:00:00.000Z');
    for (let i = 0; i < GUNLUK_AZAMI_KAYIT + 25; i += 1) {
      g.ekle('rss_ornek', taban + i * 1000, `${i} MiB`);
    }
    const liste = g.kayitlar(taban + (GUNLUK_AZAMI_KAYIT + 25) * 1000);
    expect(liste).toHaveLength(GUNLUK_AZAMI_KAYIT);
    expect(liste[0]?.ayrinti).toBe('25 MiB');
    expect(liste[GUNLUK_AZAMI_KAYIT - 1]?.ayrinti).toBe(`${GUNLUK_AZAMI_KAYIT + 24} MiB`);

    // 2 saat + 1 sn sonra eski kayıtlar düşer.
    const eskiSonrasi = taban + GUNLUK_OMUR_MS + 100_000;
    const kalan = g.kayitlar(eskiSonrasi);
    expect(kalan.every((k) => Date.parse(k.zaman) >= eskiSonrasi - GUNLUK_OMUR_MS)).toBe(true);
    expect(kalan.length).toBeLessThan(GUNLUK_AZAMI_KAYIT);
  });
});
