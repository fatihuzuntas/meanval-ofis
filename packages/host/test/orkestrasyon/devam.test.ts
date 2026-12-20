// kosu.hariciYap: kesilen koşu `external` olur, Terminal için resume.command (0700) yazılır; prompt içermez.
// Limit denemesi biten koşu hata olur (§9.2: en çok 2 yeniden deneme).
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hariciKomutKur } from '../../src/orkestrasyon/devam.js';
import { configHash, SabitProfilSemasi } from '../../src/orkestrasyon/profil.js';
import { bekle, durum, geciciDizin, kayit, kur, SahteAdaptor, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k?.db.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

describe('harici devam', () => {
  it('interrupted koşu → external + resume.command (cd + --resume, prompt yok)', async () => {
    const claude = new SahteAdaptor('claude', () => ({ oturumId: 'oturum-h', olaylar: [{ type: 'started' }], asili: true }));
    k = await kur(dizin, kayit(claude), { runtime: { binler: { claude: '/opt/sahte/claude' } } });
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'GIZLI-GOREV-METNI' });
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    await k.servis.durdur();
    const r = await k.servis.hariciYap({ kosuId: s.kosuId });
    expect(r.durum).toBe('external');
    expect(r.komutDosyasi).toBe(join(dizin, 'veri', 'kosular', s.kosuId, 'resume.command'));
    const metin = await readFile(r.komutDosyasi!, 'utf8');
    expect(metin).toContain(`cd '${join(dizin, 'yaml', 'calisanlar', 'yazar')}'`);
    expect(metin).toContain("exec '/opt/sahte/claude' '--resume' 'oturum-h'");
    expect(metin).not.toContain('GIZLI-GOREV-METNI');
    expect((await stat(r.komutDosyasi!)).mode & 0o777).toBe(0o700);
    expect(durum(k.db, s.kosuId)).toBe('external');
    await expect(k.servis.kosuDevam({ kosuId: s.kosuId })).rejects.toMatchObject({ kod: 'devam_edilemez' });
  });

  it('komut kurucu: hesap klasörü ortamı ve oturum kimliği denetimi', () => {
    expect(hariciKomutKur('codex', '/b/codex', 'abc-1', '/h/codex')).toEqual({ bin: '/b/codex', args: ['resume', 'abc-1'], ortam: { CODEX_HOME: '/h/codex' } });
    expect(hariciKomutKur('agy', '/b/agy', 'c1', undefined)).toEqual({ bin: '/b/agy', args: ['--conversation', 'c1'], ortam: {} });
    expect(hariciKomutKur('claude', '/b/claude', "x'; rm -rf /", undefined)).toBeNull();
    expect(hariciKomutKur('demo', '/b/demo', 'x', undefined)).toBeNull();
  });
});

