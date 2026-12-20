// W9a kapanış düzeltmelerinin birim testleri: sahne GM tohumu ve yan bina (D8 sahne.ts:84), onay kartı
// hedefleri (D8 yapilandirma.ts:88), Coolify/Şu An kayıt görünümü (D8 rpc.ts:10), ters eşleme (D8 sahne.ts:98),
// uzlaştırma listeleri (D8 uzlastirma.ts:128), görev gizliliği, özetin kişisel bloğu, M7 teslim ve artefakt adayları.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi, type CoolifyPaneli, type KosuTanimi, type Olay, type SimdiDurumSonucu } from '@ofis/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { kosuArtefaktAdaylari } from '../../src/baslat/artefaktAday.js';
import { intakeTeslimYaz } from '../../src/baslat/intake.js';
import { abonelikKasasi, ozelVadeIzniKur, vadeRpcKaynagi, type KasaTutucu } from '../../src/baslat/kisisel.js';
import type { Kasa } from '../../src/kisisel/kasa.js';
import { gmTamamla, kisiselSuz } from '../../src/baslat/sahne.js';
import { hedefGorunumu, hedefMetni } from '../../src/baslat/yapilandirma.js';
import { gorevGizliligiKur } from '../../src/cikis/gorevGizliligi.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { parametreleriCoz } from '../../src/cikis/tersEsleme.js';
import { dbAc } from '../../src/db.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { eylemListesi, gorevListesi, onayListesi } from '../../src/orkestrasyon/uzlastirma.js';
import { coolifyKayitGorunumu } from '../../src/ortamlar/coolify/kayitGorunumu.js';
import { gunlukOzetParcasi, type OzetKurumu } from '../../src/ozet/gorunum.js';
import { simdiKayitGorunumu } from '../../src/simdi/rpc.js';

const kok = mkdtempSync(join(tmpdir(), 'w9a-'));
afterAll(() => rmSync(kok, { recursive: true, force: true }));

const yaml = (ek: Record<string, unknown> = {}) => OfisYamlSemasi.parse({
  surum: 4, ofis: { ad: 'T' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } }, ...ek,
});

describe('sahne: GM tohumu ve kayıt modu yan binası', () => {
  it('yönetim çalışanı yoksa GM eklenir; varsa dokunulmaz; kurumlu `yonetim` odası çakışmaz', () => {
    const bos = gmTamamla({ kurumlar: [], odalar: [], calisanlar: [], projeler: [] });
    expect(bos.odalar).toEqual([{ id: 'yonetim', ad: 'Genel Müdür' }]);
    expect(bos.calisanlar).toEqual([{ id: 'genel-mudur', oda: 'yonetim', tur: 'yonetim' }]);
    const var_ = { kurumlar: [], odalar: [{ id: 'o', ad: 'O' }], calisanlar: [{ id: 'gm', oda: 'o', tur: 'yonetim' as const }], projeler: [] };
    expect(gmTamamla(var_)).toBe(var_);
    const cakisan = gmTamamla({ kurumlar: [], odalar: [{ id: 'yonetim', ad: 'Y', kurum: 'meanval' }], calisanlar: [], projeler: [] });
    expect(cakisan.calisanlar[0]).toMatchObject({ oda: 'yonetim-gm', tur: 'yonetim' });
  });

  it('kayıt modu: kişisel kanat çıkar; yan binadaki kişisel proje kalır, kurum rengi için kurum kaydı kalır', () => {
    const g = kisiselSuz({
      kurumlar: [{ id: 'meanval', ad: 'M' }, { id: 'kisisel', ad: 'K' }],
      odalar: [{ id: 'ev', ad: 'Ev', kurum: 'kisisel' }],
      calisanlar: [{ id: 'asistan', oda: 'ev' }],
      projeler: [
        { id: 'kanatta', kurum: 'kisisel', durum: 'aktif', oda: 'ev' },
        { id: 'podda', kurum: 'kisisel', durum: 'gecici', oda: 'ev' },
        { id: 'salonda', kurum: 'kisisel', durum: 'beklemede' },
      ],
    });
    expect(g.projeler).toEqual([{ id: 'podda', kurum: 'kisisel', durum: 'gecici' }, { id: 'salonda', kurum: 'kisisel', durum: 'beklemede' }]);
    expect(g.kurumlar.map((k) => k.id)).toEqual(['meanval', 'kisisel']);
    expect(g.odalar).toEqual([]);
    expect(g.calisanlar).toEqual([]);
  });
});

