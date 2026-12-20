import { chmod, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ElSikismaYanitiSemasi, YanitSemasi } from '@ofis/contracts';
import { IpcHatasi, IpcSunucusu, PROTOKOL_SURUMU } from '../src/ipc/sunucu.js';
import { idIle, Istemci } from './yardimci/istemci.js';
import { tm } from './yardimci/testMetotlari.js';

// Yer tutucu metotlar `test.*` (gerçek metot sözleşmeleri değişse de bu testler kırılmaz).
vi.mock('@ofis/contracts', async (asil) =>
  (await import('./yardimci/testMetotlari.js')).contractsGenislet(await asil()));

const TOKEN = 'ab'.repeat(32);
// Sözleşmesi olmayan `test.*` metotları sonuç şemasını açıkça verir.
const MERHABA = { sema: z.strictObject({ rol: z.enum(['ui', 'kanca']), merhaba: z.boolean() }), adIcermez: true };
const BOS = { sema: z.null(), adIcermez: true };

let dizin: string;
let sunucu: IpcSunucusu;
let soketYolu: string;
let saat: number;
const istemciler: Istemci[] = [];

async function istemci(rol: 'ui' | 'kanca' = 'ui', token: unknown = TOKEN): Promise<Istemci> {
  const i = await Istemci.ac(soketYolu);
  istemciler.push(i);
  i.gonder({ protocolVersion: PROTOKOL_SURUMU, token, rol });
  return i;
}

async function dogrulanmis(rol: 'ui' | 'kanca' = 'ui', token: unknown = TOKEN): Promise<Istemci> {
  const i = await istemci(rol, token);
  const [ilk] = await i.bekle(1);
  expect(ElSikismaYanitiSemasi.parse(ilk)).toEqual({ ok: true, protocolVersion: PROTOKOL_SURUMU, hostVersion: '9.9.9' });
  return i;
}

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'oh-'));
  soketYolu = join(dizin, 's', 'host.sock');
  saat = 1_000;
  sunucu = new IpcSunucusu({ soketYolu, token: TOKEN, hostVersion: '9.9.9', elSikismaMs: 200, saat: () => saat });
  sunucu.metotKaydet(tm('test.merhaba'), (_p, b) => ({ rol: b.rol, merhaba: true }), { sonuc: MERHABA });
  sunucu.metotKaydet('kanca.onayIste', (_p, b) => ({ izin: b.runId === 'kosu-7' }), { roller: ['kanca'] });
  sunucu.metotKaydet(tm('test.olustur'), () => ({ olustu: true }), {
    sonuc: { sema: z.strictObject({ olustu: z.boolean() }), adIcermez: true },
  });
  sunucu.metotKaydet(
    tm('test.hata'),
    () => {
      throw new IpcHatasi('gorev_yok', 'Görev bulunamadı');
    },
    { sonuc: BOS },
  );
  sunucu.metotKaydet(
    tm('test.icHata'),
    () => {
      throw new Error('/gizli/yol sızmamalı');
    },
    { sonuc: BOS },
  );
  await sunucu.dinle();
});

