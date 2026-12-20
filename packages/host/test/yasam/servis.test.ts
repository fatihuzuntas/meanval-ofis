import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjePanoSonucuSemasi, ProjeUzlastirmaSonucuSemasi, SONUC_SOZLESMELERI, type Metod } from '@ofis/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { dbAc, type Db } from '../../src/db.js';
import { EnvanterDeposu } from '../../src/github/depo.js';
import { cekirdekMetotlariKaydet } from '../../src/ipc/metotlar.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { GUN_MS, TARAMA_ARALIGI_MS } from '../../src/yasam/kurallar.js';
import { YasamServisi, type YasamSecenekleri } from '../../src/yasam/servis.js';
import { kurulumOnayla } from '../config/kurulum.js';

const YAML = `# Dosya yorumu
surum: 4
ofis: {ad: Ofis}
kurumlar:
  meanval: {ad: İNCİ, takmaAd: Kurum A, renk: '#2F80ED'}
  kisisel: {ad: Kişisel}
projeler:
  lig:
    kurum: meanval
    ad: YİLDİZ
    takmaAd: Proje A
    yol: ./lig
    repoId: org/lig
    durum: aktif # durum yorumu
  ekin:
    kurum: meanval
    ad: ekin
    yol: ./ekin
    durum: arsiv
`;

let dizin: string;
let db: Db;
let servis: YasamServisi;
let olaylar: OlayYazici;
let sec: YasamSecenekleri;
let simdi: number;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'yasam-'));
  db = dbAc(':memory:');
  migrationUygula(db);
  olaylar = new OlayYazici(db);
  const dosyaYolu = join(dizin, 'ofis.yaml');
  await writeFile(dosyaYolu, YAML);
  const yazici = new ConfigYazici();
  const yukleyici = new ConfigYukleyici(dosyaYolu, { yazici, onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  simdi = Date.UTC(2026, 10, 22);
  sec = { db, olaylar, yazici, yukleyici, dosyaYolu, simdi: () => simdi,
    gitOku: async () => ({ gitYok: false, sonCommit: simdi - 30 * GUN_MS, degisim: null }) };
  servis = new YasamServisi(sec);
});

afterEach(async () => {
  vi.useRealTimers();
  await servis?.kapat();
  olaylar.kapat();
  db.kapat();
  await rm(dizin, { force: true, recursive: true });
});

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

it('geçiciden çıkış tarihi temizler ve takma adsız proje sözlük sırasını izler', async () => {
  const pano = await servis.pano(true);
  expect(pano.projeler.map(p => p.ad)).toEqual(['Proje A', 'Proje 1']);
  await servis.durumDegistir({ projeId: 'lig', durum: 'gecici' });
  await servis.durumDegistir({ projeId: 'lig', durum: 'arsiv' });
  expect(sec.yukleyici.etkinYapilandirma()?.projeler?.['lig']?.geciciBitis).toBeUndefined();
});

function ipcKur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'ipc', 'host.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  cekirdekMetotlariKaydet({ sunucu, yayinci: olaylar, hostVersion: '1', yasamServisi: servis });
  return async (method: Metod, params: unknown) => {
    const isleyici = kayit.mock.calls.find(([ad]) => ad === method)?.[1];
    const sozlesme = SONUC_SOZLESMELERI[method];
    if (!isleyici || !sozlesme) throw new Error('RPC kayıtlı değil');
    const baslangic = mod.anlik();
    const result = sozlesme.sema.parse(await isleyici(params, baglam));
    return cikisaHazirla({
      tur: 'yanit', yanit: { id: 'yanit', ok: true, result }, baslangic, adIcermez: sozlesme.adIcermez,
    }, mod);
  };
}

