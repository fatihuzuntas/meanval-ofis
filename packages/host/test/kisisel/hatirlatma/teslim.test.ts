import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DK, KANARYA, kur } from './kurulum.js';

let k: ReturnType<typeof kur>;
beforeEach(() => { k = kur(); });
afterEach(() => { k.kapat(); });

it.each([true, false])('main yeniden bağlanınca geçerlilik denetlenir (geçerli: %s)', async gecerli => {
  k.durum.telegram = false;
  await k.dogrula();
  await k.kaydet(['mac']);
  k.ortam.kopar();
  k.durum.simdi += DK;
  await k.tik();
  const satir = k.satirlar().at(-1);
  if (!satir) throw new Error('Mac outbox satırı yok');
  expect(satir.status).toBe('bekliyor');
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ mac: 'bekliyor' }]);

  k.yenidenBaslat();
  k.durum.simdi += (gecerli ? 2 : 45) * DK;
  k.ortam.bagla();
  await k.tik({ acilis: true });
  if (gecerli) {
    expect(k.ortam.depo.al(satir.id)?.status).toBe('bekliyor');
    expect(k.macBildirimleri().at(-1)).toMatchObject({ outboxId: satir.id, tur: 'hatirlatma' });
    expect(k.ortam.goster(satir.id).kabul).toBe(true);
    k.yenidenBaslat(); // Gösterim ACK'si teslim tikinden önce geldiyse de kaybolmaz.
    k.durum.simdi += DK;
    await k.tik({ acilis: true });
    expect(k.ortam.depo.al(satir.id)?.status).toBe('gonderildi');
    expect(k.macBildirimleri().filter(b => b.tur === 'hatirlatma')).toHaveLength(1);
  } else {
    expect(k.ortam.depo.al(satir.id)?.status).toBe('iptal');
    expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ durum: 'kacirildi', mac: 'suresi_doldu' }]);
    expect(k.macBildirimleri().filter(b => b.tur === 'hatirlatma')).toHaveLength(0);
  }
});

it('kayıt modu Mac bildirimini engeller, Telegram dilimini ve kişisel panel verisini düşürür', async () => {
  await k.dogrula();
  await k.kaydet();
  k.ayar.macBildirimdeAd = true;
  k.mod.ayarla(true);
  k.durum.simdi += DK;
  await k.tik();
  expect(k.ortam.servis.liste()).toEqual({ planlar: [], hatirlatmalar: [] });
  expect(await k.ortam.servis.ozet()).toEqual({});
  expect(k.mesajlar.at(-1)?.govde.text).toBe('Hatırlatma');
  expect(k.mesajlar.at(-1)?.govde.reply_markup?.inline_keyboard[0]).toHaveLength(2);
  expect(k.macBildirimleri().filter(b => b.tur === 'hatirlatma')).toHaveLength(0);
  k.mod.ayarla(false);
  k.durum.simdi += DK;
  await k.tik();
  expect(k.macBildirimleri().at(-1)).toMatchObject({ tur: 'hatirlatma', ad: KANARYA, dilim: 'sabah' });
  const id = k.macBildirimleri().at(-1)?.outboxId;
  k.mod.ayarla(true);
  expect(k.ortam.mac.hepsiniKapat().kapatilan).toBeGreaterThan(0);
  expect(k.cerceveler.at(-1)).toMatchObject({ tur: 'bildirim.macKapat', yuk: { outboxId: id } });
});

it.each([true, false])('kayıt modu ertelemesi sonraki geçerli tike kadar bekler (geçerli: %s)', async gecerli => {
  await k.dogrula();
  await k.kaydet(['telegram']);
  k.ayar.kayitModunda = 'ertele';
  const saga = k.mesajlar.length;
  k.mod.ayarla(true);
  k.durum.simdi += DK;
  await k.tik();
  expect(k.mesajlar).toHaveLength(saga);
  k.mod.ayarla(false);
  k.durum.simdi += (gecerli ? 1 : 31) * DK;
  await k.tik();
  expect(k.mesajlar).toHaveLength(saga + Number(gecerli));
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ durum: gecerli ? 'bildirildi' : 'kacirildi' }]);
});

it('yalnız hatırlatma ayarı nötr düğmesiz Telegram mesajı yollar', async () => {
  await k.dogrula();
  await k.kaydet(['telegram']);
  k.ayar.telegram = 'yalnizHatirlatma';
  k.durum.simdi += DK;
  await k.tik();
  expect(k.mesajlar.at(-1)?.govde).toEqual({ chat_id: 1111, text: 'Hatırlatma · Sabah' });
});

it('kasa yazıldıktan sonra outbox yazımı kesilirse restart aynı örneği bir kez kuyruğa alır', async () => {
  await k.dogrula();
  await k.kaydet(['mac']);
  k.durum.simdi += DK;
  vi.spyOn(k.ortam.depo, 'olaylaEkle').mockImplementationOnce(() => { throw new Error('Kuyruk yazımı kesildi'); });
  await expect(k.tik()).rejects.toThrow('Kuyruk yazımı kesildi');
  const id = k.ortam.servis.liste().hatirlatmalar[0]?.id;
  expect(id).toBeDefined();
  expect(k.satirlar().filter(s => s.ref_id === id)).toHaveLength(0);
  k.yenidenBaslat();
  await k.tik({ acilis: true });
  await k.tik();
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ id, revizyon: 1 }]);
  expect(k.satirlar().filter(s => s.ref_id === id)).toHaveLength(1);
});

it('düğmesiz Telegram denemesi seçili kanala gider ve kanal yanıtı yerine geçmez', async () => {
  k.ayar.telegram = 'yalnizHatirlatma';
  const deneme = await k.ortam.servis.dene({ kanallar: ['telegram'] });
  expect(deneme.denemeler.map(d => d.kanal)).toEqual(['telegram']);
  await k.tik();
  expect(k.mesajlar.at(-1)?.govde).toEqual({ chat_id: 1111, text: 'Hatırlatma · Sabah' });
  await expect(k.kaydet(['telegram'])).rejects.toMatchObject({ kod: 'kanal_dogrulanmadi' });
});
