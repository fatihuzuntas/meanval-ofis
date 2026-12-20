import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OlayCercevesiSemasi, YanitSemasi, type Olay, type OlayCercevesi } from '@ofis/contracts';
import { BAGLANTI_BASINA_ABONELIK } from '../src/ipc/metotlar.js';
import { tokenOku } from '../src/ipc/token.js';
import { hostBaslat, type CalisanHost } from '../src/main.js';
import { idIle, Istemci } from './yardimci/istemci.js';

let dizin: string;
let host: CalisanHost;
let token: string;
const istemciler: Istemci[] = [];

const metin = (seq: number, text = `m${seq}`): Olay => ({
  type: 'text', provider: 'demo', accountId: 'h', runId: 'r', seq, ts: 1, text,
});

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'oa-'));
  host = await hostBaslat({ veri: join(dizin, 'v'), takmaAdlar: () => ({ Selvi: 'Proje-A' }) });
  token = await tokenOku(host.yollar.veri);
});

afterEach(async () => {
  for (const i of istemciler.splice(0)) i.soket.destroy();
  await host.kapat();
  await rm(dizin, { recursive: true, force: true });
});

async function baglan(): Promise<Istemci> {
  const i = await Istemci.ac(host.yollar.hostSock);
  istemciler.push(i);
  i.gonder({ protocolVersion: 1, token, rol: 'ui' });
  await i.bekle(1);
  return i;
}

const cerceveler = (i: Istemci): OlayCercevesi[] =>
  i.satirlar.filter((s) => OlayCercevesiSemasi.safeParse(s).success).map((s) => OlayCercevesiSemasi.parse(s));

async function cerceveBekle(i: Istemci, n: number): Promise<OlayCercevesi[]> {
  while (cerceveler(i).length < n) await i.bekle(i.satirlar.length + 1);
  return cerceveler(i);
}

describe('olay.abone', () => {
  it('önce yanıt, sonra afterEventId sonrası geçmiş, sonra canlı; boşluk ve çift yok', async () => {
    for (let s = 1; s <= 3; s++) host.yazici.yaz(metin(s));
    host.yazici.flush();
    const i = await baglan();
    i.gonder({ v: 1, id: 'a', method: 'olay.abone', params: { afterEventId: 1 } });
    // Abonelik kurulurken araya giren yazım da kaybolmamalı.
    host.yazici.yaz(metin(4));
    const yanit = YanitSemasi.parse(await i.bul(idIle('a')));
    if (!yanit.ok) throw new Error('abone başarısız');
    const { abonelikId } = yanit.result as { abonelikId: string };
    const yanitSirasi = i.satirlar.indexOf(i.satirlar.find(idIle('a')));
    host.yazici.yaz(metin(5));
    const gelen = await cerceveBekle(i, 4);
    expect(gelen.map((c) => c.olay.id)).toEqual([2, 3, 4, 5]);
    expect(gelen.every((c) => c.abonelikId === abonelikId && c.modRev === 0)).toBe(true);
    // Hiçbir çerçeve yanıttan önce gelmez.
    expect(i.satirlar.findIndex((s) => OlayCercevesiSemasi.safeParse(s).success)).toBeGreaterThan(yanitSirasi);
  });

  it('ofis.durum lastEventId ile abone olunca tam sonraki olaylar gelir', async () => {
    host.yazici.yaz(metin(1));
    host.yazici.flush();
    const i = await baglan();
    i.gonder({ v: 1, id: 'd', method: 'ofis.durum', params: {} });
    const durum = YanitSemasi.parse(await i.bul(idIle('d')));
    const lastEventId = durum.ok ? (durum.result as { lastEventId: number }).lastEventId : -1;
    expect(lastEventId).toBe(1);
    host.yazici.yaz(metin(2));
    host.yazici.flush();
    i.gonder({ v: 1, id: 'a', method: 'olay.abone', params: { afterEventId: lastEventId } });
    expect((await cerceveBekle(i, 1)).map((c) => c.olay.id)).toEqual([2]);
  });

  it('bağlantı kapanınca abonelik kalkar; geçersiz parametre gecersiz_istek', async () => {
    const i = await baglan();
    i.gonder({ v: 1, id: 'x', method: 'olay.abone', params: { afterEventId: -1 } });
    expect(await i.bul(idIle('x'))).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
    i.gonder({ v: 1, id: 'a', method: 'olay.abone', params: { afterEventId: 0 } });
    await i.bul(idIle('a'));
    await new Promise<void>((coz) => setImmediate(coz));
    expect(host.yazici.aboneSayisi).toBe(1);
    i.soket.destroy();
    for (let n = 0; n < 50 && host.yazici.aboneSayisi > 0; n++) await new Promise((coz) => setTimeout(coz, 10));
    expect(host.yazici.aboneSayisi).toBe(0);
  });

  it('kayıt modu açılınca çerçeveler yeni modRev taşır ve takma ad uygulanır', async () => {
    const i = await baglan();
    i.gonder({ v: 1, id: 'a', method: 'olay.abone', params: { afterEventId: 0 } });
    await i.bul(idIle('a'));
    // Kayıt modu RPC'si kaldırıldı (K1); süzgeç birim düzeyinde zorla açılır.
    expect(host.sunucu.kayitModu.ayarla(true)).toEqual({ acik: true, rev: 1 });
    // Kayıt modunda ofis olayı izin listesiyle kurulur: kimlik alanı takma ada döner, serbest `ad` düşer.
    host.yazici.yaz({ type: 'proje.durum', ts: 1, projeId: 'Selvi', ad: 'Selvi deposunda iş' } as Olay);
    host.yazici.yaz(metin(1, 'Selvi govdesi'));
    // İlk çerçeve mod geçişinin içeriksiz bildirimi (D4 abonelik.ts:65), ardından ofis ve koşu olayı.
    const [mod, c, govde] = await cerceveBekle(i, 3);
    expect(mod?.olay).toMatchObject({ type: 'kayitModu.degisti' });
    expect(mod?.modRev).toBe(1);
    expect(c?.modRev).toBe(1);
    expect(JSON.stringify(c)).toContain('Proje-A');
    expect(JSON.stringify(c)).not.toContain('Selvi');
    // Koşu metni kayıt modunda govdesiz gider.
    expect(govde?.olay).toMatchObject({ type: 'text', text: '' });
  });
});

