import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { redact, type GorevOlusturParams } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor, type ClaudeAdaptorSecenekleri } from '../../src/adapters/claude/claudeAdaptor.js';
import type { ClaudeQuery } from '../../src/adapters/claude/sdk.js';
import { PROFIL_DOSYASI } from '../../src/orkestrasyon/profil.js';
import { akisQuery, asistan, INIT, kesilmis, sonuc, tik } from '../adapters/claude/akisYardimci.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, SAHTE_SIR, type Kurulum } from './yardimci.js';

type SahteAkis = ReturnType<typeof akisQuery>;

const MESAJ = 'Önce doğrulamayı çalıştır.';
const akislar: SahteAkis[] = [];
let dizin: string;
let kurulum: Kurulum | undefined;

beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await kurulum?.servis.durdur();
  await Promise.all(akislar.splice(0).map(akis => akis.bitir()));
  kurulum?.yazici.kapat();
  kurulum?.db.kapat();
  kurulum = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

function sahteAkis(sec?: Parameters<typeof akisQuery>[0]): SahteAkis {
  const akis = akisQuery(sec);
  akislar.push(akis);
  return akis;
}

async function gorevBaslat(
  ilk: SahteAkis, {
    query = ilk.query, kalkan, sensitivity = 'is',
  }: Pick<ClaudeAdaptorSecenekleri, 'kalkan'> & { query?: ClaudeQuery; sensitivity?: GorevOlusturParams['sensitivity'] } = {},
) {
  const veri = await ofisYaml(dizin);
  if (kalkan !== undefined) {
    const yazar = veri.calisanlar?.find(calisan => calisan.id === 'yazar');
    if (yazar === undefined) throw new Error('Yazar çalışanı bulunamadı');
    yazar.kalkan = 'acik';
  }
  const adaptor = new ClaudeAdaptor({ query, akisGirdisi: true, ...(kalkan === undefined ? {} : { kalkan }) });
  const k = await kur(dizin, kayit(adaptor), {}, veri);
  kurulum = k;
  await k.servis.baslat();
  const { gorevId, kosuId } = await k.servis.olustur({ calisanId: 'yazar', prompt: 'İşi tamamla.', sensitivity });
  await bekle(() => ilk.alinan.length === 1);
  await ilk.it(INIT, asistan('İşe başladım.'));
  await bekle(() => durum(k.db, kosuId) === 'calisiyor');
  return { ...k, gorevId, kosuId };
}

function ikiKosulukQuery(ilk: SahteAkis, devam: SahteAkis) {
  return vi.fn<ClaudeQuery>(() => { throw new Error('Beklenmeyen Query çağrısı'); })
    .mockImplementationOnce(ilk.query).mockImplementationOnce(devam.query);
}

