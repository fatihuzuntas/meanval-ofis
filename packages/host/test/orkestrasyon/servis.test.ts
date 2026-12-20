// Görev yaşam döngüsü (sahte taşıyıcı): oluştur → kuyruk → koşu → rapor; iptal, devam, kota kapıları,
// tavan, limitte sabit hesap (M3 kabul 6, 8, 18).
import { realpathSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KosuTanimi } from '@ofis/contracts';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { profilOku } from '../../src/orkestrasyon/profil.js';
import { bekle, durum, geciciDizin, kayit, kur, SAHTE_SIR, SahteAdaptor, SIR_DESENI, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const tamam = (rapor = 'İş bitti.') => () => ({
  oturumId: 'oturum-1',
  olaylar: [
    { type: 'started' as const },
    { type: 'text' as const, text: 'çalışıyorum' },
    { type: 'usage' as const, in: 100, out: 20, costUsd: 0.01 },
    { type: 'done' as const, rapor },
  ],
});

describe('görev oluştur → koşu → rapor', () => {
  it('not köprüsünün özel sınıfını yazar ve olağan hat üzerinden finans çağrısı açmaz', async () => {
    const claude = new SahteAdaptor('claude', tamam());
    k = await kur(dizin, kayit(claude));
    const parametreler = { calisanId: 'yazar', prompt: 'Onaylanan not' };
    const ozel = await k.servis.olustur({ ...parametreler, sensitivity: 'ozel' });
    expect(k.db.get('SELECT sensitivity FROM task WHERE id = ?', ozel.gorevId)).toEqual({ sensitivity: 'ozel' });
    await expect(k.servis.olustur({ ...parametreler, sensitivity: 'finans' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    expect(k.db.get('SELECT COUNT(*) AS n FROM task')).toEqual({ n: 1 });
  });

  it('yalnız UI kökenli görev gorev_kokeni kaydı alır (finans doğrudan yazım şartı)', async () => {
    k = await kur(dizin, kayit(new SahteAdaptor('claude', tamam())));
    const ui = await k.servis.olustur({ calisanId: 'yazar', prompt: 'a' }, { kokeni: 'ui' });
    const gm = await k.servis.olustur({ calisanId: 'yazar', prompt: 'b' });
    const kokeni = (id: string) => k!.db.get("SELECT data_json FROM env_snapshot WHERE kind = 'gorev_kokeni' AND target = ?", id);
    expect(kokeni(ui.gorevId)).toEqual({ data_json: '{"kokeni":"ui"}' });
    expect(kokeni(gm.gorevId)).toBeUndefined();
  });

  it('doğrudan görev çalışana gider; run/task bitti, rapor dosyası ve sabit profil yazılır', async () => {
    const claude = new SahteAdaptor('claude', tamam());
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'README düzelt' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    const run = k.db.get<Record<string, unknown>>('SELECT * FROM run WHERE id = ?', s.kosuId)!;
    expect(run).toMatchObject({ provider: 'claude', account_id: 'claude-ana', model: 'fable', tok_in: 100, tok_out: 20, cost_usd: 0.01, session_id: 'oturum-1' });
    expect(String(run['config_hash'])).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(String(run['capability_profile_json']))).toMatchObject({ saglayici: 'claude', tasiyici: { resume: true } });
    expect(k.db.get('SELECT status FROM task WHERE id = ?', s.gorevId)).toEqual({ status: 'bitti' });
    const rapor = await readFile(String(run['report_path']), 'utf8');
    expect(run['report_path']).toBe(join(dizin, 'veri', 'ciktilar', s.gorevId, 'rapor.md'));
    expect(rapor).toContain('İş bitti.');
    expect(rapor).toContain('$0.0100');
    expect(rapor).toContain('Kullanım: giriş 100 · çıkış 20');
    expect(claude.tanimlar[0]).toMatchObject({ prompt: 'README düzelt', hesapId: 'claude-ana', kalkan: false });
    expect(claude.tanimlar[0]?.ekTalimat).toContain('atfı');
    const turler = k.olaylar().map((o) => o.type);
    expect(turler).toEqual(expect.arrayContaining(['gorev.olustu', 'adim.kuyrukta', 'gorev.basladi', 'adim.basladi', 'started', 'done', 'adim.bitti', 'gorev.bitti']));
    expect(await profilOku(join(dizin, 'veri', 'kosular'), s.kosuId)).toMatchObject({ hesapId: 'claude-ana', saglayici: 'claude' });
  });

  it.each([
    { secim: undefined, beklenen: 'medium' },
    { secim: 'xhigh', beklenen: 'xhigh' },
  ] as const)('görev effort seçimi $secim iken profilde $beklenen kullanılır', async ({ secim, beklenen }) => {
    const claude = new SahteAdaptor('claude', tamam());
    k = await kur(dizin, kayit(claude));
    const calisan = k.veri.calisanlar?.find(c => c.id === 'yazar');
    if (calisan === undefined) throw new Error('Yazar ayarı bulunamadı');
    calisan.effort = 'medium';
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'iş', effort: secim });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    expect(claude.tanimlar[0]?.effort).toBe(beklenen);
    expect(await profilOku(join(dizin, 'veri', 'kosular'), s.kosuId)).toMatchObject({ effort: beklenen });
  });

  it('kabul 6: olay tablosu, rapor dosyası ve görev kaydında token deseni yok', async () => {
    const claude = new SahteAdaptor('claude', () => ({
      olaylar: [
        { type: 'started' }, { type: 'text', text: `anahtar ${SAHTE_SIR}` },
        { type: 'tool_use', phase: 'start', kind: 'command', ad: 'Bash', ozet: `curl -H "x-api-key: ${SAHTE_SIR}"` },
        { type: 'done', rapor: `Bitti; kullanılan ${SAHTE_SIR}` },
      ],
    }));
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: `şu anahtarla dene ${SAHTE_SIR}` });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    for (const o of k.olaylar()) expect(o.payload).not.toMatch(SIR_DESENI);
    expect(JSON.stringify(k.db.all('SELECT * FROM task'))).not.toMatch(SIR_DESENI);
    expect(JSON.stringify(k.db.all('SELECT * FROM step'))).not.toMatch(SIR_DESENI);
    const yol = k.db.get<{ report_path: string }>('SELECT report_path FROM run WHERE id = ?', s.kosuId)!.report_path;
    expect(await readFile(yol, 'utf8')).not.toMatch(SIR_DESENI);
    // Taşıyıcıya da redaksiyonlu prompt gider.
    expect(claude.tanimlar[0]?.prompt).not.toMatch(SIR_DESENI);
  });

  it('projeli çalışan: proje sorumlusu kendi projesinde koşar; rol çalışanında yanlış proje reddedilir', async () => {
    const codex = new SahteAdaptor('codex', tamam());
    k = await kur(dizin, kayit(codex, new SahteAdaptor('claude', tamam())));
    const sorumlu = k.veri.projeler?.['kukla']?.sorumlu;
    if (sorumlu === undefined) throw new Error('Proje sorumlusu bulunamadı');
    sorumlu.effort = 'low';
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'kukla', prompt: 'test' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    expect(codex.tanimlar[0]).toMatchObject({ cwd: realpathSync(join(dizin, 'proje')), model: 'gpt-6.1-terra', hesapId: 'codex-ana', effort: 'low' });
    // Codex üst sınırı high: profil ve tanım CLI'nin çalıştırdığı düzeyi taşır.
    const max = await k.servis.olustur({ calisanId: 'kukla', prompt: 'test', effort: 'max' });
    await bekle(() => durum(k!.db, max.kosuId) === 'bitti');
    expect(codex.tanimlar[1]).toMatchObject({ effort: 'high' });
    await expect(k.servis.olustur({ calisanId: 'yazar', prompt: 'x', projeId: 'kukla' })).rejects.toMatchObject({ kod: 'proje_yok' });
    await expect(k.servis.olustur({ calisanId: 'yok', prompt: 'x' })).rejects.toMatchObject({ kod: 'calisan_yok' });
  });

  it('göreli proje yolu YAML dizininden çözülür, fiyatı olmayan koşunun maliyeti bilinmiyor', async () => {
    const codex = new SahteAdaptor('codex', () => ({ olaylar: [{ type: 'usage', in: 12, out: 5 }] }));
    k = await kur(dizin, kayit(codex));
    const p = k.veri.projeler?.['kukla'];
    if (p) p.yol = '../proje';
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'kukla', prompt: 'iş' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    const kosu = k.db.get<{ cost_usd: number | null; report_path: string }>('SELECT cost_usd, report_path FROM run WHERE id = ?', s.kosuId);
    expect(kosu?.cost_usd).toBeNull();
    expect(await readFile(kosu!.report_path, 'utf8')).toContain('Maliyet (API eşdeğeri tahmini): bilinmiyor');
  });

  it('sağlayıcı kayıtlı değilse görev oluşmaz', async () => {
    k = await kur(dizin, kayit(new SahteAdaptor('claude', tamam())));
    await expect(k.servis.olustur({ calisanId: 'kukla', prompt: 'x' })).rejects.toMatchObject({ kod: 'saglayici_yok' });
    expect(k.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM task')?.n).toBe(0);
  });

  it('açık yetenek: kapı yoksa ya da hazır değilse başlatılmaz, elle devam yolu döner', async () => {
    k = await kur(dizin, kayit(new SahteAdaptor('claude', tamam())), {
      yetenekOnKosulu: async () => ({ izin: false, durum: 'baglanti_gerekli', gerekce: 'Figma bağlı değil', elleDevam: 'Figma MCP bağla' }),
    });
    const hata = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x', yetenek: 'figma' }).catch((e: unknown) => e);
    expect(hata).toBeInstanceOf(IpcHatasi);
    expect(hata).toMatchObject({ kod: 'yetenek_hazir_degil', message: expect.stringContaining('Figma MCP bağla') });
  });
});

