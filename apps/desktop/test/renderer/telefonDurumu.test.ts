// Telefon kartı saf mantığı: kart durumu türetimi, köprü etiketleri, biçimler, hata metinleri, hazırlık kalemi.
import { MOBIL_HATA_KODLARI, MOBIL_KOPRU_DURUMLARI, type MobilDurumSonucu } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { hazirlikKalemleri, telefonKalemi, type TakvimOzeti } from '../../src/renderer/sekmeler/baglantilar/baglantiDurumu.js';
import { MOBIL_HATA, TELEFON } from '../../src/renderer/sekmeler/baglantilar/metinler.js';
import {
  eslemeBaslatilabilirMi, KART_ETIKETI, kalanSure, kartIpucu, kisaAnahtar, KOPRU_TONU, kopruEtiketi, sasBicimi,
  telefonHataMetni, telefonKartDurumu,
} from '../../src/renderer/sekmeler/baglantilar/telefonDurumu.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => true }));

const MAC = `${'Zx9_'.repeat(10)}abc`;

const durum = (ek: Partial<MobilDurumSonucu> = {}): MobilDurumSonucu => ({
  etkin: true, roleUrl: 'https://cep.ornek.test', kopru: 'canli', macAnahtari: MAC, cihaz: null,
  bekleyenGiden: 0, sonBaglanti: null, ...ek,
});
const cihaz = (d: 'etkin' | 'iptal') => ({ kimlikKisa: 'Ab12Cd34', durum: d, eslendi: 1_700_000_000_000, pushVar: true });

describe('telefonKartDurumu', () => {
  it('kapalı: etkin değil, roleUrl yok ya da köprü kapalı', () => {
    expect(telefonKartDurumu(durum({ etkin: false }))).toBe('kapali');
    expect(telefonKartDurumu(durum({ roleUrl: null }))).toBe('kapali');
    expect(telefonKartDurumu(durum({ kopru: 'kapali' }))).toBe('kapali');
  });

  it('anahtar yok: Mac anahtarı null ya da köprü anahtar_yok', () => {
    expect(telefonKartDurumu(durum({ macAnahtari: null }))).toBe('anahtar_yok');
    expect(telefonKartDurumu(durum({ kopru: 'anahtar_yok' }))).toBe('anahtar_yok');
  });

  it('röle bekleniyor: bağlanıyor, doğrulanıyor, bekliyor', () => {
    for (const k of ['baglaniyor', 'dogrulaniyor', 'bekliyor'] as const) {
      expect(telefonKartDurumu(durum({ kopru: k, cihaz: cihaz('etkin') }))).toBe('role_bekleniyor');
    }
  });

  it('eşlenmemiş, eşli ve iptal (canlı ya da boşaltıyor)', () => {
    expect(telefonKartDurumu(durum())).toBe('eslenmemis');
    expect(telefonKartDurumu(durum({ kopru: 'bosaltiyor', cihaz: cihaz('etkin') }))).toBe('eslesik');
    expect(telefonKartDurumu(durum({ cihaz: cihaz('iptal') }))).toBe('iptal');
  });

  it('eşleme yalnız röle bağlıyken başlatılabilir; ipucu ve etiketler', () => {
    expect(eslemeBaslatilabilirMi('eslenmemis')).toBe(true);
    expect(eslemeBaslatilabilirMi('eslesik')).toBe(true);
    expect(eslemeBaslatilabilirMi('iptal')).toBe(true);
    expect(eslemeBaslatilabilirMi('role_bekleniyor')).toBe(false);
    expect(eslemeBaslatilabilirMi('anahtar_yok')).toBe(false);
    expect(eslemeBaslatilabilirMi('kapali')).toBe(false);
    expect(kartIpucu('kapali')).toContain('mobil.etkin: true ve roleUrl gerekli');
    expect(kartIpucu('eslesik')).toBeNull();
    expect(KART_ETIKETI.eslesik).toBe('Eşli');
  });
});

