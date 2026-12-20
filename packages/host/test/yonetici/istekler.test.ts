// Yönetici istek deposu ve içeriksiz günlük testleri: sınırlar, ömür, kayıt modu, redaksiyon ve dinleyici.
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { b64e, KIMLIK22_DESENI } from '@ofis/mobil-protokol';
import { YoneticiGunlugu } from '../../src/yonetici/gunluk.js';
import {
  YONETICI_ONAY_OMRU_MS, YONETICI_SAAT_MS, YoneticiHatasi, YoneticiIstekleri,
} from '../../src/yonetici/istekler.js';

const SAHTE_IMZA = b64e(new Uint8Array(64).fill(5));

function ornek(ek: Partial<{ komut: string; cwd: string; sureSn: number; isteyen: string; dogrulanmis: boolean }> = {}) {
  return {
    komut: ek.komut ?? 'id -u',
    cwd: ek.cwd ?? '/tmp',
    ...(ek.sureSn === undefined ? {} : { sureSn: ek.sureSn }),
    isteyen: ek.isteyen ?? 'bağımsız oturum',
    dogrulanmis: ek.dogrulanmis ?? false,
  };
}

describe('YoneticiIstekleri — temel yaşam döngüsü ve doğrulama', () => {
  it('22 karakter istekId, >=16 nonce, 120 sn bitisMs ve rozetler üretir', () => {
    const simdi = 1_700_000_000_000;
    const depo = new YoneticiIstekleri({ saat: () => simdi, zamanlayiciAcik: false });
    const k = depo.ekle(ornek({ komut: 'rm -rf /tmp/eski', isteyen: 'proje ornek terminali', dogrulanmis: true }));

    expect(k.istekId).toMatch(KIMLIK22_DESENI);
    expect(k.nonce.length).toBeGreaterThanOrEqual(16);
    expect(k.nonce).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(k.bitisMs).toBe(simdi + YONETICI_ONAY_OMRU_MS);
    expect(k.sureSn).toBe(120);
    expect(k.rozetler).toEqual(['kalici_silme']);
    expect(depo.bekleyenler()).toHaveLength(1);
  });

  it('geçersiz komut, yasak karakter, göreli cwd ve sınır dışı sureSn reddedilir', () => {
    const depo = new YoneticiIstekleri({ zamanlayiciAcik: false });
    const kotuler = [
      ornek({ komut: '' }),
      ornek({ komut: 'a'.repeat(4001) }),
      ornek({ komut: 'id\nwhoami' }),
      ornek({ komut: 'echo \u202Eabc' }),
      ornek({ cwd: 'goreli/yol' }),
      ornek({ cwd: '/tmp/\0gizli' }),
      ornek({ komut: 'echo\u00A0x' }),
      ornek({ komut: 'echo s\u0327' }),
      ornek({ cwd: '/tmp/\u2060x' }),
      ornek({ sureSn: 0 }),
      ornek({ sureSn: 901 }),
    ];
    for (const g of kotuler) {
      expect(() => depo.ekle(g)).toThrow(YoneticiHatasi);
      try { depo.ekle(g); } catch (h) { expect((h as YoneticiHatasi).kod).toBe('gecersiz_istek'); }
    }
  });
});

describe('YoneticiIstekleri — sınırlar, ömür ve kayıt modu', () => {
  it('en çok 3 bekleyen (4. yonetici_mesgul); reddedilince yer açılır', () => {
    const simdi = 10_000;
    const depo = new YoneticiIstekleri({ saat: () => simdi, zamanlayiciAcik: false });
    const a = depo.ekle(ornek());
    depo.ekle(ornek());
    depo.ekle(ornek());

    expect(() => depo.ekle(ornek())).toThrow(YoneticiHatasi);
    try { depo.ekle(ornek()); } catch (h) { expect((h as YoneticiHatasi).kod).toBe('yonetici_mesgul'); }

    expect(depo.karar(a.istekId, 'reddet').durum).toBe('tamam');
    expect(depo.bekleyenler()).toHaveLength(2);
    expect(depo.ekle(ornek()).durum).toBe('bekliyor');
  });

  it('saatte 20 istek kayan pencere (21. yonetici_sinir; 1 saat sonra açılır)', () => {
    let simdi = 1_000_000;
    const depo = new YoneticiIstekleri({ saat: () => simdi, zamanlayiciAcik: false });
    for (let i = 0; i < 20; i++) {
      const k = depo.ekle(ornek());
      depo.karar(k.istekId, 'reddet');
      simdi += 1000;
    }

    try {
      depo.ekle(ornek());
      expect.unreachable('21. istek reddedilmeli');
    } catch (h) {
      expect(h).toBeInstanceOf(YoneticiHatasi);
      expect((h as YoneticiHatasi).kod).toBe('yonetici_sinir');
    }

    simdi = 1_000_000 + YONETICI_SAAT_MS + 1;
    expect(depo.ekle(ornek()).durum).toBe('bekliyor');
  });

  it('120 sn dolunca suresi_doldu olur ve onay reddedilir', () => {
    let simdi = 50_000;
    const depo = new YoneticiIstekleri({ saat: () => simdi, zamanlayiciAcik: false });
    const k = depo.ekle(ornek());

    simdi += YONETICI_ONAY_OMRU_MS;
    expect(depo.bekleyenler()).toEqual([]);
    expect(depo.getir(k.istekId)?.durum).toBe('suresi_doldu');
    expect(depo.karar(k.istekId, 'onayla', SAHTE_IMZA)).toEqual({ durum: 'ret', kod: 'suresi_doldu' });
  });

  it('kayıt modunda ekle ve karar kayit_modu döndürür', () => {
    const kayitModu = { acik: false };
    const depo = new YoneticiIstekleri({ kayitModu, zamanlayiciAcik: false });
    const k = depo.ekle(ornek());

    kayitModu.acik = true;
    try {
      depo.ekle(ornek());
      expect.unreachable('kayıt modunda ekle reddedilmeli');
    } catch (h) {
      expect(h).toBeInstanceOf(YoneticiHatasi);
      expect((h as YoneticiHatasi).kod).toBe('kayit_modu');
    }
    expect(depo.karar(k.istekId, 'onayla', SAHTE_IMZA)).toEqual({ durum: 'ret', kod: 'kayit_modu' });
    expect(depo.karar(k.istekId, 'reddet')).toEqual({ durum: 'ret', kod: 'kayit_modu' });
  });
});

