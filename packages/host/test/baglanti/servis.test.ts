import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BaglantiDurumSonucuSemasi, type OfisYaml } from '@ofis/contracts';
import { baglantiServisiKur, type BaglantiKurulumu } from '../../src/baglanti/servis.js';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { BOT_ADI, BOT_TOKEN, sahteCoolify, SahteTelegramAg } from './sahteAg.js';

const COOLIFY_TOKEN = '12|CoolifyToken0123456789';
const PIN = '482915';
let dizin: string;

beforeEach(() => {
  dizin = mkdtempSync(join(tmpdir(), 'ofis-baglanti-'));
});
afterEach(() => {
  rmSync(dizin, { recursive: true, force: true });
});

function yaml(ek: Partial<OfisYaml> = {}): OfisYaml {
  return {
    telegram: { etkin: true, sir: 'ofis.telegram.bot', sohbetSir: 'ofis.telegram.sohbet' },
    ortamlar: { coolify: [{ id: 'meanval', kurum: 'meanval', url: 'https://coolify.ornek.test', sir: 'ofis.coolify.meanval' }] },
    ...ek,
  } as OfisYaml;
}

function kur(ek: Partial<BaglantiKurulumu> = {}, coolify: Parameters<typeof sahteCoolify>[0] = { panelId: 'meanval', token: COOLIFY_TOKEN }) {
  const tg = new SahteTelegramAg();
  const yazici = new BellekSirYazici();
  const cool = sahteCoolify(coolify);
  const degisti = vi.fn();
  const pinDegisti = vi.fn();
  const loglar: string[] = [];
  let veri: OfisYaml | null = yaml();
  const servis = baglantiServisiKur({
    etkin: () => veri, sirOku: (ad) => yazici.degerler.get(ad) ?? null, sirYazici: yazici, ag: tg.ag,
    coolifySarmalKur: () => cool.ag, durumDeposu: () => ({ sonUpdateIdOku: () => undefined, sonUpdateIdYaz: () => undefined }),
    veriDizini: dizin, degisti, pinDegisti, pinOzetle: (p) => `s1.tuz.${p.length}ozet`, log: (s) => loglar.push(s),
    ...ek,
  });
  return { tg, yazici, cool, degisti, pinDegisti, loglar, servis, yamlAyarla: (v: OfisYaml | null) => { veri = v; } };
}

