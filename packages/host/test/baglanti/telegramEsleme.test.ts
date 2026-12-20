import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eslemeMesajiKabul, TelegramEsleme, type TelegramEslemeSecenekleri } from '../../src/baglanti/telegramEsleme.js';
import { kilitAl } from '../../src/telegram/kilit.js';
import { BOT_ADI, BOT_TOKEN, SahteTelegramAg } from './sahteAg.js';

const SOHBET = 555123456;
let dizin: string;

beforeEach(() => {
  dizin = mkdtempSync(join(tmpdir(), 'ofis-esleme-'));
});
afterEach(() => {
  rmSync(dizin, { recursive: true, force: true });
});

function kur(ek: Partial<TelegramEslemeSecenekleri> = {}) {
  const tg = new SahteTelegramAg();
  const imlecler = new Map<string, number>();
  const yazilan: string[] = [];
  const loglar: string[] = [];
  const devam = vi.fn(async () => undefined);
  const duraklat = vi.fn(async () => devam);
  const eslendi = vi.fn();
  const esleme = new TelegramEsleme({
    ag: tg.ag, veriDizini: dizin,
    durumDeposu: (bot) => ({
      sonUpdateIdOku: () => imlecler.get(bot),
      sonUpdateIdYaz: (id) => { imlecler.set(bot, id); },
    }),
    sohbetYaz: (k) => { yazilan.push(k); },
    dinleyiciDuraklat: duraklat, eslendi, pollTimeoutSn: 1, log: (s) => loglar.push(s),
    ...ek,
  });
  return { tg, imlecler, yazilan, loglar, devam, duraklat, eslendi, esleme };
}

function gecerliMesaj(kod: string, ek: Record<string, unknown> = {}) {
  return {
    text: `/start ${kod}`, chat: { id: SOHBET, type: 'private' }, from: { id: SOHBET, is_bot: false },
    date: Math.floor(Date.now() / 1000), ...ek,
  };
}

async function kilitBosMu(): Promise<boolean> {
  try {
    const k = await kilitAl(dizin);
    k.kilit.birak();
    return true;
  } catch {
    return false;
  }
}