it.each([undefined, 'xhigh'] as const)('kosu.devam, effort %s iken ilk DB ve disk profilini kullanır', async (effort) => {
  let configOzeti = 'ilk-yapilandirma';
  let probeId = 'ilk-yoklama';
  const yetenekOnKosulu = vi.fn(async () => ({ izin: true, probeId, durum: 'hazir' as const, gerekce: 'hazır', elleDevam: null }));
  const claude = new SahteAdaptor('claude', () => ({ oturumId: 'oturum-sabit', olaylar: [{ type: 'started' }], asili: true }));
  k = await kur(dizin, kayit(claude), { configOzeti: () => configOzeti, yetenekOnKosulu });
  const { servis, db } = k;
  const profilDosyasi = (id: string) => readFile(join(dizin, 'veri', 'kosular', id, 'profil.json'), 'utf8');
  const profilSatiri = (id: string) => db.get<{ config_hash: string; capability_profile_json: string }>(
    'SELECT config_hash, capability_profile_json FROM run WHERE id = ?', id);
  await servis.baslat();
  const ilk = await servis.olustur({ calisanId: 'yazar', prompt: 'İlk görev', yetenek: 'kod_yaz', effort });
  await bekle(() => durum(db, ilk.kosuId) === 'calisiyor');
  const ilkDosya = await profilDosyasi(ilk.kosuId);
  const ilkProfil = SabitProfilSemasi.parse(JSON.parse(ilkDosya));
  expect(ilkProfil.effort).toBe(effort);
  expect(ilkProfil).toMatchObject({ configOzeti, model: 'fable', hesapId: 'claude-ana',
    yetenekProfili: { tasiyici: { resume: true, usage: true }, yetenek: { id: 'kod_yaz', durum: 'hazir', izin: true, probeId } } });
  const ilkSatir = profilSatiri(ilk.kosuId);
  expect(ilkSatir?.config_hash).toBe(configHash(ilkProfil));
  expect(JSON.parse(ilkSatir?.capability_profile_json ?? 'null')).toEqual({ saglayici: 'claude', ...ilkProfil.yetenekProfili });
  await servis.durdur();
  expect(durum(db, ilk.kosuId)).toBe('interrupted');

  const calisan = k.veri.calisanlar?.find(c => c.id === 'yazar');
  if (calisan === undefined) throw new Error('Yazar ayarı bulunamadı');
  calisan.hesap = 'claude-yedek';
  calisan.model = 'sonnet';
  calisan.effort = 'low';
  configOzeti = 'yeni-yapilandirma';
  probeId = 'yeni-yoklama';
  claude.yetenekler.usage = false;
  claude.senaryo = () => ({ olaylar: [{ type: 'done', rapor: 'tamam' }] });
  await servis.baslat();

  const devam = await servis.kosuDevam({ kosuId: ilk.kosuId });
  await bekle(() => durum(db, devam.kosuId) === 'bitti');
  expect(devam.oncekiKosuId).toBe(ilk.kosuId);
  expect(SabitProfilSemasi.parse(JSON.parse(await profilDosyasi(devam.kosuId)))).toEqual(ilkProfil);
  expect(await profilDosyasi(ilk.kosuId)).toBe(ilkDosya);
  expect(profilSatiri(devam.kosuId)).toEqual(ilkSatir);
  expect(profilSatiri(ilk.kosuId)).toEqual(ilkSatir);
  expect(claude.tanimlar[1]).toMatchObject({ hesapId: 'claude-ana', model: 'fable', resumeSessionId: 'oturum-sabit', tavan: ilkProfil.tavan });
  expect(claude.tanimlar[1]?.effort).toBe(effort);
  expect(yetenekOnKosulu).toHaveBeenCalledOnce();

  const yeni = await servis.olustur({ calisanId: 'yazar', prompt: 'Yeni görev', yetenek: 'kod_yaz' });
  await bekle(() => durum(db, yeni.kosuId) === 'bitti');
  expect(SabitProfilSemasi.parse(JSON.parse(await profilDosyasi(yeni.kosuId)))).toMatchObject({
    configOzeti, hesapId: 'claude-yedek', model: 'sonnet', yetenekProfili: { tasiyici: { usage: false }, yetenek: { probeId } },
  });
  expect(profilSatiri(yeni.kosuId)?.config_hash).not.toBe(ilkSatir?.config_hash);
  expect(profilSatiri(yeni.kosuId)?.capability_profile_json).not.toBe(ilkSatir?.capability_profile_json);
});

describe('limit yeniden deneme sınırı', () => {
  it('üç denemede de limitte kalan koşu hata (denemeBitti) olur', async () => {
    let saat = Date.now();
    const claude = new SahteAdaptor('claude', () => ({
      oturumId: 'oturum-x',
      olaylar: [{ type: 'started' }, { type: 'rate_limit', status: 'rejected', window: 'five_hour', resetsAt: Math.floor(saat / 1000) + 1 }],
      sonuc: { durum: 'limitli' },
    }));
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    // Saat ilerledikçe limit kalkar; her devam yine limite takılır.
    await bekle(() => {
      saat += 2000;
      return k!.db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', s.gorevId)?.status === 'hata';
    });
    expect(claude.tanimlar).toHaveLength(3);
    expect(new Set(claude.tanimlar.map((t) => t.hesapId))).toEqual(new Set(['claude-ana']));
    expect(k.olaylar().some((o) => o.type === 'gorev.hata' && o.payload.includes('denemeBitti'))).toBe(true);
  });
});