describe('YoneticiIstekleri — sonucYaz, redaksiyon, dinleyici ve içeriksiz günlük', () => {
  it('sonSatirlar son 20 satır, her biri <=500 ve sırlar redakte edilmiş olur', () => {
    const depo = new YoneticiIstekleri({ zamanlayiciAcik: false });
    const k = depo.ekle(ornek());
    expect(depo.karar(k.istekId, 'onayla', SAHTE_IMZA).durum).toBe('tamam');

    const satirlar = [
      ...Array.from({ length: 10 }, (_, i) => `eski-${i}`),
      ...Array.from({ length: 18 }, (_, i) => `satir-${i}`),
      'Authorization: Bearer gizliJeton1234567890',
      `uzun-${'x'.repeat(600)}`,
    ];
    const sonuc = depo.sonucYaz(k.istekId, { durum: 'tamam', cikisKodu: 0, cikti: `${satirlar.join('\n')}\n` });

    expect(sonuc).not.toBeNull();
    expect(sonuc?.sonSatirlar).toHaveLength(20);
    expect(sonuc?.sonSatirlar?.[0]).toBe('satir-0');
    expect(sonuc?.sonSatirlar?.[18]).toContain('[GİZLİ:authorization]');
    expect(sonuc?.sonSatirlar?.[18]).not.toContain('gizliJeton1234567890');
    expect(sonuc?.sonSatirlar?.[19]).toHaveLength(500);
  });

  it('değişiklik dinleyicisi ekle, karar, sonucYaz ve iptal anında çağrılır', () => {
    const depo = new YoneticiIstekleri({ zamanlayiciAcik: false });
    const dinle = vi.fn();
    const birak = depo.degisince(dinle);

    const k1 = depo.ekle(ornek());
    depo.karar(k1.istekId, 'onayla', SAHTE_IMZA);
    depo.sonucYaz(k1.istekId, { durum: 'tamam', cikisKodu: 0 });
    const k2 = depo.ekle(ornek());
    depo.iptal(k2.istekId);
    expect(dinle).toHaveBeenCalledTimes(5);

    birak();
    depo.ekle(ornek());
    expect(dinle).toHaveBeenCalledTimes(5);
  });

  it('içeriksiz günlük yalnız istekId, sha256 ilk 12 hex, sonuç ve süre yazar (ilk sözcük yok)', () => {
    let simdi = 10_000;
    const loglar: string[] = [];
    const gunluk = new YoneticiGunlugu({ saat: () => simdi, log: (s) => loglar.push(s) });
    const depo = new YoneticiIstekleri({ saat: () => simdi, gunluk, zamanlayiciAcik: false });

    const gizliKomut = '/usr/bin/curl -H "Authorization: Bearer cokGizliToken12345" https://ornek.test/gizli';
    const k = depo.ekle(ornek({ komut: gizliKomut }));
    simdi += 350;
    depo.karar(k.istekId, 'reddet');

    const kayit = gunluk.kayitlar()[0];
    const beklenenOzet = createHash('sha256').update(gizliKomut, 'utf8').digest('hex').slice(0, 12);
    expect(kayit).toMatchObject({
      istekId: k.istekId,
      komutOzeti: beklenenOzet,
      sonuc: 'reddedildi',
      sureMs: 350,
    });
    expect(kayit).not.toHaveProperty('ilkSozcuk');
    expect(loglar[0]).not.toContain('curl');
    expect(loglar).toHaveLength(1);
    expect(loglar[0]).not.toContain('cokGizliToken12345');
    expect(loglar[0]).not.toContain('ornek.test');
    expect(loglar[0]).toContain(beklenenOzet);
  });
});