describe('iptal ve devam', () => {
  it('koşan görev iptal edilir; gorev.devamEt yeni koşu (deneme 2) açar ve biter', async () => {
    let asili = true;
    const claude = new SahteAdaptor('claude', () => (asili ? { olaylar: [{ type: 'started' }], asili: true } : tamam()()));
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'uzun iş' });
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    expect(k.servis.iptal({ gorevId: s.gorevId })).toEqual({ iptal: true, durum: 'iptal' });
    await bekle(() => durum(k!.db, s.kosuId) === 'iptal');
    asili = false;
    const d = await k.servis.devamEt({ gorevId: s.gorevId });
    expect(d.oncekiKosuId).toBe(s.kosuId);
    expect(k.olaylar().filter(o => o.type === 'gorev.basladi')).toHaveLength(2);
    await bekle(() => durum(k!.db, d.kosuId) === 'bitti');
    expect(k.db.get('SELECT attempt FROM run WHERE id = ?', d.kosuId)).toEqual({ attempt: 2 });
    expect(k.db.get('SELECT status FROM task WHERE id = ?', s.gorevId)).toEqual({ status: 'bitti' });
    expect(claude.tanimlar[1]?.resumeSessionId).toBeUndefined();
  });

  it('kuyruktaki koşu iptalde hiç başlamaz', async () => {
    const claude = new SahteAdaptor('claude', tamam());
    k = await kur(dizin, kayit(claude));
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' }); // baslat() çağrılmadı: kuyrukta
    expect(k.servis.iptal({ gorevId: s.gorevId }).iptal).toBe(true);
    await k.servis.baslat();
    expect(durum(k.db, s.kosuId)).toBe('iptal');
    expect(claude.tanimlar).toHaveLength(0);
  });
});