describe('olay.abone — 2. tur (bulgu olayYazici.ts:111)', () => {
  it('olay.aboneIptal aboneliği kaldırır; başka bağlantının aboneliği iptal edilemez', async () => {
    const i = await baglan();
    const j = await baglan();
    i.gonder({ v: 1, id: 'a', method: 'olay.abone', params: { afterEventId: 0 } });
    const yanit = YanitSemasi.parse(await i.bul(idIle('a')));
    const abonelikId = yanit.ok ? (yanit.result as { abonelikId: string }).abonelikId : '';
    await new Promise<void>((coz) => setImmediate(coz));
    expect(host.yazici.aboneSayisi).toBe(1);
    j.gonder({ v: 1, id: 'j', method: 'olay.aboneIptal', params: { abonelikId } });
    expect(await j.bul(idIle('j'))).toMatchObject({ ok: true, result: { iptal: false } });
    expect(host.yazici.aboneSayisi).toBe(1);
    i.gonder({ v: 1, id: 'c', method: 'olay.aboneIptal', params: { abonelikId } });
    expect(await i.bul(idIle('c'))).toMatchObject({ ok: true, result: { iptal: true } });
    expect(host.yazici.aboneSayisi).toBe(0);
    host.yazici.yaz(metin(1));
    host.yazici.flush();
    await new Promise((coz) => setTimeout(coz, 20));
    expect(cerceveler(i)).toEqual([]);
  });

  it('bağlantı başına abonelik sınırı aşılamaz (yeniden çizimde host aboneliği birikmez)', async () => {
    const i = await baglan();
    for (let n = 0; n < BAGLANTI_BASINA_ABONELIK; n++) {
      i.gonder({ v: 1, id: `a${n}`, method: 'olay.abone', params: { afterEventId: 0 } });
      expect(await i.bul(idIle(`a${n}`))).toMatchObject({ ok: true });
    }
    i.gonder({ v: 1, id: 'fazla', method: 'olay.abone', params: { afterEventId: 0 } });
    expect(await i.bul(idIle('fazla'))).toMatchObject({ ok: false, hata: { kod: 'asiri_abonelik' } });
    await new Promise<void>((coz) => setImmediate(coz));
    expect(host.yazici.aboneSayisi).toBe(BAGLANTI_BASINA_ABONELIK);
  });
});
