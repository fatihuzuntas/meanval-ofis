// Bulgu 14: eski biçimli (tüm telegram bloğu özetiyle yazılmış) kabul ilk doğrulamada daraltılmış
// özete kalıcı bağlanır; sonradan bildirimle ilgisiz alan (gunlukOzet) değişince kabul düşmez.
import { describe, expect, it } from 'vitest';
import type { OfisYaml } from '@ofis/contracts';
import { uretimPolitikaKaynagi } from '../../src/baslat/bildirim.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { aliciOzeti, OutboxPolitikasi } from '../../src/outbox/politika.js';
import { AN, m5Ayar, m5Db } from '../simdi/kurulum.js';

const telegram = (ek: Record<string, unknown> = {}) => m5Ayar({
  telegram: { etkin: true, sir: 'ofis.telegram.bot', sohbetSir: 'ofis.telegram.sohbet', olaylar: ['payment_due'], gunlukOzet: '08:00', ...ek },
});

/** Güncellemeden önceki sürüm: kabul tüm bloğun özetini yazar. */
function eskiKabulYaz(db: ReturnType<typeof m5Db>, yazici: OlayYazici, veri: OfisYaml): void {
  const eskiOzet = uretimPolitikaKaynagi(() => veri, () => true)('telegram')?.uyumluHashler?.[0];
  if (eskiOzet === undefined) throw new Error('eski özet yok');
  new OutboxPolitikasi(db, () => ({ configHash: eskiOzet, olaylar: ['payment_due'] })).kabulEt(yazici, {
    channel: 'telegram', configHash: eskiOzet, aliciHash: aliciOzeti('telegram', '123456'), olaylar: ['payment_due'], simdi: AN,
  });
}

describe('eski biçimli Telegram politika kabulü', () => {
  it('ilk doğrulamada daraltılmış özete bağlanır; gunlukOzet değişince ve yeniden açılışta geçerli kalır', () => {
    const db = m5Db();
    const yazici = new OlayYazici(db);
    try {
      let veri = telegram();
      eskiKabulYaz(db, yazici, veri);
      const kaynak = uretimPolitikaKaynagi(() => veri, () => true);
      const politika = new OutboxPolitikasi(db, kaynak);
      const ilk = politika.izin('telegram', 'payment_due');
      expect(ilk).not.toBeNull();

      veri = telegram({ gunlukOzet: '07:30' });
      expect(politika.izin('telegram', 'payment_due')).toEqual(ilk);
      // Bağ kalıcı: yeni örnek (host yeniden açıldı) aynı kabulü görür.
      expect(new OutboxPolitikasi(db, kaynak).izin('telegram', 'payment_due')).toEqual(ilk);

      // Bildirim alanı gerçekten değişirse kabul düşer.
      veri = telegram({ gunlukOzet: '07:30', sohbetSir: 'ofis.telegram.baska' });
      expect(politika.izin('telegram', 'payment_due')).toBeNull();
    } finally {
      yazici.kapat();
      db.kapat();
    }
  });

  it('doğrulanmamış eski kabul, blok değiştikten sonra bağlanmaz (geçiş yalnız eşleşen özetle)', () => {
    const db = m5Db();
    const yazici = new OlayYazici(db);
    try {
      let veri = telegram();
      eskiKabulYaz(db, yazici, veri);
      veri = telegram({ olaylar: ['payment_due', 'task_done'] });
      const politika = new OutboxPolitikasi(db, uretimPolitikaKaynagi(() => veri, () => true));
      expect(politika.izin('telegram', 'payment_due')).toBeNull();
    } finally {
      yazici.kapat();
      db.kapat();
    }
  });
});