describe('köprü ve biçimler', () => {
  it('her köprü durumunun etiketi ve tonu var', () => {
    for (const k of MOBIL_KOPRU_DURUMLARI) {
      expect(kopruEtiketi(k).length).toBeGreaterThan(0);
      expect(KOPRU_TONU[k]).toBeTruthy();
    }
    expect(kopruEtiketi('canli')).toBe('Canlı');
    expect(KOPRU_TONU.canli).toBe('iyi');
  });

  it('anahtar kısaltma, SAS gruplama, kalan süre', () => {
    expect(kisaAnahtar(MAC)).toBe(`${MAC.slice(0, 8)}…${MAC.slice(-6)}`);
    expect(kisaAnahtar('kisa')).toBe('kisa');
    expect(sasBicimi('482915')).toBe('482 915');
    expect(sasBicimi('12')).toBe('12');
    expect(kalanSure(1_000 + 300_000, 1_000)).toBe('5:00');
    expect(kalanSure(1_000 + 61_500, 1_000)).toBe('1:02');
    expect(kalanSure(0, 5_000)).toBe('0:00');
  });
});

describe('telefonHataMetni', () => {
  it('MOBIL_HATA_KODLARI’nın hepsi Türkçe metne eşlenir; ham kod görünmez', () => {
    for (const kod of MOBIL_HATA_KODLARI) {
      const metin = telefonHataMetni({ kod, mesaj: `ham ${kod}` });
      expect(metin).toBe(MOBIL_HATA[kod]);
      expect(metin).not.toContain(kod);
    }
    expect(Object.keys(MOBIL_HATA).sort()).toEqual([...MOBIL_HATA_KODLARI].sort());
  });

  it('bilinmeyen kod host mesajına, Bağlantılar kodu ortak metne düşer', () => {
    expect(telefonHataMetni({ kod: 'bilinmeyen_x', mesaj: 'Host mesajı' })).toBe('Host mesajı');
    expect(telefonHataMetni({ kod: 'keychain_yazilamadi', mesaj: 'x' })).toBe(MOBIL_HATA.keychain_yazilamadi);
  });
});

describe('telefon hazırlık kalemi', () => {
  const telegram = {
    yapilandirma: 'etkin', bot: 'var', botAdi: null, sohbet: 'var', sohbetEtiketi: null,
    pin: 'var', dinleme: 'dinliyor', oturum: 'acik',
  } as const;
  const takvim: TakvimOzeti = { durum: 'kapali' };

  it('mobil kapalıysa ya da durum yoksa kalem yok', () => {
    expect(telefonKalemi(durum({ etkin: false }))).toBeNull();
    const ids = hazirlikKalemleri({ telegram, coolify: [] }, takvim).map((k) => k.id);
    expect(ids).not.toContain('telefon');
  });

  it('anahtar yok → eksik, anahtar adımı; eşli → bağlı; eşlenmemiş/iptal → eşle adımı', () => {
    const a = telefonKalemi(durum({ macAnahtari: null }));
    expect(a?.hal).toBe('eksik');
    expect(a?.adim).toEqual({ metin: 'Mac anahtarını hazırla', hedefId: 'baglanti-telefon-anahtar' });
    const b = telefonKalemi(durum({ cihaz: cihaz('etkin') }));
    expect(b).toMatchObject({ id: 'telefon', grup: 'mesajlasma', ad: 'Telefon eşli', hal: 'bagli', adim: null });
    const c = telefonKalemi(durum());
    expect(c?.ayrinti).toBe(TELEFON.cihazYok);
    expect(c?.adim?.hedefId).toBe('baglanti-telefon-esleme');
    expect(telefonKalemi(durum({ cihaz: cihaz('iptal') }))?.hal).toBe('eksik');
    const ids = hazirlikKalemleri({ telegram, coolify: [] }, takvim, durum()).map((k) => k.id);
    expect(ids).toContain('telefon');
  });
});
