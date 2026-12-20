import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FinansYenileSonucuSemasi, VadeListeSonucuSemasi, type FinansGorunumu, type TelegramOlayTuru,
} from '@ofis/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClaudeQuery, ClaudeSorgu } from '../../src/adapters/claude/sdk.js';
import type { ServisDikisleri } from '../../src/baslat/tipler.js';
import { dbAc } from '../../src/db.js';
import { finansSnapshotDeposuOlustur } from '../../src/finans/depo.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import type { CalisanHost } from '../../src/main.js';
import { SHOWCASE_OKUMA_ANAHTARI, ShowcaseBellekAnahtarlari } from '../../src/showcase/anahtar.js';
import { acikYaml, baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur, SHOWCASE } from '../entegrasyon/yardimci.js';
import { ornekOzet } from '../finans/s7Yardimci.js';
import { BOT, SOHBET, telegramBasari } from '../outbox/kurulum.js';
import { macPolitikaKabul, sahteMacBagla } from '../yardimci/mac.js';

vi.mock('node:child_process', async (orijinal) => {
  const gercek = await orijinal<typeof import('node:child_process')>();
  return { ...gercek, spawn: vi.fn(gercek.spawn), spawnSync: vi.fn(gercek.spawnSync) };
});

const ILK_AN = Date.parse('2026-11-22T06:00:00Z');
const GUN_MS = 86_400_000;
const OLAYLAR = ['payment_due', 'bill_due', 'gunluk_ozet'] as const satisfies readonly TelegramOlayTuru[];
const TELEGRAM = `telegram: {etkin: true, sir: ofis.telegram.bot, sohbetSir: ofis.telegram.sohbet, olaylar: [${OLAYLAR.join(', ')}]}`;
const CLI_DIZINI = fileURLToPath(new URL('../../../../tools/sahte-cli/', import.meta.url));
type Cagir = Awaited<ReturnType<typeof baglan>>;
type YanitiVer = (init?: RequestInit) => Response;

let kok: string;
let simdi: number;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'of-fin-'));
  simdi = ILK_AN - 60_000;
  vi.clearAllMocks();
});
afterEach(async () => {
  try {
    for (const fn of temizlik.splice(0).reverse()) await fn();
  } finally {
    vi.useRealTimers();
    await rm(kok, { recursive: true, force: true });
  }
});

function sahteAg(showcase: YanitiVer, telegram: YanitiVer = () => telegramBasari()) {
  const sahteler = sahteleriKur();
  const mesajlar: string[] = [];
  const yetkiler: (string | null)[] = [];
  sahteler.fetch.mockImplementation(async (girdi, init) => {
    const url = new URL(girdi instanceof Request ? girdi.url : girdi);
    if (url.origin === SHOWCASE && url.pathname === '/api/office/v1/finance-summary') {
      yetkiler.push(new Headers(init?.headers).get('authorization'));
      return showcase(init);
    }
    if (url.origin === 'https://api.telegram.org' && url.pathname === `/bot${BOT}/sendMessage`) {
      mesajlar.push(String(init?.body));
      return telegram(init);
    }
    throw new Error('Beklenmeyen sahte HTTP isteği');
  });
  return { sahteler, mesajlar, yetkiler };
}

async function ortamAc(
  ag: ReturnType<typeof sahteAg>, yaml: (proje: string) => string, dikis: ServisDikisleri = {},
) {
  const k = await kurulumHazirla(kok, yaml);
  const sec = hostSecenekleri(k, ag.sahteler);
  const loglar: string[] = [];
  const ayar = { ...sec, servis: {
    ...sec.servis, saat: () => simdi, log: (satir: string) => loglar.push(satir), telegramAcik: true,
    sirOku: (ad: string) => ad === 'ofis.telegram.bot' ? BOT : ad === 'ofis.telegram.sohbet' ? SOHBET : null,
    ...dikis,
  } };
  const host = await hostAc(ayar, temizlik);
  const cagir = await baglan(host, temizlik);
  await ilkKurulumuOnayla(cagir);
  const db = dbAc(host.yollar.ofisDb);
  temizlik.push(() => db.kapat());
  return { ...k, host, cagir, db, ayar, loglar };
}

async function finansAl(cagir: Cagir, elle = true): Promise<FinansGorunumu> {
  const r = await cagir('finans.yenile', { elle });
  expect(r).toMatchObject({ ok: true });
  return FinansYenileSonucuSemasi.parse(r['result']);
}

async function vadeAl(cagir: Cagir, params: { kurum?: string } = {}) {
  const r = await cagir('vade.liste', params);
  expect(r).toMatchObject({ ok: true });
  return VadeListeSonucuSemasi.parse(r['result']);
}