it('IPC geçişi YAML yorumlarını korur, kayıt ve olayı birlikte yazar; bozuk YAML son geçerliyi korur', async () => {
  const cagir = ipcKur();
  const cev = await cagir('proje.durumDegistir', { projeId: 'lig', durum: 'gecici', oncekiDurum: 'aktif' });
  expect(cev).toMatchObject({ ok: true, result: { degisti: true, durum: 'gecici' } });
  const dosya = await readFile(sec.dosyaYolu, 'utf8');
  expect(dosya).toContain('# Dosya yorumu');
  expect(dosya).toContain('durum: gecici # durum yorumu');
  expect(sec.yukleyici.etkinYapilandirma()?.projeler?.['lig']?.geciciBitis)
    .toBe(new Date(simdi + 14 * GUN_MS).toISOString());
  expect(db.all('SELECT project_id, from_status, to_status, source FROM project_transition')).toEqual([
    { project_id: 'lig', from_status: 'aktif', to_status: 'gecici', source: 'kullanici' },
  ]);
  expect(db.get("SELECT payload FROM event WHERE type = 'proje.durum'")?.['payload']).toContain('"durum":"gecici"');

  await writeFile(sec.dosyaYolu, 'projeler: [');
  expect((await sec.yukleyici.yukle('izleyici')).durum).toBe('gecersiz_son_korundu');
  await servis.ayarDegisti();
  expect((await servis.pano(false)).projeler[0]?.durum).toBe('gecici');
  await expect(cagir('proje.durumDegistir', { projeId: 'lig', durum: 'arsiv' }))
    .rejects.toMatchObject({ kod: 'proje_yaml_yazilamadi' });
  expect(await readFile(sec.dosyaYolu, 'utf8')).toBe('projeler: [');
  expect(db.all('SELECT id FROM project_transition')).toHaveLength(1);
});

it('eşzamanlı geçişleri sıralar, dış YAML değişikliğini bir kere işler', async () => {
  const p = { projeId: 'lig', oncekiDurum: 'aktif' } as const;
  const sonuc = await Promise.allSettled([
    servis.durumDegistir({ ...p, durum: 'gecici' }),
    servis.durumDegistir({ ...p, durum: 'arsiv' }),
  ]);
  expect(sonuc.map(s => s.status)).toEqual(['fulfilled', 'rejected']);
  const sonraki = (await readFile(sec.dosyaYolu, 'utf8')).replace('durum: gecici', 'durum: beklemede');
  await writeFile(sec.dosyaYolu, sonraki);
  expect((await sec.yukleyici.yukle('izleyici')).durum).toBe('hazir');
  await servis.ayarDegisti();
  await servis.ayarDegisti();
  expect(db.all('SELECT source, to_status FROM project_transition ORDER BY id')).toEqual([
    { source: 'kullanici', to_status: 'gecici' }, { source: 'yaml', to_status: 'beklemede' },
  ]);
});

it('olay kaydı kesilirse yeni servis YAML geçişini bir kez tamamlar', async () => {
  const basarisiz = new YasamServisi({ ...sec, olaylar: { onayYaz: () => { throw new Error('SQLite yazılamadı'); } } });
  await expect(basarisiz.durumDegistir({ projeId: 'lig', durum: 'arsiv' })).rejects.toThrow('SQLite yazılamadı');
  expect(await readFile(sec.dosyaYolu, 'utf8')).toContain('durum: arsiv # durum yorumu');
  expect(db.all('SELECT id FROM project_transition')).toHaveLength(0);
  servis = new YasamServisi(sec);
  await servis.ayarDegisti();
  expect(db.all('SELECT source, to_status FROM project_transition')).toEqual([{ source: 'kullanici', to_status: 'arsiv' }]);
  expect(db.all("SELECT target FROM env_snapshot WHERE kind = 'yasam_gecis'")).toHaveLength(0);
});

