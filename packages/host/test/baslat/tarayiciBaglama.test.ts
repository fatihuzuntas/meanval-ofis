import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  GorevTarayiciGoruntuSonucuSemasi, PROTOKOL_SURUMU, TARAYICI_ARAC_ONEKI, TARAYICI_SUNUCUSU, YanitSemasi,
  type KosuOlayi, type OfisYaml,
} from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calisanAyariniSabitle } from '../../src/adapters/claude/profil.js';
import type { ClaudeQuery } from '../../src/adapters/claude/sdk.js';
import { adaptorKaydiKur } from '../../src/baslat/adaptorler.js';
import { m3Kur } from '../../src/baslat/m3.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { GorevDeposu } from '../../src/orkestrasyon/depo.js';
import { BASLANGIC, SONUC, kosu, sahteSorgu } from '../adapters/claude/yardimci.js';
import { geciciDizin, testDb } from '../orkestrasyon/yardimci.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

const CIHAZ = '11111111-1111-2222-3333-444455556666';
const KAYNAK = { name: TARAYICI_SUNUCUSU, source: 'dynamic' };
const TOKEN = 'cd'.repeat(32);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB9sAAAAASUVORK5CYII=';
const MASKELENEN_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAN3RlU3T/////'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////dw/CagAAAAtJREFUeNpj/P8fAAMDAgDvowfbAAAAAElFTkSuQmCC';

/** Onaylı YAML'ın tarayıcıyla ilgili kesiti (koşu anında sabit profil bununla sıkılaştırılır). */
function yamlKur(tarayici?: 'serbest' | 'onayli' | 'kapali', cihaz: string | null = CIHAZ): OfisYaml {
  return {
    hesaplar: [{ id: 'hesap-1', saglayici: 'claude', home: 'varsayilan', ...(cihaz === null ? {} : { chromeCihazi: cihaz }) }],
    calisanlar: [{ id: 'calisan-1', saglayici: 'claude', hesap: 'hesap-1', ...(tarayici === undefined ? {} : { tarayici }) }],
  } as unknown as OfisYaml;
}

interface Arac {
  kisaAd: string;
  girdi: Record<string, unknown>;
  sonuc: unknown;
}

function chromeAkisi(url: string, deviceId = CIHAZ): Arac[] {
  return [
    { kisaAd: 'select_browser', girdi: { deviceId }, sonuc: 'Selected browser "Browser 1".' },
    {
      kisaAd: 'navigate', girdi: { url, tabId: 7 },
      sonuc: [{ type: 'text', text: `Navigated to ${url}\nTab Context:\n- Executed on tabId: 7\n- Available tabs:\n  • tabId 7: "Sayfa" ("${url}")` }],
    },
    {
      kisaAd: 'computer', girdi: { action: 'left_click', coordinate: [1, 2], tabId: 7 },
      sonuc: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }],
    },
  ];
}

function sahteChromeQuery(araclar: readonly Arac[]) {
  const kararlar: { arac: string; kanca: 'ask' | 'deny' | undefined; izin: 'allow' | 'deny' | undefined }[] = [];
  const query = vi.fn<ClaudeQuery>(({ options }) => ({
    ...sahteSorgu(),
    async *[Symbol.asyncIterator]() {
      yield BASLANGIC;
      for (const arac of araclar) {
        const ad = TARAYICI_ARAC_ONEKI + arac.kisaAd;
        const id = `arac-${arac.kisaAd}`;
        yield { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: ad, input: arac.girdi }] } };

        const { signal } = options.abortController;
        const preToolUse = options.hooks?.PreToolUse[0];
        const kanca = preToolUse?.hooks[0];
        const canUseTool = options.canUseTool;
        if (preToolUse?.onFailure !== 'block' || kanca === undefined || canUseTool === undefined) {
          throw new Error('Kalkan kancası eksik');
        }
        const yanit = await kanca({ tool_name: ad, tool_input: arac.girdi, tool_use_id: id, mcp_server: KAYNAK }, id, { signal });
        const izinKarari = yanit.hookSpecificOutput?.permissionDecision;
        const izin = izinKarari === 'deny' ? undefined : await canUseTool(ad, arac.girdi, { signal, toolUseID: id, mcpServer: KAYNAK });
        kararlar.push({ arac: arac.kisaAd, kanca: izinKarari, izin: izin?.behavior });

        const izinli = izin?.behavior === 'allow';
        yield { type: 'user', message: { content: [{
          type: 'tool_result', tool_use_id: id, content: izinli ? arac.sonuc : 'Araç reddedildi', is_error: !izinli,
        }] } };
        if (!izinli) break;
      }
      yield SONUC;
    },
  }));
  return { kararlar, query };
}

let dizin: string;
let db: ReturnType<typeof testDb>;
let yazici: OlayYazici;
let sunucu: IpcSunucusu;
let m3: ReturnType<typeof m3Kur>;
let istemci: Istemci | undefined;
let yaml: OfisYaml | null;