describe('onay kartı hedefi', () => {
  it('komut dizisi birleşir, nesne JSON, sır redakte, uzun metin kısalır, silinen null', () => {
    // D9 yapilandirma.ts:108: argüman sınırları korunur (boşluklu argüman ayrı görünür).
    expect(hedefMetni(['pnpm', 'dev', '--port', 4100])).toBe('["pnpm","dev","--port",4100]');
    expect(hedefMetni(['sh', '-c', 'a b'])).toBe('["sh","-c","a b"]');
    expect(hedefMetni({ program: 'node', args: ['x.js'] })).toBe('{"program":"node","args":["x.js"]}');
    expect(hedefMetni(`ghp_${'a'.repeat(36)}`)).not.toContain('a'.repeat(36));
    expect(hedefMetni('x'.repeat(400))).toBe('x'.repeat(400));
    expect(hedefMetni('x'.repeat(1400))?.length).toBe(1000);
    expect(hedefGorunumu('x'.repeat(1400)).tam).toBe(false);
    expect(hedefGorunumu('x'.repeat(1000)).tam).toBe(true);
    expect(hedefMetni(undefined)).toBeNull();
  });
});

describe('kayıt modu Coolify ve Şu An görünümü', () => {
  const panel: CoolifyPaneli = {
    panelId: 'main', kurumId: 'meanval', source: 'coolify', confidence: 'verified', stale: false, surum: '4', durum: 'incelendi', observedAt: 1,
    uygulamalar: [
      { uuid: 'eslenen-uuid', ad: 'musteri-a-web', durum: 'running', saglik: 'saglikli', fqdn: ['https://musteri-a.com'], sonDeploy: null, deployIncelendi: false },
      { uuid: 'gizli-uuid', ad: 'musteri-b-api', durum: 'running', saglik: 'saglikli', fqdn: ['https://musteri-b.com'],
        sonDeploy: { deploymentUuid: 'dep-gizli', deploymentStatus: 'finished', deploymentStartedAt: 1, deploymentFinishedAt: 2 }, deployIncelendi: true },
    ],
  };
  const veri = yaml({ projeler: { p: { kurum: 'meanval', canli: { coolify: { panel: 'main', uuid: 'eslenen-uuid' } } } },
    ortamlar: { coolify: [{ id: 'main', url: 'https://panel.test', kurum: 'meanval', sir: 'ofis.coolify.main' }] } });

  it('uzak uygulamanın adı/FQDN/kimliği çıkmaz; eşlenen uuid kalır', () => {
    const [g] = coolifyKayitGorunumu([panel], veri);
    const metin = JSON.stringify(g);
    expect(metin).not.toMatch(/musteri|gizli-uuid|dep-gizli/);
    expect(g?.uygulamalar.map((u) => [u.uuid, u.ad])).toEqual([['eslenen-uuid', 'Uygulama 1'], ['uygulama-2', 'Uygulama 2']]);
  });

  it('Şu An: hesap etiketi ve oturum klasörü düşer', () => {
    const s = { observedAt: 1, eventCursor: 0, employees: [{ hesapEtiketi: 'Müşteri X hesabı' }], applications: [],
      sessions: [{ cwd: '/Users/f/musteri-x' }], deployments: [panel], quotas: [{ hesapEtiketi: 'Müşteri X' }], bekleyenOnay: 0, kurumKullanimi: [],
    } as unknown as SimdiDurumSonucu;
    const g = simdiKayitGorunumu(s, { acik: () => true, etkin: () => veri });
    expect(JSON.stringify(g)).not.toMatch(/Müşteri|musteri/);
  });
});