async function telegramOnayla(cagir: Cagir): Promise<void> {
  const r = await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' });
  expect(r).toMatchObject({ ok: true, result: { configHash: expect.any(String), olaylar: OLAYLAR } });
  const { configHash } = r['result'] as { configHash: string };
  expect(await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'kabul', configHash, olaylar: OLAYLAR }))
    .toMatchObject({ ok: true, result: { kabul: { revizyon: expect.any(String) } } });
}

async function yenidenYukle(cagir: Cagir): Promise<void> {
  const r = await cagir('config.yenidenYukle');
  expect(r).toMatchObject({ ok: true });
  const { bekleyenOzet } = r['result'] as { bekleyenOzet: string | null };
  if (bekleyenOzet !== null) {
    expect(await cagir('config.kalkanOnayla', { ozet: bekleyenOzet, karar: 'kabul' }))
      .toMatchObject({ ok: true, result: { uygulandi: true } });
  }
}

it('SIR-09 · Showcase kesintisinde özet ve Vadeler, kasa bildirimi ve ödeme iptaliyle tutarlı kalır', async () => {
  const ham = ornekOzet();
  const gecikmis = { ...ham.payments[0]!, source_id: 'gecikmis', due_date: '2026-11-21', days_left: -1, window: 'gecikmis' };
  let mod: 'ilk' | 'kesinti' | 'odendi' = 'ilk';
  const ag = sahteAg(
    () => mod === 'kesinti' ? Response.json({}, { status: 503 }) : Response.json({
      ...ham, payments: mod === 'ilk' ? [gecikmis, ...ham.payments] : ham.payments, services: [],
    }),
  );
  const o = await ortamAc(ag, (p) => acikYaml(p, TELEGRAM)
    .replace('kurumlar:\n', 'kurumlar:\n  ark: {ad: ARK}\n') + 'abonelik: {etkin: true}\n',
  { kasaAnahtari: new BellekAnahtarSaglayici() });
  await telegramOnayla(o.cagir);
  await macPolitikaKabul(o.cagir);
  expect((await finansAl(o.cagir)).taksitler).toHaveLength(2);
  simdi = ILK_AN;
  await o.host.servisler.bildirim.tikle();
  const odemeDurumu = () => o.db.get("SELECT status FROM notification_outbox WHERE topic = 'payment_due' AND ref_id = 'gecikmis'");
  expect(odemeDurumu()).toEqual({ status: 'bekliyor' });
  expect(ag.mesajlar.some(m => m.includes('Vade: 2'))).toBe(true);

  expect(await o.cagir('abonelik.kaydet', {
    kurum: 'ark', etiket: 'Sentetik ARK faturası', tur: 'sunucu', dongu: 'aylik', vade: '2026-11-25', tutarKurus: 5000,
  })).toMatchObject({ ok: true });
  mod = 'kesinti';
  simdi += 3 * GUN_MS;
  expect((await finansAl(o.cagir)).durum).toBe('eski');
  await o.host.servisler.bildirim.tikle();
  expect(odemeDurumu()).toEqual({ status: 'bekliyor' });
  expect(o.db.get("SELECT status FROM notification_outbox WHERE topic = 'bill_due'")).toEqual({ status: 'bekliyor' });
  const ozet = ag.mesajlar.find(m => m.includes('2026-11-25') && m.includes('özet'));
  expect(ozet).toContain('Vade: 1');
  expect(ozet).not.toContain('Meanval');

  expect(await vadeAl(o.cagir)).toMatchObject({
    durum: 'eski', eskiVeriEtiketi: expect.stringContaining('2026-11-22'),
    kalemler: expect.arrayContaining([expect.objectContaining({ kaynak: 'payment' }), expect.objectContaining({ kaynak: 'bill' })]),
  });
  expect(await vadeAl(o.cagir, { kurum: 'ark' })).toMatchObject({
    durum: 'guncel', eskiVeriEtiketi: null, kalemler: [{ kaynak: 'bill', kurum: 'ark' }],
  });

  mod = 'odendi';
  expect((await finansAl(o.cagir)).durum).toBe('guncel');
  await o.host.servisler.bildirim.tikle();
  expect(odemeDurumu()).toEqual({ status: 'iptal' });
});