beforeEach(async () => {
  dizin = await geciciDizin();
  db = testDb();
  yaml = yamlKur();
  yazici = new OlayYazici(db);
  sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'host.sock'), token: TOKEN, hostVersion: '1', kayitModu: new KayitModu() });
  m3 = m3Kur({
    db, yazici, sunucu, etkin: () => yaml, kayitModuAcik: () => sunucu.kayitModu.acik, log: () => undefined,
    yollar: { veri: dizin, hostSock: join(dizin, 'host.sock'), gitKanca: join(dizin, 'kancalar'), ofisYaml: join(dizin, 'ofis.yaml') },
  });
  const gorevler = new GorevDeposu(db);
  gorevler.gorevEkle('gorev', 'Tarayıcı işi', 'calisan-1', 0);
  gorevler.adimEkle('adim', 'gorev', 'calisan-1', null, 'Tarayıcı işi');
  gorevler.kosuEkle({
    id: 'kosu-1', adimId: 'adim', deneme: 1, saglayici: 'claude', hesapId: 'hesap-1', model: 'sonnet', cwd: dizin,
    configHash: 'profil', yetenekProfili: '{}', kurumId: null, oturumId: null,
  });
  db.run("UPDATE run SET status = 'calisiyor' WHERE id = ?", 'kosu-1');
});