describe('ters eşleme (kayıt modu takma ad → gerçek kimlik)', () => {
  it('yalnız listelenen metot alanı, yalnız mod açıkken çözülür', () => {
    const mod = new KayitModu({ takmaAdlar: () => ({ 'kuzey-insaat': 'Proje 1', 'Kuzey İnşaat': 'Proje 1', meanval: 'Kurum 1' }) });
    const p = { projeId: 'Proje 1', durum: 'aktif' };
    expect(parametreleriCoz('proje.durumDegistir', p, mod)).toBe(p);
    mod.ayarla(true);
    expect(parametreleriCoz('proje.durumDegistir', p, mod)).toEqual({ projeId: 'kuzey-insaat', durum: 'aktif' });
    expect(parametreleriCoz('proje.durumDegistir', { projeId: 'kuzey-insaat', durum: 'aktif' }, mod)).toEqual({ projeId: 'kuzey-insaat', durum: 'aktif' });
    expect(parametreleriCoz('gorev.olustur', { projeId: 'Proje 1' }, mod)).toEqual({ projeId: 'Proje 1' });
  });
});

describe('uzlaştırma listeleri ve görev gizliliği', () => {
  const db = dbAc(':memory:');
  cekirdek001.uygula(db);
  for (const [id, sinif] of [['g-is', 'is'], ['g-ozel', 'ozel']] as const) {
    db.run("INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity, plan_json) VALUES (?, 1, 'kullanici', 'p', 'c', 'suruyor', ?, ?)",
      id, sinif, JSON.stringify({ ozet: `plan ${id}` }));
    db.run("INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, ?, 0, 'c', 'p1', '', 'calisiyor')", `s-${id}`, id);
    db.run("INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at, attribution_hit) VALUES (?, ?, 1, 'agy', 'h', '/x', 'x', 'calisiyor', 5, 1)", `r-${id}`, `s-${id}`);
    db.run("INSERT INTO approval(id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at) VALUES (?, ?, ?, 'dis_eylem', 'git.push', 'Git push', '{}', 'bekliyor', 7)", `a-${id}`, `r-${id}`, id);
    db.run("INSERT INTO proposal(id, task_id, run_id, kind, project_id, payload_json, status) VALUES (?, ?, ?, 'bilgi', 'p1', ?, 'acik')",
      `e-${id}`, id, `r-${id}`, JSON.stringify({ oneri: { tur: 'bilgi', neden: 'n' }, bilesik: false }));
  }

  it('mod kapalıyken hepsi, açıkken yalnız `is` görevin satırları', () => {
    expect(gorevListesi(db, false).gorevler.map((g) => g.gorevId)).toEqual(['g-is', 'g-ozel']);
    expect(gorevListesi(db, false).gorevler[0]).toMatchObject({ calisanId: 'c', projeId: 'p1', durum: 'suruyor', sonRunId: 'r-g-is', atifSayisi: 1, planOzeti: 'plan g-is', ts: 5 });
    expect(gorevListesi(db, true).gorevler.map((g) => g.gorevId)).toEqual(['g-is']);
    // Kart akışı güncel hassasiyeti buradan okur (ekli yanıt `is` → `ozel` olay taşımaz).
    expect(gorevListesi(db, false).gorevler.map((g) => g.sensitivity)).toEqual(['is', 'ozel']);
    expect(gorevListesi(db, false, null, 'g-ozel').gorevler).toMatchObject([{ gorevId: 'g-ozel', sensitivity: 'ozel' }]);
    // D9 uzlastirma.ts:49: kayıt modunda onay özeti, plan özeti ve kart ayrıntısı host'tan çıkmaz.
    expect(onayListesi(db, true).onaylar).toEqual([{ onayId: 'a-g-is', runId: 'r-g-is', gorevId: 'g-is', tur: 'git.push', ozet: '', ts: 7 }]);
    expect(onayListesi(db, false).onaylar[0]?.ozet).toBe('Git push');
    expect(gorevListesi(db, true).gorevler[0]?.planOzeti).toBeNull();
    expect(eylemListesi(db, true).eylemler[0]?.kart).toEqual({ oneri: { tur: 'bilgi', neden: 'Kayıt modunda gizli' }, bilesik: false });
    expect(onayListesi(db, false).onaylar).toHaveLength(2);
    expect(eylemListesi(db, true).eylemler.map((e) => e.eylemId)).toEqual(['e-g-is']);
  });

  it('olay görev/koşu/adım kimliğiyle görevine çözülür', () => {
    const gizli = gorevGizliligiKur(db);
    expect(gizli({ type: 'gorev.olustu', gorevId: 'g-ozel' })).toBe(true);
    expect(gizli({ type: 'text', runId: 'r-g-ozel' })).toBe(true);
    expect(gizli({ type: 'adim.bitti', adimId: 's-g-ozel' })).toBe(true);
    expect(gizli({ type: 'gorev.olustu', gorevId: 'g-is' })).toBe(false);
    expect(gizli({ type: 'now.updated' })).toBe(false);
    const mod = new KayitModu({ takmaAdlar: () => ({}) });
    mod.gizlilikBagla(gizli);
    expect(mod.olayGizliMi({ gorevId: 'g-ozel' })).toBe(false);
    mod.ayarla(true);
    expect(mod.olayGizliMi({ gorevId: 'g-ozel' })).toBe(true);
    mod.gizlilikBagla(() => { throw new Error('x'); });
    expect(mod.olayGizliMi({ gorevId: 'g-is' })).toBe(true);
  });

  it('is → ozel yükselişi önbellekte bayat kalmaz (ekli yanıt)', () => {
    const gizli = gorevGizliligiKur(db);
    expect(gizli({ gorevId: 'g-is' })).toBe(false);
    expect(gizli({ runId: 'r-g-is' })).toBe(false);
    expect(gizli({ adimId: 's-g-is' })).toBe(false);
    db.run("UPDATE task SET sensitivity = 'ozel' WHERE id = 'g-is'");
    expect(gizli({ gorevId: 'g-is' })).toBe(true);
    expect(gizli({ runId: 'r-g-is' })).toBe(true);
    expect(gizli({ adimId: 's-g-is' })).toBe(true);
  });
});