it('SIR-10 · uzun istek kimliği anlığı korur, bilinmeyen hizmet ve para kodları diğer kalemleri bozmaz', async () => {
  const ham = ornekOzet();
  let yanit = () => Response.json(ham);
  const o = await ortamAc(sahteAg(() => yanit()), (p) => acikYaml(p));
  const ilk = await finansAl(o.cagir);
  expect(ilk.durum).toBe('guncel');
  yanit = () => Response.json({ request_id: 'r'.repeat(300) }, { status: 502 });
  for (let i = 0; i < 2; i++) {
    simdi += 1000;
    const gorunum = await finansAl(o.cagir);
    expect(gorunum).toMatchObject({
      durum: 'eski', sonBasariliYenilemeMs: ilk.sonBasariliYenilemeMs,
      hatalar: expect.arrayContaining([expect.objectContaining({ istekId: 'r'.repeat(200) })]),
    });
    expect((await vadeAl(o.cagir)).kalemler).toHaveLength(2);
    expect(finansSnapshotDeposuOlustur(o.db).oku()?.ozet?.payments).toHaveLength(1);
  }
  const hizmet = ham.services[0]!;
  const taksit = ham.payments[0]!;
  const warnings = ['2026-11-24', '2026-11-25'].map(domain_expiry_date => ({
    code: 'domain_match_required', customer_id: taksit.customer_id, service_id: null, service_period_end: null,
    domain_expiry_date,
  }));
  const farkli = {
    ...ham, services: [hizmet, { ...hizmet, source_id: 'yeni-tur', service_type: 'bulut' }],
    payments: [taksit, { ...taksit, source_id: 'gbp', currency: 'GBP' }, { ...taksit, source_id: 'tl', currency: 'tl' }],
    warnings,
  };
  yanit = () => Response.json(farkli);
  const gorunum = await finansAl(o.cagir);
  expect(gorunum.durum).toBe('guncel');
  expect(gorunum.uyarilar.filter(u => u.mesaj.includes('Bilinmeyen hizmet'))).toHaveLength(1);
  expect(gorunum.hizmetler.filter(h => h.kaynak === 'customer_service')).toHaveLength(1);
  const vadeler = await vadeAl(o.cagir);
  expect(vadeler.toplamlar.tahsil).toMatchObject({ TRY: { adet: 1 }, eksikTutarAdedi: 2 });
  const domainler = vadeler.kalemler.filter(k => k.kaynak === 'project_domain');
  expect(new Set(domainler.map(k => k.kaynakId)).size).toBe(2);
  yanit = () => Response.json({ ...farkli, warnings: [...warnings].reverse() });
  await finansAl(o.cagir);
  expect((await vadeAl(o.cagir)).kalemler.filter(k => k.kaynak === 'project_domain')).toEqual(domainler);
});

it('PLT-02 · token rotasyonu, yeniden başlatma, Retry-After ve CRM yapılandırması', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const anahtar = { [SHOWCASE_OKUMA_ANAHTARI]: 'test-eski-token-6f1ce945' };
  const eskiToken = anahtar[SHOWCASE_OKUMA_ANAHTARI];
  const yeniToken = 'test-yeni-token-24f199a9';
  let http = 200;
  const ag = sahteAg(() => http === 200 ? Response.json(ornekOzet()) : Response.json({
    request_id: anahtar[SHOWCASE_OKUMA_ANAHTARI], message: `Bearer ${anahtar[SHOWCASE_OKUMA_ANAHTARI]}`,
  }, { status: http, headers: http === 429 ? { 'Retry-After': '3600' } : {} }));
  const yaml = (p: string) => acikYaml(p) + 'finans: {yenilemeDk: 15}\n';
  const o = await ortamAc(ag, yaml, { showcaseAnahtarlari: new ShowcaseBellekAnahtarlari(anahtar) });
  const ilkBasari = (await finansAl(o.cagir)).sonBasariliYenilemeMs;
  expect(ilkBasari).toBe(simdi);

  for (const [durum, kod] of [[401, 'yetkisiz'], [403, 'kapsam_reddedildi']] as const) {
    http = durum;
    simdi += 1000;
    const sonuc = await finansAl(o.cagir);
    expect(sonuc).toMatchObject({ durum: 'eski', sonBasariliYenilemeMs: ilkBasari });
    expect(sonuc.hatalar.at(-1)?.kod).toBe(kod);
    expect(JSON.stringify(sonuc)).not.toContain(eskiToken);
  }
  anahtar[SHOWCASE_OKUMA_ANAHTARI] = yeniToken;
  http = 200;
  expect((await finansAl(o.cagir)).durum).toBe('guncel');
  expect(ag.yetkiler.at(-1)).toBe(`Bearer ${yeniToken}`);
  http = 429;
  expect((await finansAl(o.cagir)).hatalar.at(-1)).toMatchObject({ kod: 'hiz_siniri', retryAfterSn: 3600 });
  const istekAdedi = ag.yetkiler.length;
  await o.host.kapat();
  expect(o.host.servisler.showcase.finans.calisiyor).toBe(false);

  http = 200;
  const host = await hostAc(o.ayar, temizlik);
  const cagir = await baglan(host, temizlik);
  expect((await finansAl(cagir)).durum).toBe('eski');
  expect(ag.yetkiler).toHaveLength(istekAdedi);
  simdi += 3600_000;
  expect((await finansAl(cagir)).durum).toBe('guncel');
  await writeFile(o.yamlYolu, yaml(o.proje).replace('yenilemeDk: 15', 'yenilemeDk: 1'));
  await yenidenYukle(cagir);
  simdi += 60_000;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(ag.yetkiler).toHaveLength(istekAdedi + 2);

  await writeFile(o.yamlYolu, yaml(o.proje).replace(`, url: ${SHOWCASE}`, ''));
  await yenidenYukle(cagir);
  expect(host.servisler.showcase.finans.calisiyor).toBe(false);
  await vi.advanceTimersByTimeAsync(15 * 60_000);
  expect(ag.yetkiler).toHaveLength(istekAdedi + 2);
  host.yazici.flush();
  const yerel = JSON.stringify([o.loglar, o.db.all('SELECT payload FROM event'), finansSnapshotDeposuOlustur(o.db).oku()]);
  expect(yerel).not.toContain(eskiToken);
  expect(yerel).not.toContain(yeniToken);
});