describe('kabul 8: kota ve tavanlar', () => {
  const haftalikYaz = (kur: Kurulum, kullanim: number) => kur.db.run(
    `INSERT INTO account_state(account_id, health, windows_json, observed_at, source) VALUES ('claude-ana', 'hazir', ?, ?, 'kosu')`,
    JSON.stringify({ seven_day: { kullanim, sifirlanma: Date.now() + 86_400_000, durum: 'allowed_warning', ts: Date.now() } }), Date.now(),
  );

  it('ofisDur üstünde elle görev "yine de çalıştır" ister; tıklamayla başlar', async () => {
    const claude = new SahteAdaptor('claude', tamam());
    k = await kur(dizin, kayit(claude));
    haftalikYaz(k, 0.95);
    await expect(k.servis.olustur({ calisanId: 'yazar', prompt: 'x' })).rejects.toMatchObject({ kod: 'ofis_dur' });
    expect(k.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM task')?.n).toBe(0);
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x', yineDeCalistir: true });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    // Tasarruf eşiği üstünde tasarruf modeli: model değişir, hesap değişmez.
    expect(claude.tanimlar[0]).toMatchObject({ model: 'sonnet', hesapId: 'claude-ana' });
  });

  it('allowed_warning hesabı limitli yapmaz; koşu tamamlanır', async () => {
    const claude = new SahteAdaptor('claude', () => ({
      olaylar: [
        { type: 'started' },
        { type: 'rate_limit', status: 'allowed_warning', window: 'seven_day', utilization: 0.8, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
        { type: 'done', rapor: 'tamam' },
      ],
    }));
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    const [g] = (await k.servis.hesapYokla({ hesapId: 'claude-ana' })).hesaplar;
    expect(g).toMatchObject({ saglik: 'hazir', haftalik: 0.8, tasarrufUstunde: true, ofisDurUstunde: false });
    expect(k.servis.kota.uygunMu('claude-ana')).toBe(true);
  });

  it('bütçe tavanını aşan koşu durdurulur (hata, tavanAsildi)', async () => {
    const claude = new SahteAdaptor('claude', () => ({
      olaylar: [{ type: 'started' }, { type: 'usage', in: 1, out: 1, costUsd: 5 }], asili: true,
    }));
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'arastirmaci', prompt: 'x' }); // sonnet: 3 USD tavanı
    await bekle(() => durum(k!.db, s.kosuId) === 'hata');
    const hata = k.olaylar().find((o) => o.type === 'adim.hata');
    expect(JSON.parse(hata!.payload)).toMatchObject({ neden: 'tavanAsildi' });
    expect(claude.tanimlar[0]?.tavan).toMatchObject({ maxTurns: 60, maxBudgetUsd: 3 });
  });

  it('günlük Claude tavanı aşıldıysa tıklama ister', async () => {
    k = await kur(dizin, kayit(new SahteAdaptor('claude', tamam())));
    k.db.run(`INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t', 1, 'kullanici', 'p', 'yazar', 'bitti')`);
    k.db.run(`INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s', 't', 0, 'yazar', 'p', 'bitti')`);
    k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at, cost_usd)
      VALUES ('r', 's', 1, 'claude', 'claude-ana', '/', 'h', 'bitti', ?, 25)`, Date.now());
    await expect(k.servis.olustur({ calisanId: 'yazar', prompt: 'x' })).rejects.toMatchObject({ kod: 'gunluk_tavan' });
  });
});

describe('kabul 18: limitte otomatik hesap/sağlayıcı değişimi yok', () => {
  it('rejected → limit_bekliyor; kuyruk bekler; limit kalkınca AYNI hesapla oturumdan sürer', async () => {
    let saat = Date.now();
    let reddet = true;
    const claude = new SahteAdaptor('claude', (t: KosuTanimi) => (reddet && t.resumeSessionId === undefined ? {
      oturumId: 'oturum-L',
      olaylar: [{ type: 'started' }, { type: 'rate_limit', status: 'rejected', window: 'five_hour', resetsAt: Math.floor(saat / 1000) + 60 }],
      sonuc: { durum: 'limitli' },
    } : tamam()()));
    const codex = new SahteAdaptor('codex', tamam());
    k = await kur(dizin, kayit(claude, codex), { saat: () => saat });
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'iş 1' });
    await bekle(() => durum(k!.db, s.kosuId) === 'limit_bekliyor');
    expect(k.servis.kota.uygunMu('claude-ana')).toBe(false);
    // Aynı hesaptaki yeni iş başlamaz; başka hesaba/sağlayıcıya taşınmaz.
    const s2 = await k.servis.olustur({ calisanId: 'arastirmaci', prompt: 'iş 2' });
    await new Promise((r) => setTimeout(r, 80));
    expect(durum(k.db, s2.kosuId)).toBe('kuyrukta');
    expect(codex.tanimlar).toHaveLength(0);
    expect(claude.tanimlar.every((t) => t.hesapId === 'claude-ana')).toBe(true);
    reddet = false;
    saat += 61_000; // sıfırlanma geçti
    await bekle(() => k!.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM run WHERE status = 'bitti'")!.n === 2);
    const devam = claude.tanimlar.find((t) => t.resumeSessionId === 'oturum-L');
    expect(devam).toMatchObject({ hesapId: 'claude-ana', model: 'fable', calisanId: 'yazar' });
    const hashler = k.db.all<{ config_hash: string }>('SELECT config_hash FROM run WHERE step_id = (SELECT step_id FROM run WHERE id = ?) ORDER BY attempt', s.kosuId);
    expect(new Set(hashler.map((h) => h.config_hash)).size).toBe(1);
  });

  it('yapılandırma değişse de kosu.devam koşunun sabit profilini (eski hesap) kullanır', async () => {
    let asili = true;
    const claude = new SahteAdaptor('claude', () => (asili ? { oturumId: 'o-2', olaylar: [{ type: 'started' }], asili: true } : tamam()()));
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    await k.servis.durdur(); // host kapanışı: interrupted
    expect(durum(k.db, s.kosuId)).toBe('interrupted');
    const c = k.veri.calisanlar?.find((x) => x.id === 'yazar');
    if (c) c.hesap = 'claude-yedek'; // Kullanıcı elle atadı
    asili = false;
    await k.servis.baslat();
    const d = await k.servis.kosuDevam({ kosuId: s.kosuId });
    await bekle(() => durum(k!.db, d.kosuId) === 'bitti');
    expect(claude.tanimlar[1]).toMatchObject({ resumeSessionId: 'o-2', hesapId: 'claude-ana' });
    // Yeni görev ise yeni atamayı kullanır.
    const y = await k.servis.olustur({ calisanId: 'yazar', prompt: 'yeni' });
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');
    expect(claude.tanimlar[2]).toMatchObject({ hesapId: 'claude-yedek' });
  });

  it('resume desteklemeyen taşıyıcıda kosu.devam reddedilir; hariciYap external yapar', async () => {
    const claude = new SahteAdaptor('claude', () => ({ oturumId: 'o-3', olaylar: [{ type: 'started' }], asili: true }), { resume: false });
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    await k.servis.durdur();
    await expect(k.servis.kosuDevam({ kosuId: s.kosuId })).rejects.toMatchObject({ kod: 'devam_edilemez' });
    expect(await k.servis.hariciYap({ kosuId: s.kosuId })).toEqual({ kosuId: s.kosuId, durum: 'external', komutDosyasi: null });
    expect(durum(k.db, s.kosuId)).toBe('external');
  });
});