describe('TelegramEsleme', () => {
  it('doğru /start eşler, imleci kalıcı yazar, kilidi bırakır ve dinleyiciyi bir kez geri açar', async () => {
    const t = kur();
    const s = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    expect(s.kod).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(s.derinBaglanti).toBe(`https://t.me/${BOT_ADI}?start=${s.kod}`);
    expect(t.esleme.durum(s.eslemeId)).toEqual({ durum: 'bekliyor', sohbetEtiketi: null });
    expect(await kilitBosMu()).toBe(false);
    const id = t.tg.mesajEkle(gecerliMesaj(s.kod));
    await vi.waitFor(() => expect(t.devam).toHaveBeenCalledTimes(1));
    expect(t.esleme.durum(s.eslemeId)).toEqual({ durum: 'eslendi', sohbetEtiketi: '••3456' });
    expect(t.yazilan).toEqual([String(SOHBET)]);
    expect(t.imlecler.get('123456789')).toBe(id);
    expect(t.tg.gonderilenler()).toHaveLength(1);
    expect(t.tg.gonderilenler()[0]?.govde).toMatchObject({ chat_id: SOHBET, text: 'Ofis bu sohbete bağlandı.' });
    expect(t.eslendi).toHaveBeenCalledTimes(1);
    expect(await kilitBosMu()).toBe(true);
    expect(t.loglar.join('\n')).not.toContain(String(SOHBET));
    const getUpdates = t.tg.istekler.find((i) => i.yontem === 'getUpdates');
    expect(getUpdates?.govde).toMatchObject({ timeout: 1, allowed_updates: ['message'] });
  });

  it('uymayan mesajları yanıtsız atlar, imleci ilerletir ve geçerli mesajda eşler', async () => {
    const t = kur();
    const s = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    const eski = Math.floor(Date.now() / 1000) - 600;
    const kotuler = [
      gecerliMesaj('YANLISKOD123'),
      gecerliMesaj(s.kod, { chat: { id: -100123, type: 'group' } }),
      gecerliMesaj(s.kod, { chat: { id: SOHBET, type: 'group' } }),
      gecerliMesaj(s.kod, { from: { id: SOHBET + 1, is_bot: false } }),
      gecerliMesaj(s.kod, { from: { id: SOHBET, is_bot: true } }),
      gecerliMesaj(s.kod, { forward_origin: { type: 'user' } }),
      gecerliMesaj(s.kod, { via_bot: { id: 1 } }),
      gecerliMesaj(s.kod, { sender_chat: { id: 1 } }),
      gecerliMesaj(s.kod, { date: eski }),
      gecerliMesaj(s.kod, { text: `/start ${s.kod} ek` }),
    ];
    let son = 0;
    for (const m of kotuler) son = t.tg.mesajEkle(m);
    await vi.waitFor(() => expect(t.imlecler.get('123456789')).toBe(son));
    expect(t.esleme.durum(s.eslemeId).durum).toBe('bekliyor');
    expect(t.tg.gonderilenler()).toHaveLength(0);
    expect(t.yazilan).toHaveLength(0);
    t.tg.mesajEkle(gecerliMesaj(s.kod));
    await vi.waitFor(() => expect(t.esleme.durum(s.eslemeId).durum).toBe('eslendi'));
    expect(t.tg.gonderilenler()).toHaveLength(1);
  });

  it('süre dolunca suresi_doldu olur, kilit bırakılır, geri açma bir kez', async () => {
    const t = kur({ sureMs: 40 });
    const s = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    await vi.waitFor(() => expect(t.devam).toHaveBeenCalledTimes(1));
    expect(t.esleme.durum(s.eslemeId).durum).toBe('suresi_doldu');
    expect(await kilitBosMu()).toBe(true);
    expect(t.yazilan).toHaveLength(0);
  });

  it('iptal ve kapat döngüyü durdurur; ikinci eşleme sürerken reddedilir', async () => {
    const t = kur();
    const s = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    await expect(t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI })).rejects.toMatchObject({ kod: 'esleme_suruyor' });
    expect(t.duraklat).toHaveBeenCalledTimes(1);
    await t.esleme.iptal(s.eslemeId);
    expect(t.esleme.durum(s.eslemeId).durum).toBe('iptal');
    expect(t.devam).toHaveBeenCalledTimes(1);
    expect(await kilitBosMu()).toBe(true);

    const s2 = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    await t.esleme.kapat();
    expect(t.esleme.durum(s2.eslemeId).durum).toBe('iptal');
    expect(t.devam).toHaveBeenCalledTimes(2);
    expect(() => t.esleme.durum('00000000-0000-4000-8000-000000000000')).toThrow(expect.objectContaining({ kod: 'esleme_yok' }));
  });

  it('başlatma beklerken kapat çağrılırsa eşleme açılmaz (kayıt modu yarışı)', async () => {
    let birak: () => void = () => undefined;
    const devam = vi.fn(async () => undefined);
    const t = kur({ dinleyiciDuraklat: () => new Promise((coz) => { birak = () => coz(devam); }) });
    const baslatma = t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    await t.esleme.kapat();
    birak();
    await expect(baslatma).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(devam).toHaveBeenCalledTimes(1);
    expect(t.tg.getUpdatesSayisi).toBe(0);
    expect(await kilitBosMu()).toBe(true);
  });

  it('eşleme sürerken gelen /giris mesajı (PIN taşıyabilir) silinir', async () => {
    const t = kur();
    const s = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    t.tg.mesajEkle({ text: '/Giris 482915', chat: { id: SOHBET, type: 'private' }, from: { id: SOHBET }, message_id: 77, date: 1 });
    t.tg.mesajEkle({ ...gecerliMesaj(s.kod), message_id: 78 });
    await vi.waitFor(() => expect(t.esleme.durum(s.eslemeId).durum).toBe('eslendi'));
    expect(t.tg.istekler.filter((i) => i.yontem === 'deleteMessage').map((i) => i.govde))
      .toEqual([{ chat_id: SOHBET, message_id: 77 }]);
  });

  it('kilit doluyken dinleyici_mesgul ve duraklatma geri alınır', async () => {
    const t = kur();
    const dis = await kilitAl(dizin);
    try {
      await expect(t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI })).rejects.toMatchObject({ kod: 'dinleyici_mesgul' });
      expect(t.devam).toHaveBeenCalledTimes(1);
      expect(t.tg.getUpdatesSayisi).toBe(0);
    } finally {
      dis.kilit.birak();
    }
    // Meşgul bayrağı geri alınmış olmalı.
    const s = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    await t.esleme.iptal(s.eslemeId);
  });

  it('duraklatma başarısızsa dinleyici_mesgul', async () => {
    const t = kur({ dinleyiciDuraklat: async () => { throw new Error('meşgul'); } });
    await expect(t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI })).rejects.toMatchObject({ kod: 'dinleyici_mesgul' });
    expect(await kilitBosMu()).toBe(true);
  });

  it('409 (başka tüketici) hata durumuna geçer ve temizler', async () => {
    const t = kur();
    t.tg.getUpdatesHata = 409;
    const s = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    await vi.waitFor(() => expect(t.devam).toHaveBeenCalledTimes(1));
    expect(t.esleme.durum(s.eslemeId).durum).toBe('hata');
    expect(await kilitBosMu()).toBe(true);
    expect(t.eslendi).not.toHaveBeenCalled();
  });

  it('sohbet yazılamazsa hata durumu, mesaj gönderilmez', async () => {
    const t = kur({ sohbetYaz: () => { throw new Error('keychain'); } });
    const s = await t.esleme.baslat({ token: BOT_TOKEN, kullaniciAdi: BOT_ADI });
    t.tg.mesajEkle(gecerliMesaj(s.kod));
    await vi.waitFor(() => expect(t.devam).toHaveBeenCalledTimes(1));
    expect(t.esleme.durum(s.eslemeId).durum).toBe('hata');
    expect(t.tg.gonderilenler()).toHaveLength(0);
  });
});