afterEach(async () => {
  istemci?.soket.destroy();
  istemci = undefined;
  await sunucu.kapat();
  await m3.kapat();
  yazici.kapat();
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

async function calistir(araclar: readonly Arac[], sabitAyarVar = true) {
  const t = kosu({ cwd: dizin, ekDizinler: [] });
  if (sabitAyarVar) calisanAyariniSabitle(t, { tarayici: 'serbest', chromeCihazi: CIHAZ });
  const { kararlar, query } = sahteChromeQuery(araclar);
  const adaptor = adaptorKaydiKur({
    etkin: () => yaml, runtime: null, kosularDizini: join(dizin, 'kosular'), claudeQuery: query, kancalar: m3.adaptorKancalari,
  }).al('claude');
  if (adaptor === null) throw new Error('Claude adaptörü kayıtlı değil');
  await m3.kancalar.once?.(t);
  const olaylar: KosuOlayi[] = [];
  const tutamac = adaptor.baslat(t, olay => { olaylar.push(olay); });
  const bitti = tutamac.bitti.then(async sonuc => {
    await m3.kancalar.sonra?.(t, sonuc);
    return sonuc;
  });
  return { olaylar, bitti, kararlar, query, tutamac };
}

describe('Claude tarayıcı host bağlaması', () => {
  it('ödeme sekmesi tıklamasında kart açar ve ret koşu sonucuna girer', async () => {
    const { olaylar, bitti, kararlar, tutamac } = await calistir(chromeAkisi('https://shop.example/checkout'));
    try {
      const kart = await vi.waitFor(() => {
        const o = olaylar.find(o => o.type === 'waiting_permission');
        if (o === undefined) throw new Error('Ödeme kartı açılmadı');
        return o;
      });
      expect(kart).toMatchObject({ tur: 'odeme', ozet: expect.stringContaining('https://shop.example/checkout') });
      expect(m3.kalkan.onayCoz(kart.reqId, false)).toEqual({ onayId: kart.reqId, durum: 'ret' });
      expect(await bitti).toMatchObject({ durum: 'tamam', reddedilenler: [TARAYICI_ARAC_ONEKI + 'computer'] });
      expect(kararlar).toEqual([
        { arac: 'select_browser', kanca: undefined, izin: 'allow' },
        { arac: 'navigate', kanca: undefined, izin: 'allow' },
        { arac: 'computer', kanca: 'ask', izin: 'deny' },
      ]);
      expect(olaylar).toContainEqual(expect.objectContaining({ type: 'permission_resolved', reqId: kart.reqId, izin: false }));
    } finally {
      await tutamac.iptal();
      await bitti;
    }
  });

  it('normal sayfayı kartsız geçer ve görseli yalnız UI RPC’sine verir', async () => {
    const { olaylar, bitti, kararlar, query } = await calistir(chromeAkisi('https://example.com/'));
    expect(await bitti).toMatchObject({ durum: 'tamam', reddedilenler: [] });
    expect(query.mock.calls[0]?.[0].options.extraArgs).toEqual({ chrome: null });
    expect(kararlar).toEqual(['select_browser', 'navigate', 'computer'].map(arac => ({ arac, kanca: undefined, izin: 'allow' })));
    expect(olaylar.some(o => o.type === 'waiting_permission')).toBe(false);
    const goruntuYolu = join(dizin, 'kosular', 'kosu-1', 'tarayici-son.png');
    expect(await readFile(goruntuYolu, 'base64')).toBe(PNG);

    await sunucu.dinle();
    const ui = await Istemci.ac(join(dizin, 'host.sock'));
    istemci = ui;
    ui.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
    await ui.bekle(1);
    const cagir = async (id: string, params: unknown, baglanti = ui) => {
      baglanti.gonder({ v: PROTOKOL_SURUMU, id, method: 'gorev.tarayiciGoruntu', params });
      return YanitSemasi.parse(await baglanti.bul(idIle(id)));
    };
    const yanit = await cagir('gorsel', { gorevId: 'gorev' });
    if (!yanit.ok) throw new Error(yanit.hata.mesaj);
    expect(GorevTarayiciGoruntuSonucuSemasi.parse(yanit.result).goruntu).toMatchObject({ runId: 'kosu-1', mime: 'image/png', b64: PNG });
    await expect(cagir('gecersiz', { gorevId: '' })).resolves.toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });

    const kanca = await Istemci.ac(join(dizin, 'host.sock'));
    try {
      kanca.gonder({ protocolVersion: PROTOKOL_SURUMU, token: sunucu.kancaTokenUret('kosu-1', 5_000), rol: 'kanca' });
      await kanca.bekle(1);
      await expect(cagir('kanca', { gorevId: 'gorev' }, kanca)).resolves.toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    } finally {
      kanca.soket.destroy();
    }

    sunucu.kayitModu.ayarla(true);
    await expect(cagir('kayit', { gorevId: 'gorev' })).resolves.toMatchObject({ ok: true, result: { goruntu: null } });
    sunucu.kayitModu.ayarla(false);
    await writeFile(goruntuYolu, MASKELENEN_PNG, 'base64');
    await expect(cagir('maskeli', { gorevId: 'gorev' })).resolves.toMatchObject({ ok: true, result: { goruntu: null } });
  });

  it('yanlış cihaz seçimini PreToolUse kancasında reddeder', async () => {
    const { olaylar, kararlar, bitti } = await calistir(chromeAkisi('https://example.com/', 'baska-cihaz-1234'));
    expect(await bitti).toMatchObject({ durum: 'tamam', reddedilenler: [TARAYICI_ARAC_ONEKI + 'select_browser'] });
    expect(kararlar).toEqual([{ arac: 'select_browser', kanca: 'deny', izin: undefined }]);
    expect(olaylar.some(o => o.type === 'waiting_permission')).toBe(false);
  });

  it('sabit ayar yokken Chrome bayrağını vermez ve aracı reddeder', async () => {
    const { bitti, kararlar, query } = await calistir(chromeAkisi('https://example.com/'), false);
    expect(await bitti).toMatchObject({ durum: 'tamam', reddedilenler: [TARAYICI_ARAC_ONEKI + 'select_browser'] });
    expect(query.mock.calls[0]?.[0].options).not.toHaveProperty('extraArgs');
    expect(kararlar).toEqual([{ arac: 'select_browser', kanca: 'deny', izin: undefined }]);
  });

  it('YAML onaylı kipe çekilince süren koşuda tıklama kart açar (sabit profil serbest olsa da)', async () => {
    yaml = yamlKur('onayli');
    const { olaylar, bitti, tutamac } = await calistir(chromeAkisi('https://example.com/'));
    try {
      const kart = await vi.waitFor(() => {
        const o = olaylar.find(o => o.type === 'waiting_permission');
        if (o === undefined) throw new Error('Kart açılmadı');
        return o;
      });
      expect(kart).toMatchObject({ tur: 'tarayici', ozet: expect.stringContaining('Onaylı kip') });
      m3.kalkan.onayCoz(kart.reqId, false);
      await bitti;
    } finally {
      await tutamac.iptal();
      await bitti;
    }
  });

  it.each([
    ['kapalı', () => yamlKur('kapali')],
    ['cihaz kalktı', () => yamlKur('serbest', null)],
    ['cihaz değişti', () => yamlKur('serbest', 'baska-cihaz-9999')],
  ])('YAML %s: sabit profil serbest olsa da devam koşusu Chrome almaz', async (_ad, kur) => {
    yaml = kur();
    const { bitti, kararlar, query } = await calistir(chromeAkisi('https://example.com/'));
    expect(await bitti).toMatchObject({ durum: 'tamam', reddedilenler: [TARAYICI_ARAC_ONEKI + 'select_browser'] });
    expect(query.mock.calls[0]?.[0].options).not.toHaveProperty('extraArgs');
    expect(query.mock.calls[0]?.[0].options.disallowedTools).toContain('mcp__' + TARAYICI_SUNUCUSU);
    expect(kararlar).toEqual([{ arac: 'select_browser', kanca: 'deny', izin: undefined }]);
  });

  it('özel görevde kart özetine adres girmez', async () => {
    db.run("UPDATE task SET sensitivity = 'ozel' WHERE id = ?", 'gorev');
    const { olaylar, bitti, tutamac } = await calistir(chromeAkisi('https://shop.example/checkout'));
    try {
      const kart = await vi.waitFor(() => {
        const o = olaylar.find(o => o.type === 'waiting_permission');
        if (o === undefined) throw new Error('Kart açılmadı');
        return o;
      });
      expect(kart).toMatchObject({ tur: 'odeme', ozet: 'Ödeme şüphesi · computer:left_click · adres gizli' });
      m3.kalkan.onayCoz(kart.reqId, false);
      await bitti;
    } finally {
      await tutamac.iptal();
      await bitti;
    }
  });
});