async function sahteCli(saglayici: 'codex' | 'agy') {
  const bin = join(kok, `sahte-${saglayici}`);
  const gozlem = { stdin: `${bin}.stdin`, argv: `${bin}.argv`, ortam: `${bin}.ortam` };
  const senaryo = join(kok, `${saglayici}.jsonl`);
  const adimlar = await readFile(join(CLI_DIZINI, 'senaryolar', `${saglayici}-basit.jsonl`), 'utf8');
  await writeFile(senaryo, `{"t":"stdinOku"}\n${adimlar}`);
  await writeFile(bin, [
    '#!/bin/sh', `export SAHTE_SENARYO='${senaryo}' SAHTE_STDIN_DOSYASI='${gozlem.stdin}'`,
    `export SAHTE_ARGV_DOSYASI='${gozlem.argv}' SAHTE_ENV_DOSYASI='${gozlem.ortam}'`,
    `exec '${join(CLI_DIZINI, 'bin', saglayici)}' "$@"`, '',
  ].join('\n'), { mode: 0o700 });
  return { bin, gozlem };
}

function kanaryaYaml(proje: string): string {
  return acikYaml(proje, TELEGRAM)
    .replace('odalar:\n', [
      '  - {id: codex-ana, saglayici: codex, home: varsayilan}',
      '  - {id: agy-ana, saglayici: agy, home: varsayilan}', 'odalar:\n',
    ].join('\n'))
    .replace('crm: ', [
      '  - {id: kodcu, oda: satis, rol: Yazıcı, saglayici: codex, model: gpt-6.1-terra, hesap: codex-ana, kalkan: kapali}',
      '  - {id: arastirmaci, oda: satis, rol: Araştırmacı, saglayici: agy, model: gemini-4-hydrogen-low, hesap: agy-ana, kalkan: kapali}',
      'crm: ',
    ].join('\n')) + [
      'gm: {planOnayi: true}',
      'rutinler: [{id: arastirma, her: gun, saat: "09:00", calisan: arastirmaci, etkin: true, telafi: sor}]', '',
    ].join('\n');
}

async function kosuDosyalari(host: CalisanHost, db: ReturnType<typeof dbAc>) {
  const satirlar = () => db.all<{ id: string; task_id: string; provider: string; status: string }>(
    'SELECT run.id, task_id, provider, run.status FROM run JOIN step ON step.id = run.step_id ORDER BY provider',
  );
  await vi.waitFor(() => expect(satirlar()).toMatchObject([
    { provider: 'agy', status: 'bitti' }, { provider: 'codex', status: 'bitti' },
  ]), { timeout: 5000 });
  return Promise.all(satirlar().flatMap(k => [
    readFile(join(host.yollar.veri, 'kosular', k.id, 'raw.jsonl'), 'utf8'),
    readFile(join(host.yollar.veri, 'ciktilar', k.task_id, 'rapor.md'), 'utf8'),
  ]));
}