afterEach(async () => {
  for (const i of istemciler.splice(0)) i.soket.destroy();
  await sunucu.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('IPC sunucusu — izinler', () => {
  it('soket 0600, soket dizini 0700', async () => {
    const s = await stat(soketYolu);
    expect(s.isSocket()).toBe(true);
    expect(s.mode & 0o777).toBe(0o600);
    expect((await stat(join(dizin, 's'))).mode & 0o777).toBe(0o700);
  });

  it('gevşek izinli var olan dizini 0700’e çeker', async () => {
    const yol = join(dizin, 'gevsek');
    await mkdir(yol, { mode: 0o755 });
    await chmod(yol, 0o755);
    const ikinci = new IpcSunucusu({ soketYolu: join(yol, 'h.sock'), token: TOKEN, hostVersion: '1' });
    await ikinci.dinle();
    expect((await stat(yol)).mode & 0o777).toBe(0o700);
    await ikinci.kapat();
  });

  it('eşzamanlı dinle çağrıları süreç umask’ını değiştirmez', async () => {
    const once = process.umask();
    const a = new IpcSunucusu({ soketYolu: join(dizin, 'u1', 'h.sock'), token: TOKEN, hostVersion: '1' });
    const b = new IpcSunucusu({ soketYolu: join(dizin, 'u2', 'h.sock'), token: TOKEN, hostVersion: '1' });
    await Promise.all([a.dinle(), b.dinle()]);
    expect(process.umask()).toBe(once);
    await Promise.all([a.kapat(), b.kapat()]);
  });

  it('token ayarlanmadan soket kabulü başlamaz', async () => {
    const tokensiz = new IpcSunucusu({ soketYolu: join(dizin, 't', 'h.sock'), hostVersion: '1' });
    await expect(tokensiz.dinle()).rejects.toThrow(/Token/);
    await expect(stat(join(dizin, 't', 'h.sock'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('IPC sunucusu — el sıkışma', () => {
  it('token’sız ya da yanlış token’lı bağlantı ayrıntı verilmeden kapatılır', async () => {
    const a = await Istemci.ac(soketYolu);
    istemciler.push(a);
    a.gonder({ protocolVersion: PROTOKOL_SURUMU, rol: 'ui' });
    await a.kapanmayiBekle();
    expect(a.satirlar).toEqual([]);
    const b = await istemci('ui', 'cd'.repeat(32));
    await b.kapanmayiBekle();
    expect(b.satirlar).toEqual([]);
  });

  it('JSON olmayan ilk satır ve geçersiz rol kapatılır', async () => {
    const a = await Istemci.ac(soketYolu);
    istemciler.push(a);
    a.gonder('merhaba\n');
    await a.kapanmayiBekle();
    expect(a.satirlar).toEqual([]);
    const b = await Istemci.ac(soketYolu);
    istemciler.push(b);
    b.gonder({ protocolVersion: 1, token: TOKEN, rol: 'yonetici' });
    await b.kapanmayiBekle();
    expect(b.satirlar).toEqual([]);
  });

  it('el sıkışma gelmezse süre dolunca kapatılır', async () => {
    const i = await Istemci.ac(soketYolu);
    istemciler.push(i);
    await i.kapanmayiBekle();
    expect(i.satirlar).toEqual([]);
  });

  it('sürüm uyuşmazlığı yanıtı sözleşme şemasına uyar (hostVersion dahil) ve kapatır', async () => {
    const i = await Istemci.ac(soketYolu);
    istemciler.push(i);
    i.gonder({ protocolVersion: 99, token: TOKEN, rol: 'ui' });
    await i.kapanmayiBekle();
    expect(i.satirlar).toHaveLength(1);
    expect(ElSikismaYanitiSemasi.parse(i.satirlar[0])).toEqual({
      ok: false,
      protocolVersion: PROTOKOL_SURUMU,
      hostVersion: '9.9.9',
      hata: { kod: 'surum_uyusmazligi', mesaj: expect.any(String) },
    });
  });
});

describe('IPC sunucusu — rol token’dan türer', () => {
  it('kanca token’ı ui rolü beyan ederse ayrıntısız kapatılır', async () => {
    const kanca = sunucu.kancaTokenUret('kosu-1', 60_000);
    const i = await istemci('ui', kanca);
    await i.kapanmayiBekle();
    expect(i.satirlar).toEqual([]);
  });

  it('host.token kanca rolü beyan ederse kapatılır (rol beyanı yetki vermez)', async () => {
    const i = await istemci('kanca', TOKEN);
    await i.kapanmayiBekle();
    expect(i.satirlar).toEqual([]);
  });

  it('kanca yalnız kanca.onayIste çağırır ve koşusuna bağlıdır; ui onu çağıramaz', async () => {
    const k = await dogrulanmis('kanca', sunucu.kancaTokenUret('kosu-7', 60_000));
    k.gonder({ v: 1, id: 'k1', method: 'kanca.onayIste', params: {} });
    k.gonder({ v: 1, id: 'k2', method: 'test.olustur', params: {} });
    k.gonder({ v: 1, id: 'k3', method: 'test.merhaba', params: {} });
    expect(await k.bul(idIle('k1'))).toEqual({ id: 'k1', ok: true, result: { izin: true }, modRev: 0 });
    for (const id of ['k2', 'k3']) {
      expect(await k.bul(idIle(id))).toEqual({ id, ok: false, hata: { kod: 'yetkisiz', mesaj: expect.any(String) }, modRev: 0 });
    }
    const u = await dogrulanmis('ui');
    u.gonder({ v: 1, id: 'u1', method: 'kanca.onayIste', params: {} });
    expect(await u.bul(idIle('u1'))).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
  });

  it('süresi dolan ya da iptal edilen kanca token’ı reddedilir', async () => {
    const eski = sunucu.kancaTokenUret('kosu-1', 500);
    saat += 501;
    const a = await istemci('kanca', eski);
    await a.kapanmayiBekle();
    expect(a.satirlar).toEqual([]);
    const iptal = sunucu.kancaTokenUret('kosu-2', 60_000);
    sunucu.kancaTokenIptal('kosu-2');
    const b = await istemci('kanca', iptal);
    await b.kapanmayiBekle();
    expect(b.satirlar).toEqual([]);
  });
});

describe('IPC sunucusu — istekler', () => {
  it('doğru token ile metot çağrılır; yanıt sözleşmeye uyar ve modRev taşır', async () => {
    const i = await dogrulanmis();
    i.gonder({ v: 1, id: 'r1', method: 'test.merhaba', params: null });
    const yanit = await i.bul(idIle('r1'));
    expect(YanitSemasi.parse(yanit)).toEqual({ id: 'r1', ok: true, result: { rol: 'ui', merhaba: true }, modRev: 0 });
  });

  it('bilinmeyen ve kayıtsız metot bilinmeyen_metod döner', async () => {
    const i = await dogrulanmis();
    i.gonder({ v: 1, id: 'b1', method: 'yok.boyle', params: {} });
    i.gonder({ v: 1, id: 'b2', method: 'test.kayitsiz', params: {} });
    for (const id of ['b1', 'b2']) {
      expect(await i.bul(idIle(id))).toMatchObject({ ok: false, hata: { kod: 'bilinmeyen_metod' } });
    }
  });

  it('bozuk istek gecersiz_istek döner (okunamayan kimlik null), bağlantı açık kalır', async () => {
    const i = await dogrulanmis();
    i.gonder('{bozuk\n');
    i.gonder({ v: 2, id: 'g1', method: 'test.merhaba', params: {} });
    i.gonder({ v: 1, id: 'g2', method: 'test.merhaba' });
    i.gonder({ v: 1, id: 'g3', method: 'test.merhaba', params: {} });
    const s = await i.bekle(5);
    expect(YanitSemasi.parse(s[1])).toEqual({ id: null, ok: false, hata: { kod: 'gecersiz_istek', mesaj: expect.any(String) }, modRev: 0 });
    for (const satir of s.slice(1)) expect(YanitSemasi.safeParse(satir).success).toBe(true);
    expect(s).toContainEqual({ id: 'g1', ok: false, hata: { kod: 'gecersiz_istek', mesaj: expect.any(String) }, modRev: 0 });
    expect(s).toContainEqual({ id: 'g2', ok: false, hata: { kod: 'gecersiz_istek', mesaj: expect.any(String) }, modRev: 0 });
    expect(s).toContainEqual({ id: 'g3', ok: true, result: { rol: 'ui', merhaba: true }, modRev: 0 });
    expect(i.kapali).toBe(false);
  });

  it('IpcHatasi kodu iletilir; iç hata ayrıntısı sızmaz', async () => {
    const i = await dogrulanmis();
    i.gonder({ v: 1, id: 'h1', method: 'test.hata', params: {} });
    i.gonder({ v: 1, id: 'h2', method: 'test.icHata', params: {} });
    expect(await i.bul(idIle('h1'))).toEqual({ id: 'h1', ok: false, hata: { kod: 'gorev_yok', mesaj: 'Görev bulunamadı' }, modRev: 0 });
    expect(await i.bul(idIle('h2'))).toEqual({ id: 'h2', ok: false, hata: { kod: 'ic_hata', mesaj: 'İç hata' }, modRev: 0 });
    expect(JSON.stringify(i.satirlar)).not.toContain('/gizli/yol');
  });

  it('1 MB’ı aşan satır asiri_buyuk (id null) ile bağlantıyı kapatır', async () => {
    const i = await dogrulanmis();
    i.gonder(`{"v":1,"id":"x","method":"test.merhaba","params":"${'a'.repeat(1024 * 1024)}"}\n`);
    await i.kapanmayiBekle();
    expect(YanitSemasi.parse(i.satirlar[1])).toEqual({ id: null, ok: false, hata: { kod: 'asiri_buyuk', mesaj: expect.any(String) }, modRev: 0 });
    expect(i.satirlar).toHaveLength(2);
  });

  it('el sıkışmasız 1 MB’ı aşan veri sessizce kapatılır', async () => {
    const i = await Istemci.ac(soketYolu);
    istemciler.push(i);
    i.gonder('a'.repeat(1024 * 1024 + 10));
    await i.kapanmayiBekle();
    expect(i.satirlar).toEqual([]);
  });

  it('aynı metodu iki kez kaydetmek hatadır', () => {
    expect(() => sunucu.metotKaydet(tm('test.merhaba'), () => null, { sonuc: BOS })).toThrow();
  });

  it('kapat açık bağlantıları koparır ve soketi siler', async () => {
    const i = await dogrulanmis();
    await sunucu.kapat();
    await i.kapanmayiBekle();
    await expect(stat(soketYolu)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('IPC sunucusu — 2. tur bulguları', () => {
  // Bulgu ipc/sunucu.ts:187 ve :112 — kanca yetkisi her istekte; iptal açık bağlantıyı koparır.
  it('el sıkışmış kanca bağlantısı token iptal edilince kopar; yeni istek işleyiciye ulaşmaz', async () => {
    let cagri = 0;
    const s2 = new IpcSunucusu({ soketYolu: join(dizin, 'k2', 'h.sock'), token: TOKEN, hostVersion: '9.9.9' });
    s2.metotKaydet(
      'kanca.onayIste',
      () => {
        cagri++;
        return { izin: true };
      },
      { roller: ['kanca'] },
    );
    await s2.dinle();
    try {
      const k = await Istemci.ac(join(dizin, 'k2', 'h.sock'));
      istemciler.push(k);
      k.gonder({ protocolVersion: PROTOKOL_SURUMU, token: s2.kancaTokenUret('kosu-9', 60_000), rol: 'kanca' });
      k.gonder({ v: 1, id: 'a', method: 'kanca.onayIste', params: {} });
      expect(await k.bul(idIle('a'))).toMatchObject({ ok: true });
      s2.kancaTokenIptal('kosu-9');
      await k.kapanmayiBekle();
      k.gonder({ v: 1, id: 'b', method: 'kanca.onayIste', params: {} });
      expect(cagri).toBe(1);
      expect(k.satirlar.find(idIle('b'))).toBeUndefined();
    } finally {
      await s2.kapat();
    }
  });

  it('el sıkışmadan sonra süresi dolan kanca token’ı sonraki istekte bağlantıyı kapatır', async () => {
    const k = await dogrulanmis('kanca', sunucu.kancaTokenUret('kosu-7', 500));
    k.gonder({ v: 1, id: 'k1', method: 'kanca.onayIste', params: {} });
    expect(await k.bul(idIle('k1'))).toMatchObject({ ok: true });
    saat += 501;
    k.gonder({ v: 1, id: 'k2', method: 'kanca.onayIste', params: {} });
    await k.kapanmayiBekle();
    expect(k.satirlar.find(idIle('k2'))).toBeUndefined();
  });

  // Bulgu rpc.ts:91 — sonuç metot sözleşmesiyle doğrulanır; sınıfsız kişisel alan çıkmaz.
  it('sözleşmeye uymayan sonuç ic_hata olur ve içeriği sokete çıkmaz', async () => {
    const s2 = new IpcSunucusu({ soketYolu: join(dizin, 'r2', 'h.sock'), token: TOKEN, hostVersion: '9.9.9' });
    s2.metotKaydet('ofis.durum', () => ({
      hostVersion: '1', protocolVersion: 1, lastEventId: 0, kayitModu: false, ilac: 'kanarya-ilac-77',
    }));
    await s2.dinle();
    try {
      const i = await Istemci.ac(join(dizin, 'r2', 'h.sock'));
      istemciler.push(i);
      i.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
      i.gonder({ v: 1, id: 'd', method: 'ofis.durum', params: {} });
      expect(await i.bul(idIle('d'))).toEqual({ id: 'd', ok: false, hata: { kod: 'ic_hata', mesaj: 'İç hata' }, modRev: 0 });
      expect(JSON.stringify(i.satirlar)).not.toContain('kanarya-ilac-77');
    } finally {
      await s2.kapat();
    }
  });

  it('sözleşmesiz metot şemasız kaydedilemez; sözleşmedeki şema geçersiz kılınamaz', () => {
    expect(() => sunucu.metotKaydet(tm('test.sozlesmesiz'), () => null)).toThrow(/sözleşmesi yok/);
    expect(() => sunucu.metotKaydet('olay.abone', () => null, { sonuc: { sema: z.unknown(), adIcermez: true } })).toThrow(
      /geçersiz kılınamaz/,
    );
  });
});
