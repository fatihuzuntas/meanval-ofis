// Uçtan uca açılış (I1, bulgular D4 main.ts:141-142, migrations/index.ts:17): gerçek `hostBaslat` +
// geçici veri dizini + v4 ofis.yaml + sahte ağ/SDK/Keychain + gerçek soket istemcisi.
import { cp, readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OfisYamlSemasi } from '@ofis/contracts';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import { migrationUygula, MIGRATIONLAR, semaSurumu } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { OutboxDeposu } from '../../src/outbox/depo.js';
import { uretimPolitikaKaynagi } from '../../src/baslat/bildirim.js';
import { aliciOzeti, OutboxPolitikasi } from '../../src/outbox/politika.js';
import { acikYaml, baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from './yardimci.js';

// Her alt süreç çağrısı sayılır: açılışta sağlayıcı (claude/codex/agy), gh, security, ps HİÇ başlamamalı.
const surecler = vi.hoisted(() => ({ cagrilar: [] as string[] }));
vi.mock('node:child_process', async (orijinal) => {
  const m = await orijinal<typeof import('node:child_process')>();
  const say = <T>(ad: string, fn: T): T => ((...a: unknown[]) => {
    surecler.cagrilar.push(`${ad}:${String(a[0])}`);
    return (fn as (...x: unknown[]) => unknown)(...a);
  }) as T;
  return {
    ...m,
    spawn: say('spawn', m.spawn), spawnSync: say('spawnSync', m.spawnSync), exec: say('exec', m.exec),
    execFile: say('execFile', m.execFile), execFileSync: say('execFileSync', m.execFileSync),
    execSync: say('execSync', m.execSync), fork: say('fork', m.fork),
  };
});

const FIXTURE = fileURLToPath(new URL('../fixtures/config/gecerli-v4.yaml', import.meta.url));
let kok: string;
const temizlik: (() => unknown)[] = [];

beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'oe-'));
  surecler.cagrilar.length = 0;
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

describe('uçtan uca açılış: yapılandırma kapalı (boş ofis)', () => {
  it('örnek v4 ofis.yaml ile host açılır; sıfır süreç, sıfır ağ, sıfır token; M1a/M2 RPC kayıtlı', async () => {
    const k = await kurulumHazirla(kok, () => '');
    await cp(FIXTURE, k.yamlYolu);
    const s = sahteleriKur();
    const host = await hostAc(hostSecenekleri(k, s), temizlik);
    const cagir = await baglan(host, temizlik);

    expect(await cagir('ofis.durum')).toMatchObject({ ok: true, result: { kayitModu: false } });
    // Fixture'da İş Kabul çalışanı yok: serbest metin sağlayıcı yok döner (bilinmeyen metot değil); form yolu açıktır.
    expect(await cagir('intake.baslat', { mesaj: 'Yeni iş' })).toMatchObject({ ok: false, hata: { kod: 'saglayici_yok' } });
    expect(await cagir('finans.yenile', { elle: true })).toMatchObject({ ok: true, result: { durum: 'erisim_yok' } });
    expect(await cagir('vade.liste', {})).toMatchObject({ ok: true, result: { kalemler: [] } });
    expect(await cagir('envanter.liste', {})).toMatchObject({ ok: true });
    expect(await cagir('kurum.eslemeKartlari', {})).toMatchObject({ ok: true, result: [] });
    expect(await cagir('bildirim.yenidenDene', { outboxId: '00000000-0000-4000-8000-000000000000' }))
      .toMatchObject({ ok: true, result: { yenidenKuyrukta: false } });
    // İlk kurulum maskesi onaylanınca da (tam yapılandırma) hiçbir servis iş yapmaz.
    await ilkKurulumuOnayla(cagir);
    expect(await cagir('config.yenidenYukle', {})).toMatchObject({ ok: true, result: { durum: 'hazir', bekleyenOzet: null } });
    expect(await cagir('finans.yenile', { elle: true })).toMatchObject({ ok: true, result: { durum: 'erisim_yok' } });
    // Zamanlayıcının açılış tiki ve arka plan işleri bitsin.
    await new Promise((coz) => setTimeout(coz, 150));

    expect(surecler.cagrilar).toEqual([]);
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.query).not.toHaveBeenCalled();
    // 003-005 gerçek host'ta uygulanmış: M1a/M2 tabloları var.
    const db = dbAc(host.yollar.ofisDb);
    try {
      expect(semaSurumu(db)).toBe(MIGRATIONLAR.length);
      const tablolar = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name);
      expect(tablolar).toEqual(expect.arrayContaining(['intake_session', 'notification_outbox', 'repo_inventory']));
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notification_outbox')?.n).toBe(0);
    } finally {
      db.kapat();
    }
  });
});