describe('günlük özetin kişisel bloğu', () => {
  const kisisel = (ek: Partial<OzetKurumu> = {}): OzetKurumu =>
    ({ id: 'kisisel', ad: 'Kişisel', biten: 0, bekleyen: 0, calisan: 0, vade: 0, projeler: [], ...ek });
  const pencere = { ilkGun: '2026-11-22', sonGun: '2026-11-22' };

  it('takvim/yapılacaklar blokları Kişisel altında; kayıt modunda hiç yok', () => {
    const metin = gunlukOzetParcasi(pencere, [kisisel({ vade: 2, ekBloklar: ['Takvim\n• 10:00 Toplantı'] })], null, null)?.text ?? '';
    expect(metin).toContain('Kişisel\nVade: 2\n\nTakvim\n• 10:00 Toplantı');
    expect(gunlukOzetParcasi(pencere, [kisisel({ ekBloklar: ['Yapılacaklar: 3'] })], null, null)?.text).toContain('Kişisel\nYapılacaklar: 3');
    expect(gunlukOzetParcasi(pencere, [kisisel({ ekBloklar: ['Takvim'] })], {}, null)?.text).not.toContain('Takvim');
  });
});

describe('M7 teslim olayı ve artefakt adayları', () => {
  it('teslim: İş Kabul → proje sorumlusu (kimlik = proje kimliği); bilinmeyen proje olay yazmaz', () => {
    const olaylar: Olay[] = [];
    const veri = yaml({
      hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }], odalar: [{ id: 'o', ad: 'O' }],
      calisanlar: [{ id: 'kabul', oda: 'o', rol: 'İş Kabul', saglayici: 'claude', hesap: 'claude-ana' }],
      projeler: { yeni: { kurum: 'meanval' } },
    });
    intakeTeslimYaz({ yaz: (o) => { olaylar.push(o); } }, veri, 'yeni', 9);
    intakeTeslimYaz({ yaz: (o) => { olaylar.push(o); } }, veri, 'yok', 9);
    expect(olaylar).toEqual([{ type: 'intake.teslim', ts: 9, calisanId: 'kabul', hedefCalisanId: 'yeni', projeId: 'yeni' }]);
  });

  it('dosya olayı yoksa hiçbir sağlayıcı kullanıcının aynı aralıkta kaydettiği görseli almaz', async () => {
    const proje = join(kok, 'proje');
    mkdirSync(proje, { recursive: true });
    writeFileSync(join(proje, 'kullanici.png'), 'x');
    const t = { runId: 'r', calisanId: 'c', hesapId: 'h', cwd: proje, ekDizinler: [], model: 'm', erisim: 'tam', kalkan: true,
      prompt: '', ekTalimat: '', tavan: { maxTurns: 1, zamanAsimiDk: 1 } } satisfies KosuTanimi;
    const pencere = { baslangicMs: Date.now() - 60_000, bitisMs: Date.now() + 60_000 };
    expect((await kosuArtefaktAdaylari('agy', t, pencere, {}, kok)).adaylar).toEqual([]);
    expect((await kosuArtefaktAdaylari('codex', t, pencere, {}, kok)).adaylar).toEqual([]);
    expect((await kosuArtefaktAdaylari('claude', t, pencere, {}, kok)).adaylar).toEqual([]);
    writeFileSync(join(proje, 'kosu.png'), 'x');
    expect((await kosuArtefaktAdaylari('claude', t, pencere, { degisenYollar: ['kosu.png'] }, kok)).adaylar)
      .toEqual([join(proje, 'kosu.png')]);

    const oturum = join(kok, '.gemini', 'antigravity-cli', 'brain', 'oturum');
    const gecmis = join(oturum, '..', 'gecmis');
    mkdirSync(oturum, { recursive: true });
    mkdirSync(gecmis);
    const cikti = join(oturum, 'uretilen.png');
    writeFileSync(cikti, 'x');
    writeFileSync(join(gecmis, 'eski-kosu.png'), 'x');
    expect(await kosuArtefaktAdaylari('agy', t, pencere, { oturumId: 'oturum' }, kok))
      .toEqual({ adaylar: [cikti], kokler: [proje, oturum] });
  });
});