it('öneri elle kabul edilir, erteleme ve kalıcı ret yinelenmeyi önler', async () => {
  await servis.tara();
  await servis.tara();
  const [ilk] = (await servis.pano(false)).ipuclari;
  expect(ilk).toMatchObject({ kural: 'salona', hedefler: ['beklemede'] });
  if (!ilk) throw new Error('Öneri oluşmadı');
  expect(db.all('SELECT id FROM lifecycle_hint')).toHaveLength(1);
  expect(db.all('SELECT id FROM project_transition')).toHaveLength(0);
  await expect(servis.ipucuYanitla({ ipucuId: ilk.id, yanit: 'kabul', durum: 'arsiv' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
  await servis.ipucuYanitla({ ipucuId: ilk.id, yanit: 'ertele' });
  simdi += 13 * GUN_MS;
  await servis.tara();
  expect((await servis.pano(false)).ipuclari).toHaveLength(0);
  simdi += GUN_MS;
  await servis.tara();
  const [ikinci] = (await servis.pano(false)).ipuclari;
  if (!ikinci) throw new Error('Erteleme bitiminde öneri oluşmadı');
  expect(ikinci.id).not.toBe(ilk.id);
  await servis.ipucuYanitla({ ipucuId: ikinci.id, yanit: 'sorma' });
  simdi += 100 * GUN_MS;
  await servis.tara();
  expect((await servis.pano(false)).ipuclari).toHaveLength(0);
  expect((await servis.pano(false)).projeler[0]?.durum).toBe('aktif');
});

it('kabul audit kaynağını ve yanıtı birlikte kaydeder', async () => {
  await servis.tara();
  const [ipucu] = (await servis.pano(false)).ipuclari;
  if (!ipucu) throw new Error('Öneri oluşmadı');
  const cagir = ipcKur();
  const p = { ipucuId: ipucu.id, yanit: 'kabul', durum: 'beklemede' };
  expect(await cagir('ipucu.yanitla', p)).toMatchObject({ ok: true, result: { yanitlandi: true } });
  expect(await cagir('ipucu.yanitla', p)).toMatchObject({ ok: true, result: { yanitlandi: false } });
  expect(db.all('SELECT source, to_status FROM project_transition')).toEqual([{ source: 'oneri', to_status: 'beklemede' }]);
  expect(db.get('SELECT answer FROM lifecycle_hint')?.['answer']).toBe('kabul');
});

it('son ofis görevi etkinlik sayılır ve ÇALIŞTIR kaydı öneriyi engellemez', async () => {
  db.run(`INSERT INTO proc(id, project_id, profile_id, log_path, status, started_at)
    VALUES ('proc', 'lig', 'dev', 'sahte', 'hazir', ?)`, simdi);
  await servis.tara();
  expect((await servis.pano(false)).ipuclari).toHaveLength(1);

  db.run(`INSERT INTO task(id, created_at, source, prompt, target, status)
    VALUES ('task', ?, 'kullanici', 'sahte', 'lig', 'bitti')`, simdi);
  db.run(`INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status)
    VALUES ('step', 'task', 0, 'kisi', 'lig', 'sahte', 'bitti')`);
  db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, ended_at)
    VALUES ('run', 'step', 1, 'demo', 'test', '.', 'test', 'bitti', ?)`, simdi);
  expect((await servis.pano(false)).ipuclari).toHaveLength(0);
});

it('açılışta ve altı saat sonra tarar, kapatınca durur', async () => {
  vi.useFakeTimers();
  const oku = vi.fn(async () => ({ gitYok: false, sonCommit: simdi - 30 * GUN_MS, degisim: null }));
  servis = new YasamServisi({ ...sec, gitOku: oku });
  servis.baslat();
  await servis.tara();
  expect(oku).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(TARAMA_ARALIGI_MS - 1);
  expect(oku).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(oku).toHaveBeenCalledTimes(4);
  await servis.kapat();
  await vi.advanceTimersByTimeAsync(TARAMA_ARALIGI_MS);
  expect(oku).toHaveBeenCalledTimes(4);
});

it('kayıt modu pano IPC’sinde Türkçe adları ve kısa kimlikleri çıkarır', async () => {
  const cagir = ipcKur(new KayitModu({ baslangicAcik: true,
    takmaAdlar: () => ({ 'YİLDİZ': 'Proje A', 'İNCİ': 'Kurum A', lig: 'Proje A', ekin: 'Proje B' }) }));
  await servis.tara();
  const s = await cagir('proje.pano', {});
  expect(s.ok).toBe(true);
  if (!s.ok) throw new Error('Pano dönmedi');
  const v = ProjePanoSonucuSemasi.parse(s.result);
  expect(JSON.stringify(v)).not.toMatch(/YİLDİZ|İNCİ|lig|ekin/iu);
  expect(v.gizli).toBe(true);
  expect(v.projeler[0]).toMatchObject({ ad: 'Proje A', repo: null });
  expect(v.kurumlar[0]).toMatchObject({ ad: 'Kurum A' });
  expect(v.ipuclari[0]).toMatchObject({ projeId: 'proje-pano-1' });
});

it('21 ve 90 günlük ipuçları YAML durumunu ve yerleşimi kullanıcı kararı olmadan değiştirmez', async () => {
  const yaml = YAML.replace('durum: arsiv', 'durum: beklemede');
  await writeFile(sec.dosyaYolu, yaml);
  expect((await sec.yukleyici.yukle('izleyici')).durum).toBe('hazir');
  servis = new YasamServisi({ ...sec, gitOku: async (yol) => ({
    gitYok: false, sonCommit: simdi - (yol.endsWith('/lig') ? 21 : 90) * GUN_MS, degisim: null,
  }) });
  await servis.tara();
  const pano = await servis.pano(false);
  expect(pano.ipuclari.map(i => i.kural)).toEqual(['salona', 'arsive']);
  expect(pano.projeler.map(p => p.durum)).toEqual(['aktif', 'beklemede']);
  expect(await readFile(sec.dosyaYolu, 'utf8')).toBe(yaml);
  expect(db.all('SELECT id FROM project_transition')).toEqual([]);
});

it('RPC yerleşim ve sinyalleri klon durumundan, GitHub arşivinden ve kişisel katkıdan ayrı döndürür', async () => {
  const yaml = YAML + 'github: {hesap: kullanici}\n';
  await writeFile(sec.dosyaYolu, yaml);
  expect((await sec.yukleyici.yukle('izleyici')).durum).toBe('hazir');
  const remoteOku = vi.fn(async () => null);
  servis = new YasamServisi({ ...sec, remoteOku });
  const depo = new EnvanterDeposu(db);
  const pushedAt = new Date(simdi).toISOString();
  depo.tohumIceAktar([
    { fullName: 'org/lig', roles: ['collaborator'], suggestedState: 'arsiv', pushedAt, isArchived: true },
    { fullName: 'org/aktif', roles: ['owner'], suggestedState: 'aktif', pushedAt },
    { fullName: 'org/gecici', roles: ['owner'], suggestedState: 'gecici', pushedAt },
    { fullName: 'org/arsiv', roles: ['owner'], suggestedState: 'arsiv', pushedAt },
    { fullName: 'org/beklemede', roles: ['owner'], suggestedState: 'beklemede', pushedAt },
    { fullName: 'org/haric', roles: ['owner'], suggestedState: 'haric', pushedAt },
  ], simdi);
  db.run("UPDATE repo_inventory SET clone_state = 'cloning', local_path = '/klon' WHERE normalized_full_name = 'org/aktif'");
  depo.katkilariKaydet(['kullanici', 'diger-hesap'].map(actor => ({
    actor, repoFullName: 'org/lig', repoNodeId: null, kind: 'commit', count: 2, mergedCount: null,
    windowStart: '2026-05-01', windowEnd: '2026-11-01', source: 'rest:commits', completeness: 'window_limited',
  })), simdi);
  depo.katkilariKaydet([{
    actor: 'kullanici', repoFullName: 'org/lig', repoNodeId: null, kind: 'commit', count: 99, mergedCount: null,
    windowStart: '2025-05-01', windowEnd: '2025-11-01', source: 'rest:commits', completeness: 'window_limited',
  }], simdi - GUN_MS);
  await servis.tara();
  const mod = new KayitModu({ takmaAdlar: () => ({ lig: 'Proje A', ekin: 'Proje B' }) });
  const cagir = ipcKur(mod);
  const gorunum = async () => {
    const yanit = await cagir('proje.uzlastirma', {});
    if (!yanit.ok) throw new Error('Uzlaştırma dönmedi');
    return ProjeUzlastirmaSonucuSemasi.parse(yanit.result);
  };
  const ilk = await gorunum();
  expect(remoteOku).toHaveBeenCalledWith(join(dizin, 'ekin'));
  const satir = (ad: string) => ilk.projeler.find(p => p.ad === ad);
  expect(satir('YİLDİZ')).toMatchObject({
    yer: 'masa', durum: 'aktif', durumKaynagi: 'yaml', githubArsivli: true, pushedAt,
    git: { sonCommit: simdi - 30 * GUN_MS }, katkilar: [{ actor: 'kullanici', count: 2 }],
  });
  expect(satir('YİLDİZ')?.katkilar).toHaveLength(1);
  expect(satir('org/aktif')).toMatchObject({ yer: 'kartlik', durum: 'aktif', bulut: true, pushedAt, git: null, katkilar: [] });
  expect(satir('org/gecici')).toMatchObject({ yer: 'kartlik', durum: 'gecici', bulut: true });
  expect(satir('org/arsiv')).toMatchObject({ yer: 'raf', durum: 'arsiv', bulut: true, githubArsivli: false });
  expect(satir('org/beklemede')).toMatchObject({ yer: 'salon', bulut: true });
  expect(satir('org/haric')).toMatchObject({ yer: 'haric' });

  db.run("UPDATE repo_inventory SET clone_state = 'local' WHERE normalized_full_name = 'org/aktif'");
  expect((await gorunum()).projeler.find(p => p.ad === 'org/aktif')).toMatchObject({ yer: 'salon', bulut: false });
  depo.overrideAyarla('org/aktif', { durumOverride: 'aktif' });
  expect((await gorunum()).projeler.find(p => p.ad === 'org/aktif')).toMatchObject({ yer: 'masa', bulut: false });

  const gizliCagir = ipcKur(new KayitModu({ baslangicAcik: true, takmaAdlar: () => ({ lig: 'Proje A' }) }));
  const gizli = await gizliCagir('proje.uzlastirma', {});
  expect(gizli).toMatchObject({ ok: true, result: { gizli: true, projeler: expect.arrayContaining([
    expect.objectContaining({ projeId: 'proje-pano-1', ad: 'Proje A', githubArsivli: null, pushedAt: null, katkilar: [] }),
  ]) } });
  expect(JSON.stringify(gizli)).not.toMatch(/YİLDİZ|org\/|kullanici|diger-hesap/iu);
});

it('bekleyen onaylı değişiklikte pano canlı adresi yalnız onaylı yapılandırmadan verir (bulgu 4)', async () => {
  const eski = YAML.replace('repoId: org/lig', 'repoId: org/lig\n    canli: {demo: "https://eski.example/"}');
  await writeFile(sec.dosyaYolu, eski);
  expect((await sec.yukleyici.yukle('izleyici')).durum).toBe('hazir');
  const yeni = eski.replace('https://eski.example/', 'https://yeni.example/').replace('yol: ./lig', 'yol: ./baska');
  await writeFile(sec.dosyaYolu, yeni);
  expect((await sec.yukleyici.yukle('izleyici')).durum).toBe('onay_bekliyor');
  expect(sec.yukleyici.etkinYapilandirma()?.projeler?.['lig']?.canli?.demo).toBe('https://yeni.example/');
  const pano = await servis.pano(false);
  expect(pano.projeler.find(p => p.id === 'lig')?.canli?.baglantilar).toEqual([
    { tur: 'demo', url: 'https://eski.example/', engel: null },
  ]);
});

it('eski kural setinden kalan açık ipucu güncel öneriyle değişir; kart kanıt taşır (yaşam v2)', async () => {
  db.run("INSERT INTO lifecycle_hint(project_id, rule, created_at) VALUES ('lig', 'salona', ?)", simdi - 40 * GUN_MS);
  servis = new YasamServisi({ ...sec, gitOku: async () => ({ gitYok: false, sonCommit: simdi - 200 * GUN_MS, degisim: null }) });
  await servis.tara();
  await servis.tara();
  expect(db.all('SELECT project_id, rule FROM lifecycle_hint')).toEqual([{ project_id: 'lig', rule: 'arsive' }]);
  const [ipucu] = (await servis.pano(false)).ipuclari;
  expect(ipucu).toMatchObject({ kural: 'arsive', hedefler: ['arsiv', 'beklemede'],
    kanit: { sonEtkinlik: simdi - 200 * GUN_MS, gun: 200, kaynak: 'commit', canli: null } });
  if (!ipucu) throw new Error('Öneri oluşmadı');
  // Arşiv kartında salon seçildi: arşiv eşiği dolana dek yeniden sorulmaz; geçiş yaşı sıfırlamaz.
  await servis.ipucuYanitla({ ipucuId: ipucu.id, yanit: 'kabul', durum: 'beklemede' });
  simdi += GUN_MS;
  await servis.tara();
  expect((await servis.pano(false)).ipuclari).toEqual([]);
  simdi += 90 * GUN_MS;
  await servis.tara();
  expect((await servis.pano(false)).ipuclari).toMatchObject([{ kural: 'arsive', hedefler: ['arsiv'], kanit: { gun: 200 } }]);
});

it('Coolify\'da çalışan uygulama arşive önerilmez; açık görev öneriyi bekletir', async () => {
  const yaml = YAML.replace('repoId: org/lig', 'repoId: org/lig\n    canli: {coolify: {panel: mv, uuid: a1}}') +
    "ortamlar:\n  coolify:\n    - {id: mv, kurum: meanval, url: 'https://c.example', sir: ofis.coolify.mv}\n";
  await writeFile(sec.dosyaYolu, yaml);
  if (!(sec.yukleyici instanceof ConfigYukleyici)) throw new Error('Yükleyici beklenmedik');
  await kurulumOnayla(sec.yukleyici);
  let durum: 'running' | 'exited' = 'running';
  servis = new YasamServisi({ ...sec,
    gitOku: async () => ({ gitYok: false, sonCommit: simdi - 200 * GUN_MS, degisim: null }),
    coolifyGozlemi: () => [{
      observedAt: simdi, stale: false, confidence: 'verified', source: 'coolify', panelId: 'mv', kurumId: 'meanval',
      surum: null, durum: 'incelendi', uygulamalar: [
        { uuid: 'a1', ad: 'Web', durum, saglik: 'saglikli', fqdn: [], sonDeploy: null, deployIncelendi: false },
      ],
    }] });
  await servis.tara();
  expect((await servis.pano(false)).ipuclari).toMatchObject([{ kural: 'salona', kanit: { canli: true, gun: 200 } }]);
  durum = 'exited';
  await servis.tara();
  expect((await servis.pano(false)).ipuclari).toMatchObject([{ kural: 'arsive', kanit: { canli: false } }]);
  expect(db.all("SELECT rule FROM lifecycle_hint WHERE project_id = 'lig' AND answer IS NULL")).toEqual([{ rule: 'arsive' }]);

  db.run(`INSERT INTO task(id, created_at, source, prompt, target, status)
    VALUES ('acik', ?, 'kullanici', 'sahte', 'lig', 'suruyor')`, simdi - 300 * GUN_MS);
  db.run(`INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status)
    VALUES ('acik-adim', 'acik', 0, 'kisi', 'lig', 'sahte', 'suruyor')`);
  await servis.tara();
  expect((await servis.pano(false)).ipuclari).toEqual([]);
});

it('kabul hedefin git kanıtını tazeler: yeni commit eski kartı reddeder, okuma hatası eski kanıtı kullanmaz', async () => {
  let sonCommit: number | null = simdi - 30 * GUN_MS;
  const oku = vi.fn<NonNullable<YasamSecenekleri['gitOku']>>(async () => sonCommit === null ? null : { gitYok: false, sonCommit, degisim: null });
  servis = new YasamServisi({ ...sec, gitOku: oku });
  await servis.tara();
  const [ipucu] = (await servis.pano(false)).ipuclari;
  if (!ipucu) throw new Error('Öneri oluşmadı');
  const p = { ipucuId: ipucu.id, yanit: 'kabul', durum: 'beklemede' } as const;
  for (const yeni of [null, simdi]) {
    sonCommit = yeni;
    oku.mockClear();
    expect(await servis.ipucuYanitla(p)).toEqual({ yanitlandi: false });
    expect(oku.mock.calls).toEqual([[join(dizin, 'lig')]]);
  }
  expect(await readFile(sec.dosyaYolu, 'utf8')).toBe(YAML);
  expect(db.all('SELECT id FROM project_transition')).toEqual([]);
  sonCommit = simdi - 30 * GUN_MS;
  const sonuc = await Promise.all([servis.ipucuYanitla(p), servis.ipucuYanitla(p)]);
  expect(sonuc.map(s => s.yanitlandi)).toEqual([true, false]);
  expect(db.all('SELECT source, to_status FROM project_transition')).toEqual([{ source: 'oneri', to_status: 'beklemede' }]);
});