describe('baglantiServisi', () => {
  it('telegramBotYaz getMe ile doğrular, yazar, bot adını döner', async () => {
    const t = kur();
    await expect(t.servis.telegramBotYaz(BOT_TOKEN)).resolves.toEqual({ botAdi: BOT_ADI });
    expect(t.yazici.degerler.get('ofis.telegram.bot')).toBe(BOT_TOKEN);
    expect(t.degisti).toHaveBeenCalledTimes(1);
    expect(t.loglar.join('\n')).not.toContain(BOT_TOKEN);
  });

  it('telegramBotYaz hata yolları: biçim, red, erişilemez, kimlik uyuşmazlığı; hiçbiri yazmaz', async () => {
    const t = kur();
    await expect(t.servis.telegramBotYaz('123:kisa')).rejects.toMatchObject({ kod: 'gecersiz_bicim' });
    await expect(t.servis.telegramBotYaz('987654321:AAbbCCddEEffGGhhIIjjKKllMMnnOOpp_QQ'))
      .rejects.toMatchObject({ kod: 'telegram_reddetti' });
    t.tg.getMe = { durum: 200, govde: { ok: true, result: { id: 123456789, is_bot: false, username: 'insan_hesap' } } };
    await expect(t.servis.telegramBotYaz(BOT_TOKEN)).rejects.toMatchObject({ kod: 'telegram_reddetti' });
    t.tg.getMe = { durum: 200, govde: { ok: true, result: { id: 1, is_bot: true, username: BOT_ADI } } };
    await expect(t.servis.telegramBotYaz(BOT_TOKEN)).rejects.toMatchObject({ kod: 'telegram_reddetti' });
    t.tg.getMe = { durum: 502, govde: {} };
    await expect(t.servis.telegramBotYaz(BOT_TOKEN)).rejects.toMatchObject({ kod: 'telegram_erisilemedi' });
    t.tg.getMe = 'ag_hatasi';
    const h = await t.servis.telegramBotYaz(BOT_TOKEN).catch((e: unknown) => e);
    expect(h).toMatchObject({ kod: 'telegram_erisilemedi' });
    expect(String((h as Error).message)).not.toContain(BOT_TOKEN);
    expect(t.yazici.degerler.size).toBe(0);
    expect(t.degisti).not.toHaveBeenCalled();
  });

  it('allowlist dışı YAML adı keychain_yazilamadi verir', async () => {
    const t = kur();
    t.yamlAyarla(yaml({ telegram: { etkin: true, sir: 'ofis.google.istemci' } }));
    await expect(t.servis.telegramBotYaz(BOT_TOKEN)).rejects.toMatchObject({ kod: 'keychain_yazilamadi' });
    expect(t.yazici.degerler.size).toBe(0);
  });

  it('eslemeBaslat bot yokken bot_yok; varken bağlantı üretir ve eşleşince sohbeti yazar', async () => {
    const t = kur();
    await expect(t.servis.eslemeBaslat()).rejects.toMatchObject({ kod: 'bot_yok' });
    t.yazici.degerler.set('ofis.telegram.bot', BOT_TOKEN);
    const s = await t.servis.eslemeBaslat();
    expect(s.derinBaglanti).toBe(`https://t.me/${BOT_ADI}?start=${s.kod}`);
    t.tg.mesajEkle({
      text: `/start ${s.kod}`, chat: { id: 700001234, type: 'private' }, from: { id: 700001234 },
      date: Math.floor(Date.now() / 1000),
    });
    await vi.waitFor(() => expect(t.degisti).toHaveBeenCalledTimes(1));
    expect(t.servis.eslemeDurum(s.eslemeId)).toEqual({ durum: 'eslendi', sohbetEtiketi: '••1234' });
    expect(t.yazici.degerler.get('ofis.telegram.sohbet')).toBe('700001234');
    await t.servis.kapat();
  });

  it('eslemeIptal ve getMe reddi', async () => {
    const t = kur();
    t.yazici.degerler.set('ofis.telegram.bot', BOT_TOKEN);
    const s = await t.servis.eslemeBaslat();
    await t.servis.eslemeIptal(s.eslemeId);
    expect(t.servis.eslemeDurum(s.eslemeId).durum).toBe('iptal');
    const t2 = kur();
    t2.yazici.degerler.set('ofis.telegram.bot', BOT_TOKEN);
    t2.tg.getMe = { durum: 401, govde: { ok: false } };
    await expect(t2.servis.eslemeBaslat()).rejects.toMatchObject({ kod: 'telegram_reddetti' });
  });

  it('pinAyarla özeti yazar, PIN’in kendisini yazmaz; biçim hatası', () => {
    const t = kur();
    t.servis.pinAyarla(PIN);
    const yazilan = t.yazici.degerler.get('ofis.telegram.pin');
    expect(yazilan).toBe('s1.tuz.6ozet');
    expect([...t.yazici.degerler.values()].join('|')).not.toContain(PIN);
    expect(t.pinDegisti).toHaveBeenCalledTimes(1);
    expect(t.loglar.join('\n')).not.toContain(PIN);
    expect(() => t.servis.pinAyarla('12a4')).toThrow(expect.objectContaining({ kod: 'gecersiz_bicim' }));
  });

  it('coolifyYaz sürüm okuyarak doğrular, okuma/yazma adına yazar', async () => {
    const t = kur();
    await expect(t.servis.coolifyYaz({ panelId: 'meanval', tur: 'okuma', token: COOLIFY_TOKEN }))
      .resolves.toEqual({ surum: '4.0.0-beta.441' });
    await t.servis.coolifyYaz({ panelId: 'meanval', tur: 'yazma', token: COOLIFY_TOKEN });
    expect(t.yazici.degerler.get('ofis.coolify.meanval')).toBe(COOLIFY_TOKEN);
    expect(t.yazici.degerler.get('ofis.coolify.meanval.yazma')).toBe(COOLIFY_TOKEN);
    expect(t.cool.istekler.every((i) => i.yontem === 'GET' && i.yol === '/api/v1/version')).toBe(true);
    expect(t.degisti).toHaveBeenCalledTimes(2);
  });

  it('coolifyYaz hata yolları yazmaz', async () => {
    const t = kur();
    await expect(t.servis.coolifyYaz({ panelId: 'yok', tur: 'okuma', token: COOLIFY_TOKEN }))
      .rejects.toMatchObject({ kod: 'panel_yok' });
    await expect(t.servis.coolifyYaz({ panelId: 'meanval', tur: 'okuma', token: 'baska|Token0123456' }))
      .rejects.toMatchObject({ kod: 'coolify_reddetti' });
    await expect(t.servis.coolifyYaz({ panelId: 'meanval', tur: 'okuma', token: 'a b' }))
      .rejects.toMatchObject({ kod: 'gecersiz_bicim' });
    const t2 = kur({}, { panelId: 'meanval', token: COOLIFY_TOKEN, agHatasi: true });
    await expect(t2.servis.coolifyYaz({ panelId: 'meanval', tur: 'yazma', token: COOLIFY_TOKEN }))
      .rejects.toMatchObject({ kod: 'coolify_erisilemedi' });
    const t3 = kur({}, { panelId: 'meanval', token: COOLIFY_TOKEN, durum: 503 });
    await expect(t3.servis.coolifyYaz({ panelId: 'meanval', tur: 'okuma', token: COOLIFY_TOKEN }))
      .rejects.toMatchObject({ kod: 'coolify_erisilemedi' });
    for (const x of [t, t2, t3]) expect(x.yazici.degerler.size).toBe(0);
  });

  it('kayıt modu ağ beklenirken açılırsa hiçbir sır yazılmaz, eşleme başlamaz', async () => {
    let kayit = false;
    const t = kur({ kayitModuAcik: () => kayit });
    t.tg.getMe = { durum: 200, govde: { ok: true, result: { id: 123456789, is_bot: true, username: BOT_ADI } } };
    const ilk = t.servis.telegramBotYaz(BOT_TOKEN);
    kayit = true; // getMe yanıtı gelmeden mod açıldı
    await expect(ilk).rejects.toMatchObject({ kod: 'kayit_modu' });
    await expect(t.servis.coolifyYaz({ panelId: 'meanval', tur: 'okuma', token: COOLIFY_TOKEN })).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(() => t.servis.pinAyarla(PIN)).toThrow(expect.objectContaining({ kod: 'kayit_modu' }));
    expect(t.yazici.degerler.size).toBe(0);
    kayit = false;
    t.yazici.degerler.set('ofis.telegram.bot', BOT_TOKEN);
    const baslatma = t.servis.eslemeBaslat();
    kayit = true;
    await expect(baslatma).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(t.tg.getUpdatesSayisi).toBe(0);
  });

  it('coolifyYaz: doğrulama sürerken panel adresi değişirse token yazılmaz', async () => {
    const yeni = yaml({ ortamlar: { coolify: [{ id: 'meanval', kurum: 'meanval', url: 'https://baska.ornek.test', sir: 'ofis.coolify.meanval' }] } });
    let yamlAyarla: (v: OfisYaml) => void = () => undefined;
    const t = kur({
      coolifySarmalKur: () => ({
        cagir: async (...a: Parameters<typeof t.cool.ag.cagir>) => {
          const r = await t.cool.ag.cagir(...a);
          yamlAyarla(yeni);
          return r;
        },
        hedefTemelUrl: (h: string) => t.cool.ag.hedefTemelUrl(h),
      }),
    });
    yamlAyarla = t.yamlAyarla;
    await expect(t.servis.coolifyYaz({ panelId: 'meanval', tur: 'okuma', token: COOLIFY_TOKEN })).rejects.toMatchObject({ kod: 'panel_degisti' });
    expect(t.yazici.degerler.size).toBe(0);
  });

  it('sirSil YAML’da olmayan paneli reddeder', () => {
    const t = kur();
    t.yazici.degerler.set('ofis.coolify.eski', COOLIFY_TOKEN);
    expect(() => t.servis.sirSil({ tur: 'coolify', panelId: 'eski', anahtar: 'okuma' })).toThrow(expect.objectContaining({ kod: 'panel_yok' }));
    expect(t.yazici.degerler.has('ofis.coolify.eski')).toBe(true);
  });

  it('durum: telegram etkin ama sır adları yoksa yapılandırma eksik', async () => {
    const t = kur();
    t.yamlAyarla(yaml({ telegram: { etkin: true } }));
    expect((await t.servis.durum()).telegram.yapilandirma).toBe('eksik');
  });

  it('sirSil siler, PIN silinince pinDegisti çağrılır', () => {
    const t = kur();
    t.yazici.degerler.set('ofis.telegram.pin', 's1.x');
    t.yazici.degerler.set('ofis.coolify.meanval.yazma', COOLIFY_TOKEN);
    t.servis.sirSil({ tur: 'coolify', panelId: 'meanval', anahtar: 'yazma' });
    expect(t.pinDegisti).not.toHaveBeenCalled();
    t.servis.sirSil({ tur: 'telegram.pin' });
    expect(t.yazici.degerler.size).toBe(0);
    expect(t.pinDegisti).toHaveBeenCalledTimes(1);
    expect(t.degisti).toHaveBeenCalledTimes(2);
  });

  it('durum sır sızdırmaz, şemadan geçer, getMe bot başına en çok bir kez', async () => {
    const t = kur({ telegramDinleme: () => ({ dinleme: 'dinliyor' }), oturumDurumu: () => ({ durum: 'kilitli' }) });
    const bos = await t.servis.durum();
    expect(bos.telegram).toMatchObject({ yapilandirma: 'etkin', bot: 'yok', sohbet: 'yok', pin: 'yok', botAdi: null });
    t.yazici.degerler.set('ofis.telegram.bot', BOT_TOKEN);
    t.yazici.degerler.set('ofis.telegram.sohbet', '700009876');
    t.yazici.degerler.set('ofis.telegram.pin', `s1.tuz.${PIN}`);
    t.yazici.degerler.set('ofis.coolify.meanval', COOLIFY_TOKEN);
    t.tg.getMe = { durum: 502, govde: {} };
    const d1 = await t.servis.durum();
    expect(d1.telegram.botAdi).toBeNull();
    t.tg.getMe = { durum: 200, govde: { ok: true, result: { id: 123456789, is_bot: true, username: BOT_ADI } } };
    const d = await t.servis.durum();
    expect(d.telegram.botAdi).toBeNull(); // ikinci getMe denenmez
    expect(t.tg.istekler.filter((i) => i.yontem === 'getMe')).toHaveLength(1);
    expect(BaglantiDurumSonucuSemasi.parse(d)).toEqual(d);
    expect(d.telegram).toMatchObject({
      bot: 'var', sohbet: 'var', sohbetEtiketi: '••9876', pin: 'var', dinleme: 'dinliyor', oturum: 'kilitli',
    });
    expect(d.coolify).toEqual([{ panelId: 'meanval', kurumId: 'meanval', okuma: 'var', yazma: 'yok' }]);
    const json = JSON.stringify(d);
    for (const sir of [BOT_TOKEN, '700009876', PIN, COOLIFY_TOKEN]) expect(json).not.toContain(sir);
  });

  it('durum: yapılandırma yok/kapalı ve biçimsiz sırlar gecersiz', async () => {
    const t = kur();
    t.yamlAyarla(null);
    expect((await t.servis.durum()).telegram.yapilandirma).toBe('yok');
    t.yamlAyarla(yaml({ telegram: { etkin: false } }));
    t.yazici.degerler.set('ofis.telegram.bot', 'bozuk');
    t.yazici.degerler.set('ofis.telegram.sohbet', '-100123');
    const d = await t.servis.durum();
    expect(d.telegram).toMatchObject({ yapilandirma: 'kapali', bot: 'gecersiz', sohbet: 'gecersiz', sohbetEtiketi: null });
    const hatali = kur({ sirOku: () => { throw new Error('keychain'); } });
    expect((await hatali.servis.durum()).telegram.bot).toBe('gecersiz');
  });
});

describe('Google istemcisi', () => {
  it('bilgileri birlikte yazar, yalnız var/yok döner ve kayıt modunu denetler', async () => {
    let kayit = false;
    const t = kur({ kayitModuAcik: () => kayit });
    const id = '12345678.apps.googleusercontent.com';
    const sir = 'GOCSPX-test12345';
    expect((await t.servis.durum()).google).toBe('yok');
    expect(() => t.servis.googleIstemciYaz({ id, sir: 'a b' })).toThrow(expect.objectContaining({ kod: 'gecersiz_bicim' }));
    t.servis.googleIstemciYaz({ id, sir });
    expect(t.yazici.degerler.get('ofis.google.istemci')).toBe(`${id}:${sir}`);
    const d = await t.servis.durum();
    expect(d.google).toBe('var');
    expect(JSON.stringify(d)).not.toContain(sir);
    expect(t.loglar.join('')).not.toContain(sir);
    kayit = true;
    expect(() => t.servis.googleIstemciYaz({ id, sir })).toThrow(expect.objectContaining({ kod: 'kayit_modu' }));
    expect(() => t.servis.sirSil({ tur: 'google.istemci' })).toThrow(expect.objectContaining({ kod: 'kayit_modu' }));
  });
});