describe('abonelik kapalıyken kasa faturaları (D8 kisisel.ts:84)', () => {
  it('`abonelik.etkin: false` → okuma boş, özel vade izni yok, RPC kasası kapalı görünür', () => {
    const fatura = { id: 'f1', active: true, olayDurumu: 'bekliyor' };
    const depo = { faturalar: () => [fatura], baglar: () => [], donemleriYaz: () => undefined };
    const kasa = { durum: 'acik', abonelik: () => depo } as unknown as Kasa;
    const t = { al: () => kasa, vekil: kasa, denetle: () => undefined, kapat: () => undefined } as KasaTutucu;
    let veri = yaml({ abonelik: { etkin: true } });
    const etkin = () => veri;
    const rpc = abonelikKasasi(t, etkin);
    expect(vadeRpcKaynagi(t, etkin).faturalar()).toHaveLength(1);
    expect(ozelVadeIzniKur(t, etkin)('f1')).toBe(true);
    expect(rpc.durum).toBe('acik');
    veri = yaml({ abonelik: { etkin: false }, kisisel: { notlar: { etkin: true } } });
    expect(vadeRpcKaynagi(t, etkin).faturalar()).toEqual([]);
    expect(ozelVadeIzniKur(t, etkin)('f1')).toBe(false);
    expect(rpc.durum).toBe('kapali');
    expect(() => rpc.abonelik()).toThrow();
  });
});
