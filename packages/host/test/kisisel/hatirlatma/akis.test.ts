import { afterEach, beforeEach, expect, it } from 'vitest';
import { DK, kur } from './kurulum.js';

let k: ReturnType<typeof kur>;
beforeEach(() => { k = kur(); });
afterEach(() => { k.kapat(); });

async function disariCikar(kanallar?: ('mac' | 'telegram')[]) {
  await k.dogrula();
  await k.kaydet(kanallar);
  k.durum.simdi += DK;
  await k.tik();
  const o = k.ortam.servis.liste().hatirlatmalar[0];
  if (!o) throw new Error('Hatırlatma üretilmedi');
  return o;
}

it('gerçek yanıt gelene kadar tek seçili kanal etkinleşmez ve yalnız o kanala teslim edilir', async () => {
  await expect(k.kaydet(['telegram'])).rejects.toMatchObject({ kod: 'kanal_dogrulanmadi' });
  await k.ortam.servis.dene();
  await k.tik();
  await expect(k.kaydet(['telegram'])).rejects.toMatchObject({ kod: 'kanal_dogrulanmadi' });
  k.telegramYanit('Aldım');
  await k.ortam.dinleyici.uyanisBosalt();
  await expect(k.kaydet(['telegram'])).resolves.toHaveProperty('id');
  k.durum.simdi += DK;
  await k.tik();
  expect(k.macBildirimleri().filter(m => m.tur === 'hatirlatma')).toHaveLength(0);
  expect(k.mesajlar).toHaveLength(2);
});

it.each(['mac', 'telegram'] as const)('%s önce yanıtlayınca tek revizyon ilerler ve öbür kanalın düğmeleri kapanır', async ilk => {
  const o = await disariCikar();
  const mac = k.macBildirimleri().at(-1);
  if (!mac) throw new Error('Mac bildirimi çıkmadı');
  expect(k.ortam.goster(mac.outboxId).kabul).toBe(true);
  const telegramMesaji = k.mesajlar.at(-1)?.id;
  if (ilk === 'mac') {
    k.ortam.macYanit(mac.outboxId, 'aldim');
    k.telegramYanit('Aldım');
    expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(0);
  } else {
    k.telegramYanit('Aldım');
    expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(1);
    expect(k.ortam.macYanit(mac.outboxId, 'ertele').kabul).toBe(false);
  }
  expect(k.ortam.servis.yanitla({ id: o.id, revizyon: o.revizyon, eylem: 'aldim' }).uygulandi).toBe(false);
  await k.tik();
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ durum: 'alindi', revizyon: 2, islemKanali: ilk }]);
  expect(k.cerceveler).toContainEqual({ tur: 'bildirim.macKapat', yuk: { outboxId: mac.outboxId } });
  expect(k.istekler.filter(i => i.ad === 'editMessageReplyMarkup').map(i => JSON.parse(i.govde))).toContainEqual({
    chat_id: 1111, message_id: telegramMesaji, reply_markup: { inline_keyboard: [] },
  });
  expect(k.satirlar().filter(s => s.ref_id === o.id)).toHaveLength(2);
});

it('yanlış chat/from ve süresi dolmuş Ertele reddedilir, geç Aldım kullanılmış jetonu tekrar oynatamaz', async () => {
  const o = await disariCikar();
  const telegramMesaji = k.mesajlar.at(-1)?.id;
  k.durum.simdi += 31 * DK;
  await k.tik();
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ durum: 'kacirildi', revizyon: 1 }]);

  const ids = [
    k.telegramYanit('Aldım', { chat: 9 }),
    k.telegramYanit('Aldım', { from: 9 }),
    k.telegramYanit('Ertele'),
  ];
  expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(0);
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ durum: 'kacirildi', revizyon: 1, eylemler: ['aldim'] }]);

  ids.push(k.telegramYanit('Aldım'), k.telegramYanit('Aldım'));
  expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(1);
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ id: o.id, durum: 'alindi', revizyon: 2, uyanistaIslendi: true }]);
  const cevaplar = k.istekler.filter(i => i.ad === 'answerCallbackQuery').map(i => JSON.parse(i.govde));
  for (const id of ids) expect(cevaplar).toContainEqual(expect.objectContaining({ callback_query_id: String(id) }));
  k.yenidenBaslat();
  expect(await k.ortam.imlec.sonUpdateIdOku()).toBe(ids.at(-1));
  expect((await k.ortam.dinleyici.uyanisBosalt()).guncellemeSayisi).toBe(0);
  expect(k.mesajlar.at(-1)?.id).toBe(telegramMesaji);
});

it('6 saatlik uykuda eski düğmeyi önce işler, gelmiş ama geçerli olmayan bildirimi yalnız bir kez kaçırılmış kaydeder', async () => {
  await disariCikar();
  await k.kaydet(undefined, '10:00');
  const oncekiBildirimSayisi = k.mesajlar.length;
  k.telegramYanit('Aldım');
  k.durum.simdi += 6 * 60 * DK;
  k.durum.bosaltmaHatasi = true;
  await k.tik({ uykudanDondu: true });
  expect(k.ortam.servis.liste().hatirlatmalar.map(o => o.durum)).toEqual(['kacirildi', 'bildirildi']);
  k.durum.bosaltmaHatasi = false;
  await k.tik();
  await k.tik();
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([
    { durum: 'kacirildi', revizyon: 1, eylemler: ['aldim'] },
    { durum: 'alindi', revizyon: 2, islemKanali: 'telegram', uyanistaIslendi: true },
  ]);
  expect(k.mesajlar).toHaveLength(oncekiBildirimSayisi);
  expect(k.macBildirimleri().filter(m => m.tur === 'hatirlatma')).toHaveLength(1);
  const kacirilan = k.ortam.servis.liste().hatirlatmalar.find(o => o.durum === 'kacirildi');
  if (!kacirilan) throw new Error('Kaçırılan bulunamadı');
  expect(k.ortam.servis.yanitla({ id: kacirilan.id, revizyon: kacirilan.revizyon, eylem: 'aldim' })).toMatchObject({
    durum: 'alindi', uygulandi: true,
  });
});