describe('uçtan uca açılış: yapılandırma açık', () => {
  it('intake (sahte query), finans (sahte Showcase), vade, envanter, ÇALIŞTIR gerçek soketten çalışır', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const s = sahteleriKur();
    const host = await hostAc(hostSecenekleri(k, s), temizlik);
    const cagir = await baglan(host, temizlik);
    // İlk kurulumda CRM adresi maskeli: onaydan önce ağ yok.
    await new Promise((coz) => setTimeout(coz, 100));
    expect(s.fetch).not.toHaveBeenCalled();
    await ilkKurulumuOnayla(cagir);
    // Onay sonrası finans zamanlayıcısı (hedef + okuma token'ı) tek GET yapar; başka ağ yok.
    await vi.waitFor(() => expect(s.fetch).toHaveBeenCalledTimes(1));
    // Açılış + onay boyunca hiçbir alt süreç yok (sağlayıcı, gh, security, ps).
    expect(surecler.cagrilar).toEqual([]);

    const intake = await cagir('intake.baslat', { mesaj: 'Yeni iş aldım: kurumsal site' });
    expect(intake).toMatchObject({ ok: true, result: { ozet: 'Yeni iş özeti' } });
    expect(s.query).toHaveBeenCalledTimes(1);
    expect(s.query.mock.calls[0]?.[0].options).toMatchObject({ tools: [], persistSession: false });
    // M1a yüzü kayıtlı (önceden bilinmeyen_metod): durum aynı kalıcı oturumdan okunur.
    const oturumId = (intake['result'] as { oturumId: string }).oturumId;
    expect(await cagir('intake.durum', { oturumId })).toMatchObject({ ok: true, result: { oturumId } });

    const finans = await cagir('finans.yenile', { elle: true });
    expect(finans).toMatchObject({ ok: true, result: { durum: 'guncel' } });
    const [url, init] = s.fetch.mock.calls.at(-1) ?? [];
    expect(String(url)).toBe('https://showcase.example/api/office/v1/finance-summary');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer okuma-sahte');

    expect(await cagir('vade.liste', {})).toMatchObject({ ok: true, result: { durum: 'guncel' } });
    expect(await cagir('envanter.liste', {})).toMatchObject({ ok: true });
    const profiller = await cagir('calistir.profiller', { projeId: 'crm-vitrin' });
    expect(profiller).toMatchObject({ ok: true, result: { projeId: 'crm-vitrin' } });
    expect((profiller['result'] as { profiller: { id: string }[] }).profiller.map((p) => p.id)).toContain('dev');

    // Elle RPC'ler yalnız salt-okur yerel araç açabilir (envanter: git remote); sağlayıcı/gh/Keychain yok.
    expect(surecler.cagrilar.filter((c) => /claude|codex|agy|:gh$|security|\/ps$/.test(c))).toEqual([]);
  });

  it('kapat-aç: intake oturumu ve outbox satırı kaybolmaz; telegram sırrı yokken ağa çıkılmaz', async () => {
    const telegram = 'telegram: {etkin: true, sir: ofis.telegram.bot, sohbetSir: ofis.telegram.sohbet, olaylar: [payment_due]}';
    const k = await kurulumHazirla(kok, (p) => acikYaml(p, telegram));
    const s = sahteleriKur();
    const temel = hostSecenekleri(k, s);
    const acik = { ...temel, servis: { ...temel.servis, telegramAcik: true } };
    const ilk = await hostAc(acik, temizlik);
    const cagir = await baglan(ilk, temizlik);
    await ilkKurulumuOnayla(cagir);
    const intake = await cagir('intake.baslat', { mesaj: 'Yeni iş' });
    const oturumId = (intake['result'] as { oturumId: string }).oturumId;
    await ilk.kapat();

    // Host kapalıyken kullanıcı onaylı politika + bekleyen vade bildirimi (gerçek depo ve olay yazıcıyla).
    const ham = await readFile(k.yamlYolu, 'utf8');
    const veri = OfisYamlSemasi.parse(parse(ham));
    const db = dbAc(ilk.yollar.ofisDb);
    const yazici = new OlayYazici(db);
    // Üretim kaynağı: kabul yalnız `telegram` bloğunun özetine bağlı (D5 politika.ts:84).
    const kaynak = uretimPolitikaKaynagi(() => veri, () => true);
    const politika = new OutboxPolitikasi(db, kaynak);
    const revizyon = politika.kabulEt(yazici, {
      channel: 'telegram', configHash: kaynak('telegram')?.configHash ?? '', aliciHash: aliciOzeti('telegram', '123456'),
      olaylar: ['payment_due'], simdi: Date.now(),
    });
    const outboxId = new OutboxDeposu(db).olaylaEkle(yazici, {
      dedupeKey: 'test:kalici', topic: 'payment_due', channel: 'telegram', sensitivity: 'is',
      policyRevision: revizyon, refId: 'pay-1', payload: { kalanGun: 3 },
    }, Date.now());
    yazici.kapat();
    db.kapat();
    expect(outboxId).not.toBeNull();

    const ikinci = await hostAc(acik, temizlik);
    const cagir2 = await baglan(ikinci, temizlik);
    expect(await cagir2('intake.durum', { oturumId })).toMatchObject({ ok: true, result: { oturumId } });
    // Açılış tiki satırı kiralar; Keychain'de sır yok → hata kaydı, satır bekliyor kalır (ağ yok).
    await vi.waitFor(() => {
      const d = dbAc(ikinci.yollar.ofisDb);
      try {
        expect(d.get<{ attempts: number }>('SELECT attempts FROM notification_outbox WHERE id = ?', outboxId)?.attempts)
          .toBeGreaterThan(0);
      } finally {
        d.kapat();
      }
    });
    await ikinci.kapat();

    const son = dbAc(ikinci.yollar.ofisDb);
    try {
      migrationUygula(son);
      expect(son.get('SELECT status FROM notification_outbox WHERE id = ?', outboxId)).toEqual({ status: 'bekliyor' });
      expect(son.get<{ n: number }>('SELECT COUNT(*) AS n FROM intake_session WHERE id = ?', oturumId)?.n).toBe(1);
    } finally {
      son.kapat();
    }
    expect(s.fetch.mock.calls.map(([u]) => String(u)).every((u) => u.startsWith('https://showcase.example/'))).toBe(true);
    expect(surecler.cagrilar).toEqual([]);
  });
});

describe('boşta kapanma (plan §3.2 madde 5)', () => {
  it('istemci yok + koşu/uygulama/takvim yok → host kendini kapatır; istemci varken kapanmaz', async () => {
    const k = await kurulumHazirla(kok, () => '');
    await cp(FIXTURE, k.yamlYolu);
    const s = sahteleriKur();
    const kapandi = vi.fn();
    const sec = hostSecenekleri(k, s, { bostaKapandi: kapandi });
    const host = await hostAc({ ...sec, servis: { ...sec.servis, bosta: { sureMs: 120, aralikMs: 20 } } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await new Promise((coz) => setTimeout(coz, 300));
    expect(kapandi).not.toHaveBeenCalled();
    expect(await cagir('ofis.durum')).toMatchObject({ ok: true });
    // İstemci kopar → süre dolunca düzenli kapanış.
    for (const fn of temizlik.splice(1)) await fn();
    await vi.waitFor(() => expect(kapandi).toHaveBeenCalledTimes(1), { timeout: 2000 });
  });
});
