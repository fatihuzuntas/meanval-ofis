import { createHash } from 'node:crypto';
import { OfisYamlSemasi, type MacBildirimCercevesiSemasi } from '@ofis/contracts';
import { expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { uretimPolitikaKaynagi } from '../../src/baslat/bildirim.js';
import { MacKanali } from '../../src/bildirim/macKanali.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { OutboxCalisani } from '../../src/outbox/calisan.js';
import { OutboxDeposu } from '../../src/outbox/depo.js';
import { aliciOzeti, OutboxPolitikasi } from '../../src/outbox/politika.js';
import { MAC_VADE_KONULARI, macVadeHedefi, macVadeSonucuBagla } from '../../src/vade/macHedefi.js';
import { outboxDbAc } from '../outbox/kurulum.js';

const AYAR = OfisYamlSemasi.parse({
  surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } }, projeler: {}, kisisel: { notlar: { etkin: true } },
});
const ALICI = aliciOzeti('mac', 'yerel');

it('eski Mac kabulü hatırlatmayı sürdürür, vade için yeni kabul gerekir', () => {
  const db = outboxDbAc();
  const yazici = new OlayYazici(db);
  try {
    const eskiHash = createHash('sha256').update(JSON.stringify(['mac', { notlar: { etkin: true } }])).digest('hex');
    const eski = new OutboxPolitikasi(db, () => ({ configHash: eskiHash, olaylar: ['kisisel_hatirlatma'] }));
    const revizyon = eski.kabulEt(yazici, {
      configHash: eskiHash, aliciHash: ALICI, channel: 'mac', olaylar: ['kisisel_hatirlatma'], simdi: 1,
    });
    const kaynak = uretimPolitikaKaynagi(() => AYAR, () => true);
    const yeni = new OutboxPolitikasi(db, kaynak);
    const ayar = kaynak('mac');
    if (ayar === null) throw new Error('Mac politikası eksik');
    expect(ayar.uyumluHashler).toEqual([eskiHash]);
    expect(yeni.izin('mac', 'kisisel_hatirlatma')?.revizyon).toBe(revizyon);
    for (const konu of MAC_VADE_KONULARI) expect(yeni.izin('mac', konu)).toBeNull();
    const vadeRevizyon = yeni.kabulEt(yazici, {
      configHash: ayar.configHash, aliciHash: ALICI, channel: 'mac', olaylar: ayar.olaylar, simdi: 2,
    });
    for (const konu of MAC_VADE_KONULARI) expect(yeni.izin('mac', konu)?.revizyon).toBe(vadeRevizyon);
    expect(yeni.izin('mac', 'kisisel_hatirlatma')?.revizyon).toBe(vadeRevizyon);
    expect(uretimPolitikaKaynagi(() => AYAR, () => false)('mac')).toBeNull();
  } finally {
    yazici.kapat();
    db.kapat();
  }
});

it('Mac vade teslimi nötr çerçeve ve masaüstü gösterim makbuzuyla tamamlanır', async () => {
  const db = outboxDbAc();
  const yazici = new OlayYazici(db);
  const depo = new OutboxDeposu(db);
  const saat = () => Date.parse('2027-01-05T06:00:00Z');
  const mod = new KayitModu();
  const mac = new MacKanali({ kayitModuAcik: () => mod.acik, saat });
  const cerceveGonder = vi.fn<(_c: { readonly tur: string }) => boolean>(() => true);
  const telegram = vi.fn(() => null);
  const birak = macVadeSonucuBagla(mac, depo, yazici, saat);
  try {
    mac.abone({ baglantiNo: 1, cerceveGonder, kapaninca: () => undefined });
    const kaynak = uretimPolitikaKaynagi(() => AYAR, () => true);
    const politika = new OutboxPolitikasi(db, kaynak);
    const ayar = kaynak('mac');
    if (ayar === null) throw new Error('Mac politikası eksik');
    const revizyon = politika.kabulEt(yazici, {
      configHash: ayar.configHash, aliciHash: ALICI, channel: 'mac', olaylar: ayar.olaylar, simdi: saat(),
    });
    const id = depo.ekle({
      channel: 'mac', dedupeKey: 'vade:payment:p1:2027-01-05:0:mac', policyRevision: revizyon,
      topic: 'payment_due', sensitivity: 'is', payload: { deneme: 'Gizli alan ve tutar' },
    }, saat());
    if (id === null) throw new Error('Outbox kaydı eksik');
    const calisan = new OutboxCalisani({
      depo, yazici, politika, kayitModu: mod, saat,
      kanallar: { mac: macVadeHedefi(mac, () => null, () => false, saat), telegram },
    });
    await calisan.tik();
    expect(cerceveGonder).toHaveBeenCalledExactlyOnceWith({
      tur: 'bildirim.mac', yuk: { outboxId: id, tur: 'vade', eylemler: [] },
    } satisfies z.infer<typeof MacBildirimCercevesiSemasi>);
    expect(depo.al(id)?.status).toBe('bekliyor');
    expect(mac.sonucAl(1, { outboxId: id, gosterildi: true })).toEqual({ kabul: true });
    expect(depo.al(id)).toMatchObject({ status: 'gonderildi', channel_ref: id });
    expect(db.get("SELECT COUNT(*) AS n FROM event WHERE type = 'notification.sent'")).toEqual({ n: 1 });
    expect(telegram).not.toHaveBeenCalled();
  } finally {
    birak();
    yazici.kapat();
    db.kapat();
  }
});