it('PLT-01 · finans kanaryası Claude, Codex, agy, görev, olay, rapor ve Telegram çıktısına girmez', async () => {
  const kanarya = 'KANARYA-7781';
  const tutar = 77810.42;
  const ham = ornekOzet();
  const ag = sahteAg(() => Response.json({
    ...ham, services: [], payments: [{ ...ham.payments[0]!, customer_name: kanarya, amount: tutar }],
  }));
  const eskiQuery = ag.sahteler.query.getMockImplementation();
  if (eskiQuery === undefined) throw new Error('Sahte Claude eksik');
  ag.sahteler.query.mockImplementation((girdi: Parameters<ClaudeQuery>[0]) => {
    if (!JSON.stringify(girdi.prompt).includes('Sentetik plan isteği')) return eskiQuery(girdi);
    const plan = { ozet: 'Sentetik plan', adimlar: [{ birim: 'kodcu', gorev: 'Özetle', yetenek: 'kod', profilId: 'codex' }] };
    const sorgu: ClaudeSorgu = {
      async *[Symbol.asyncIterator]() {
        yield { type: 'system', subtype: 'init', session_id: 'sentetik-plan' };
        yield { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, result: JSON.stringify(plan) };
      },
      close: () => undefined,
    };
    return sorgu;
  });
  const [codex, agy] = await Promise.all([sahteCli('codex'), sahteCli('agy')]);
  const o = await ortamAc(ag, kanaryaYaml, { runtime: { binler: { codex: codex.bin, agy: agy.bin } } });
  await telegramOnayla(o.cagir);
  await macPolitikaKabul(o.cagir);
  const mac = sahteMacBagla(o.host.servisler.macKanali);
  expect((await finansAl(o.cagir)).taksitler).toMatchObject([{ musteriAd: kanarya, tutarKurus: 7781042 }]);
  expect((await vadeAl(o.cagir)).kalemler).toMatchObject([{ etiket: expect.stringContaining(kanarya) }]);
  await o.host.servisler.hesapRutin.rutin.tik({ simdi });
  simdi = ILK_AN;
  await o.host.servisler.bildirim.tikle();
  expect(ag.sahteler.query).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
  expect(spawnSync).not.toHaveBeenCalled();
  expect(mac.yukler).toHaveLength(1);
  expect(ag.mesajlar.some(m => m.includes('Ödeme vadesi'))).toBe(false);

  expect(await o.cagir('gorev.olustur', { calisanId: 'kodcu', prompt: 'Sentetik Codex görevi' })).toMatchObject({ ok: true });
  o.host.servisler.yetenek.depo.ekle({
    capabilityId: 'kod', provider: 'codex', accountRef: 'varsayilan', model: null, transport: 'cli',
    providerVersion: null, profileHash: 'oz:sentetik', status: 'available', evidenceLevel: 'denendi',
    evidenceRef: null, observedAt: simdi, result: {},
  });
  expect(await o.cagir('gm.planla', { prompt: 'Sentetik plan isteği' })).toMatchObject({
    ok: true, result: { tur: 'gorev', kaynak: 'router', routerCagrisi: 1 },
  });
  simdi += 10 * 60_000;
  await o.host.servisler.hesapRutin.rutin.tik({ simdi });
  expect(await o.cagir('rutin.calistir', { rutinId: 'arastirma', zaman: ILK_AN }))
    .toMatchObject({ ok: true, result: { durum: 'calisti' } });
  expect(await o.cagir('intake.baslat', { mesaj: 'Sentetik yeni iş' })).toMatchObject({ ok: true });
  expect(ag.sahteler.query).toHaveBeenCalledTimes(2);

  const dosyalar = await kosuDosyalari(o.host, o.db);
  const gozlemler = await Promise.all([codex, agy].flatMap(k =>
    Object.values(k.gozlem).map(yol => readFile(yol, 'utf8'))));
  expect(gozlemler[0]).toContain('Sentetik Codex görevi');
  expect(gozlemler[3]).toContain('arastirma');
  o.host.yazici.flush();
  const cikislar = JSON.stringify([
    dosyalar, gozlemler, ag.sahteler.query.mock.calls, vi.mocked(spawn).mock.calls, vi.mocked(spawnSync).mock.calls,
    o.db.all('SELECT prompt, plan_json FROM task'), o.db.all('SELECT instruction, input_report FROM step'),
    o.db.all('SELECT payload FROM event'), ag.mesajlar, mac.yukler, o.loglar,
  ]);
  expect(cikislar).not.toMatch(/KANARYA-7781|77810\.42|7781042|77[.,]810[.,]42/);
  expect(JSON.stringify(finansSnapshotDeposuOlustur(o.db).oku())).toContain(kanarya);
  expect(o.db.get<{ payload_json: string }>("SELECT payload_json FROM notification_outbox WHERE topic = 'payment_due'")?.payload_json)
    .toBe('{}');
}, 15_000);