it('Ertele yeni revizyon ve jeton üretir, ikinci erteleme sınırda kaçırılır', async () => {
  const o = await disariCikar(['telegram']);
  const eskiMesaj = k.mesajlar.at(-1);
  if (!eskiMesaj) throw new Error('İlk Telegram hatırlatması yok');
  k.telegramYanit('Ertele');
  await k.ortam.dinleyici.uyanisBosalt();
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ durum: 'ertelendi', revizyon: 2, ertelemeSayisi: 1 }]);
  k.durum.simdi += 9 * DK;
  await k.tik();
  expect(k.mesajlar.at(-1)?.id).toBe(eskiMesaj.id);
  k.durum.simdi += DK;
  await k.tik();
  expect(k.mesajlar.at(-1)?.govde.reply_markup).not.toEqual(eskiMesaj.govde.reply_markup);
  k.telegramYanit('Aldım', { mesaj: eskiMesaj.id });
  k.telegramYanit('Ertele');
  expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(1);
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ durum: 'kacirildi', revizyon: 3, ertelemeSayisi: 1 }]);
  expect(k.satirlar().filter(s => s.ref_id === o.id)).toHaveLength(2);
});

it('Telegram makbuzu kaybolup ikinci mesaj gitse bile iki düğmeden yalnız bir geçiş olur', async () => {
  await k.dogrula();
  await k.kaydet(['telegram']);
  k.durum.simdi += DK;
  k.durum.yanitKaybi = true;
  await k.tik();
  const ilk = k.mesajlar.at(-1)?.id;
  if (ilk === undefined) throw new Error('İlk Telegram mesajı yok');
  k.durum.simdi += DK;
  await k.tik();
  expect(k.mesajlar.at(-1)?.id).not.toBe(ilk);
  k.telegramYanit('Aldım', { mesaj: ilk });
  k.telegramYanit('Aldım');
  expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(1);
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ revizyon: 2, durum: 'alindi' }]);
  const id = k.ortam.servis.liste().hatirlatmalar[0]?.id;
  expect(k.satirlar().filter(s => s.ref_id === id)).toHaveLength(1);
});

it('async hata jetonu yakmaz ve bağımsız kasa yazımını geri almaz', async () => {
  await disariCikar(['telegram']);
  const jeton = k.mesajlar.at(-1)?.govde.reply_markup?.inline_keyboard[0]?.[0]?.callback_data;
  if (!jeton) throw new Error('Telegram jetonu yok');
  const gecit = Promise.withResolvers<void>();
  const basladi = Promise.withResolvers<void>();
  const islem = k.ortam.servis.jetonCozucu.cozVeUygula(jeton, k.durum.simdi, async () => {
    basladi.resolve();
    await gecit.promise;
    throw new Error('Sahte geçiş hatası');
  });
  const sonuc = expect(islem).rejects.toThrow('senkron');
  await basladi.promise;
  const yeni = await k.kaydet(['telegram'], '09:00');
  gecit.resolve();
  await sonuc;
  expect(k.ortam.servis.liste().planlar).toContainEqual(expect.objectContaining({ id: yeni.id }));
  k.telegramYanit('Aldım');
  expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(1);
});

it('ilk planlanan andan 24 saat sonra Aldım hem Telegram hem panel için sona erer', async () => {
  const o = await disariCikar(['telegram']);
  k.durum.simdi += 24 * 60 * DK;
  k.telegramYanit('Aldım');
  expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(0);
  expect(k.ortam.servis.yanitla({ id: o.id, revizyon: o.revizyon, eylem: 'aldim' }).uygulandi).toBe(false);
});

it('plan düzenlemesi kaçırılmış örneğin durumunu, adını ve dozunu korur', async () => {
  await k.dogrula();
  const plan = await k.ortam.servis.kaydet({
    etkin: true, dilim: 'sabah', zamanlama: { saat: '08:00', kanallar: ['mac'] },
    saglik: { ad: 'İlk ad', doz: 'İlk doz' },
  });
  k.durum.simdi += 45 * DK;
  await k.tik({ uykudanDondu: true });
  const once = k.ortam.servis.liste().hatirlatmalar[0];
  expect(once).toMatchObject({ durum: 'kacirildi', ad: 'İlk ad', doz: 'İlk doz' });
  await k.ortam.servis.kaydet({
    id: plan.id, etkin: true, dilim: 'ogle', zamanlama: { saat: '09:00', kanallar: ['mac'] },
    saglik: { ad: 'Yeni ad', doz: 'Yeni doz' },
  });
  expect(k.ortam.servis.liste().hatirlatmalar[0]).toEqual(once);
});

it('Telegram uyanış boşaltması başarısızken yeni Mac hatırlatmasını teslim eder', async () => {
  await k.dogrula();
  await k.kaydet(['mac']);
  k.durum.bosaltmaHatasi = true;
  k.durum.simdi += DK;
  await k.tik({ uykudanDondu: true });
  expect(k.macBildirimleri().filter(m => m.tur === 'hatirlatma')).toHaveLength(1);
  expect(k.ortam.servis.liste().hatirlatmalar).toMatchObject([{ durum: 'bildirildi' }]);
});