describe('eslemeMesajiKabul', () => {
  const kod = 'AbCdEfGh_-12';
  const an = 1_000_000;
  const m = (ek: Record<string, unknown> = {}) => ({
    message_id: 1, text: `/start ${kod}`, chat: { id: 42, type: 'private' }, from: { id: 42 }, date: an, ...ek,
  });
  it('yalnız tüm şartları sağlayan mesajı kabul eder', () => {
    expect(eslemeMesajiKabul(m(), kod, an)).toBe(42);
    expect(eslemeMesajiKabul(undefined, kod, an)).toBeNull();
    expect(eslemeMesajiKabul(m({ chat: { id: 1.5, type: 'private' }, from: { id: 1.5 } }), kod, an)).toBeNull();
    expect(eslemeMesajiKabul(m({ chat: { id: -42, type: 'private' }, from: { id: -42 } }), kod, an)).toBeNull();
    expect(eslemeMesajiKabul(m({ from: undefined }), kod, an)).toBeNull();
    expect(eslemeMesajiKabul(m({ date: undefined }), kod, an)).toBeNull();
    expect(eslemeMesajiKabul(m({ date: an - 1 }), kod, an)).toBeNull();
    for (const alan of ['forward_from', 'forward_from_chat', 'forward_date', 'forward_origin', 'via_bot', 'sender_chat']) {
      expect(eslemeMesajiKabul(m({ [alan]: null }), kod, an)).toBeNull();
    }
  });
});
