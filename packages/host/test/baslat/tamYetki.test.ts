// baglantilarKur: 8 metot yalnız `ui` rolüyle kaydolur; kayıt modu açılınca süren eşleme host'ta kapanır;
// kapat sonrası mod değişimi servisi tetiklemez. Ağsız: sahte sunucu, bellek sır yazıcısı.
import { describe, expect, it, vi } from 'vitest';
import { BAGLANTI_METOTLARI } from '@ofis/contracts';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import type { HatirlatmaKatmani } from '../../src/baslat/kisisel.js';
import { baglantilarKur } from '../../src/baslat/tamYetki.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { MetotSecenekleri } from '../../src/ipc/tipler.js';
import { TelegramOturumu } from '../../src/telegram/oturum.js';
import { testDb } from '../orkestrasyon/yardimci.js';

function kur() {
  const kayitli = new Map<string, MetotSecenekleri | undefined>();
  const sunucu = { metotKaydet: (ad: string, _i: unknown, s?: MetotSecenekleri) => { kayitli.set(ad, s); } };
  const kayitModu = new KayitModu();
  const db = testDb();
  const hatirlatma = {
    gelenDuraklat: async () => async () => undefined,
    telegramDinleme: () => ({ dinleme: 'kapali' as const }),
  };
  const sonuc = baglantilarKur({
    sunucu: sunucu as unknown as IpcSunucusu, db, yollar: { veri: '/yok', gelistirme: true } as never,
    dikis: { sirYazici: new BellekSirYazici() }, kayitModu, etkin: () => null, sirOku: () => null,
    ag: new FetchSarmal({ fetchFn: async () => { throw new Error('ağ yok'); } }),
    hatirlatma: hatirlatma as unknown as HatirlatmaKatmani,
    oturum: new TelegramOturumu({ db, pinOzetiOku: () => null }), degisti: () => undefined, log: () => undefined,
  });
  return { kayitli, kayitModu, sonuc };
}

describe('baglantilarKur', () => {
  it('8 metodun hepsi yalnız ui rolüyle ve sonuç sözleşmesiyle kaydolur', () => {
    const { kayitli } = kur();
    expect([...kayitli.keys()].sort()).toEqual([...BAGLANTI_METOTLARI].sort());
    for (const s of kayitli.values()) {
      expect(s?.roller).toEqual(['ui']);
      expect(s?.sonuc).toBeDefined();
    }
  });

  it('kayıt modu açılınca süren eşleme kapatılır; kapat sonrası mod değişimi servise dokunmaz', async () => {
    const { kayitModu, sonuc } = kur();
    const kapat = vi.spyOn(sonuc.servis, 'kapat');
    kayitModu.ayarla(false);
    expect(kapat).not.toHaveBeenCalled();
    kayitModu.ayarla(true);
    expect(kapat).toHaveBeenCalledTimes(1);
    kayitModu.ayarla(false);
    await sonuc.kapat();
    expect(kapat).toHaveBeenCalledTimes(2);
    kayitModu.ayarla(true);
    expect(kapat).toHaveBeenCalledTimes(2);
  });
});