describe('Claude akış girdisi ve orkestrasyon müdahaleleri', () => {
  it('a) ara mesajı redakte iletir, rapora ekler ve tek started/done üretir', async () => {
    const akis = sahteAkis();
    const { servis, db, olaylar, gorevId, kosuId } = await gorevBaslat(akis);
    const mesaj = `${MESAJ} ${SAHTE_SIR}`;

    expect(servis.mesaj({ gorevId, kosuId, mesaj })).toEqual({ gorevId, kosuId, iletildi: true });
    await bekle(() => akis.alinan.length === 2);
    expect(akis.alinan[1]).toMatchObject({ type: 'user', message: { role: 'user', content: `Kullanıcının ara mesajı (iş sürerken):\n\n${redact(mesaj)}` } });

    await akis.it(sonuc('İlk tur.'), INIT, asistan('Doğrulama tamam.'), sonuc('İkinci tur.'));
    await akis.bitir();
    await bekle(() => servis.depo.gorev(gorevId)?.status === 'bitti');
    expect(durum(db, kosuId)).toBe('bitti');
    const kosuOlaylari = olaylar().filter(olay => olay.run_id === kosuId);
    expect(kosuOlaylari.filter(olay => olay.type === 'started')).toHaveLength(1);
    expect(kosuOlaylari.filter(olay => olay.type === 'done')).toHaveLength(1);
    expect(kosuOlaylari.filter(olay => olay.type === 'bilgi').map(olay => JSON.parse(olay.payload) as unknown))
      .toMatchObject([{ tur: 'mesaj' }]);
    const rapor = await readFile(join(dizin, 'veri', 'ciktilar', gorevId, 'rapor.md'), 'utf8');
    expect(rapor).toContain(`### Kullanıcının ara mesajı\n\n> ${redact(mesaj)}`);
    expect(rapor).toContain('İkinci tur.');
    expect(rapor).not.toContain(SAHTE_SIR);
    expect(JSON.stringify(kosuOlaylari)).not.toContain(SAHTE_SIR);
    expect(JSON.stringify(akis.alinan)).not.toContain(SAHTE_SIR);
  });

  it('b) kesilmiş turdan sonra aynı koşu ve oturumda hatasız tamamlar', async () => {
    const akis = sahteAkis();
    const { servis, db, olaylar, gorevId, kosuId } = await gorevBaslat(akis);

    expect(await servis.yonlendir({ gorevId, mesaj: MESAJ })).toMatchObject({ yol: 'canli', kosuId });
    expect(akis.interrupt).toHaveBeenCalledTimes(1);
    await tik();
    expect(akis.alinan).toHaveLength(1);
    await akis.it(kesilmis('aborted_streaming'));
    await bekle(() => akis.alinan.length === 2);
    expect(akis.alinan[1]?.message.content).toContain(MESAJ);

    await akis.it(INIT, asistan('Yönlendirmeyi uyguladım.'), sonuc('Tamam.'));
    await akis.bitir();
    await bekle(() => servis.depo.gorev(gorevId)?.status === 'bitti');
    expect(db.all('SELECT id, status, session_id FROM run')).toEqual([{ id: kosuId, status: 'bitti', session_id: INIT.session_id }]);
    expect(akis.query).toHaveBeenCalledTimes(1);
    const kosuOlaylari = olaylar().filter(olay => olay.run_id === kosuId);
    expect(kosuOlaylari.filter(olay => olay.type === 'error')).toHaveLength(0);
    expect(kosuOlaylari.filter(olay => olay.type === 'bilgi').map(olay => JSON.parse(olay.payload) as unknown))
      .toContainEqual(expect.objectContaining({ tur: 'kesildi' }));
  });

  it('c) interrupt reddedilirse eski koşuyu iptal edip aynı oturumu yeni Query ile sürdürür', async () => {
    const ilk = sahteAkis({ interrupt: () => Promise.reject(new Error('Kesme reddedildi')) });
    const devam = sahteAkis();
    const query = ikiKosulukQuery(ilk, devam);
    const { servis, db, gorevId, kosuId } = await gorevBaslat(ilk, { query });

    const yeni = await servis.yonlendir({ gorevId, mesaj: MESAJ });
    expect(yeni).toMatchObject({ yol: 'yeni_kosu', oncekiKosuId: kosuId });
    expect(yeni.kosuId).not.toBe(kosuId);
    expect(durum(db, kosuId)).toBe('iptal');
    expect(ilk.interrupt).toHaveBeenCalledTimes(1);
    expect(ilk.alinan).toHaveLength(1);
    await bekle(() => devam.alinan.length === 1);
    expect(devam.secenekler()?.resume).toBe(INIT.session_id);
    expect(devam.alinan[0]?.message.content).toContain(MESAJ);
    await devam.it(INIT, sonuc('Devam tamam.'));
    await bekle(() => servis.depo.gorev(gorevId)?.status === 'bitti');
    expect(servis.depo.kosu(yeni.kosuId)).toMatchObject({ status: 'bitti', session_id: INIT.session_id });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('d) model değişikliği interrupt kullanmadan yeni profil açar ve eski profil.json dosyasını korur', async () => {
    const ilk = sahteAkis();
    const devam = sahteAkis();
    const { servis, db, gorevId, kosuId } = await gorevBaslat(ilk, { query: ikiKosulukQuery(ilk, devam) });
    const profilYolu = (id: string) => join(servis.kosularDizini, id, PROFIL_DOSYASI);
    const eskiProfil = await readFile(profilYolu(kosuId), 'utf8');
    expect(ilk.secenekler()?.model).toBe('fable');

    const yeni = await servis.yonlendir({ gorevId, mesaj: MESAJ, model: 'opus' });
    expect(yeni).toMatchObject({ yol: 'yeni_kosu', oncekiKosuId: kosuId });
    expect(yeni.kosuId).not.toBe(kosuId);
    expect(durum(db, kosuId)).toBe('iptal');
    expect(ilk.interrupt).not.toHaveBeenCalled();
    await bekle(() => devam.alinan.length === 1);
    expect(devam.secenekler()).toMatchObject({ model: 'opus', resume: INIT.session_id });
    expect(await readFile(profilYolu(kosuId), 'utf8')).toBe(eskiProfil);
    expect(JSON.parse(await readFile(profilYolu(yeni.kosuId), 'utf8')) as unknown)
      .toMatchObject({ model: 'opus', hesapId: 'claude-ana' });
    await devam.it(INIT, sonuc('Yeni modelle tamam.'));
    await bekle(() => servis.depo.gorev(gorevId)?.status === 'bitti');
  });

  it('e) iki turun kümülatif maliyetinde run.cost_usd son değeri alır', async () => {
    const akis = sahteAkis();
    const { servis, db, gorevId, kosuId } = await gorevBaslat(akis);
    servis.mesaj({ gorevId, kosuId, mesaj: MESAJ });
    await bekle(() => akis.alinan.length === 2);

    await akis.it(sonuc('İlk tur.', { total_cost_usd: 0.000138 }), INIT, sonuc('İkinci tur.', { total_cost_usd: 0.000420 }));
    await akis.bitir();
    await bekle(() => durum(db, kosuId) === 'bitti');
    expect(db.get('SELECT cost_usd FROM run WHERE id = ?', kosuId)).toEqual({ cost_usd: 0.000420 });
  });

  it('f) özel görevde ara mesajı reddeder ve Query girdisine eklemez', async () => {
    const akis = sahteAkis();
    const { servis, db, gorevId, kosuId } = await gorevBaslat(akis, { sensitivity: 'ozel' });

    expect(() => servis.mesaj({ gorevId, kosuId, mesaj: MESAJ })).toThrow(expect.objectContaining({ kod: 'mesaj_desteklenmiyor' }));
    await akis.it(sonuc('Tamam.'));
    await akis.bitir();
    await bekle(() => durum(db, kosuId) === 'bitti');
    expect(akis.alinan).toHaveLength(1);
  });

  it('g) ara mesaj sırasında kalkan onayı ve koşu beklemede kalır', async () => {
    const akis = sahteAkis();
    const kart = Promise.withResolvers<(izin: boolean) => void>();
    const kapandi = vi.fn();
    const { servis, db, olaylar, gorevId, kosuId } = await gorevBaslat(akis, { kalkan: {
      degerlendir: () => ({ tur: 'mcp.dis', ozet: 'Sahte araç onayı' }),
      onayAc: (_t, _reqId, _karar, _arac, coz) => kart.resolve(coz),
      onayKapat: kapandi,
    } });
    const sec = akis.secenekler();
    const eslesme = sec?.hooks?.PreToolUse[0];
    const kanca = eslesme?.hooks[0];
    if (sec?.canUseTool === undefined || kanca === undefined) throw new Error('Kalkan kancaları eksik');
    expect(eslesme?.onFailure).toBe('block');
    const arac = { command: 'sleep 2' };
    const aracSec = { signal: new AbortController().signal, toolUseID: 'arac-1' };
    expect(await kanca({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: arac }, 'arac-1', aracSec))
      .toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask' } });
    const yanit = sec.canUseTool('Bash', arac, aracSec);
    await bekle(() => durum(db, kosuId) === 'onay_bekliyor');

    expect(servis.mesaj({ gorevId, kosuId, mesaj: MESAJ })).toMatchObject({ iletildi: true });
    await bekle(() => akis.alinan.length === 2);
    expect(durum(db, kosuId)).toBe('onay_bekliyor');
    expect(kapandi).not.toHaveBeenCalled();
    expect(olaylar().filter(olay => olay.run_id === kosuId && olay.type === 'permission_resolved')).toHaveLength(0);

    const onayCoz = await kart.promise;
    onayCoz(true);
    expect(await yanit).toEqual({ behavior: 'allow' });
    expect(durum(db, kosuId)).toBe('calisiyor');
    await akis.it(sonuc('Onay sonrası ilk tur.'), INIT, sonuc('Ara mesaj sonrası ikinci tur.'));
    await akis.bitir();
    await bekle(() => durum(db, kosuId) === 'bitti');
  });

  it('uzak izin yanıtı koşuyu çalışma durumuna döndürür ve olayda korunur', async () => {
    const akis = sahteAkis();
    const { db, olaylar, kosuId } = await gorevBaslat(akis, { kalkan: {
      degerlendir: () => ({ tur: 'mcp.dis', ozet: 'Sahte araç onayı' }),
    } });
    const sdkIptal = new AbortController();
    const yanit = akis.secenekler()?.canUseTool?.('Bash', { command: 'pwd' }, {
      signal: sdkIptal.signal, toolUseID: 'arac-1',
    });
    await bekle(() => durum(db, kosuId) === 'onay_bekliyor');
    sdkIptal.abort();
    expect(await yanit).toMatchObject({ behavior: 'deny' });
    expect(durum(db, kosuId)).toBe('calisiyor');
    const olay = olaylar().find(o => o.run_id === kosuId && o.type === 'permission_resolved');
    expect(JSON.parse(olay?.payload ?? '{}')).toMatchObject({ izin: false, uzak: true });
    await akis.it(sonuc('Tamam.'));
    await akis.bitir();
    await bekle(() => durum(db, kosuId) === 'bitti');
  });

  it('h) kesilen turun result\'ı gelmeden ikinci yönlendirme ve ara mesaj kosu_mesgul alır, koşu kesilmez', async () => {
    const akis = sahteAkis();
    const { servis, db, gorevId, kosuId } = await gorevBaslat(akis);
    expect(await servis.yonlendir({ gorevId, mesaj: MESAJ })).toMatchObject({ yol: 'canli' });
    await expect(servis.yonlendir({ gorevId, mesaj: 'İkinci yön' })).rejects.toMatchObject({ kod: 'kosu_mesgul' });
    expect(() => servis.mesaj({ gorevId, kosuId, mesaj: 'Ara' })).toThrow(expect.objectContaining({ kod: 'kosu_mesgul' }));
    expect(durum(db, kosuId)).toBe('calisiyor');
    expect(akis.interrupt).toHaveBeenCalledTimes(1);
    await akis.it(kesilmis('aborted_streaming'));
    expect(servis.mesaj({ gorevId, kosuId, mesaj: 'Ara' })).toMatchObject({ iletildi: true });
    await akis.it(INIT, sonuc('Yönlendirme turu.'), INIT, sonuc('Ara mesaj turu.'));
    await bekle(() => durum(db, kosuId) === 'bitti');
    expect(db.all('SELECT id FROM run')).toHaveLength(1);
  });

  it('i) canlı yönlendirme de kota kapısından geçer; yineDeCalistir ile kesilir', async () => {
    const akis = sahteAkis();
    const { servis, db, gorevId, kosuId } = await gorevBaslat(akis);
    const simdi = Date.now();
    db.run(
      `INSERT INTO account_state(account_id, health, windows_json, observed_at, source) VALUES ('claude-ana', 'hazir', ?, ?, 'kosu')`,
      JSON.stringify({ seven_day: { kullanim: 0.95, sifirlanma: simdi + 86_400_000, durum: 'allowed_warning', ts: simdi } }), simdi,
    );
    await expect(servis.yonlendir({ gorevId, mesaj: MESAJ })).rejects.toMatchObject({ kod: 'ofis_dur' });
    expect(akis.interrupt).not.toHaveBeenCalled();
    expect(await servis.yonlendir({ gorevId, mesaj: MESAJ, yineDeCalistir: true })).toMatchObject({ yol: 'canli', kosuId });
    expect(akis.interrupt).toHaveBeenCalledTimes(1);
    await akis.it(kesilmis('aborted_streaming'), INIT, sonuc('Tamam.'));
    await bekle(() => durum(db, kosuId) === 'bitti');
  });
});
