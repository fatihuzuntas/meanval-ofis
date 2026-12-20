import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IntakeKayitDurumuSemasi, OfisYamlSemasi, YanitSemasi } from '@ofis/contracts';
import { parse } from 'yaml';
import { cekirdekMetotlariKaydet } from '../../src/ipc/metotlar.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { KurumEsleme } from '../../src/kurum/esleme.js';
import { Istemci, idIle } from '../yardimci/istemci.js';
import { govdeAl, makbuzUret, makbuzYanit, MEVCUT_ID, onay, secim, taslakAc, testKur, type SahteMakbuz } from './m1aYardimci.js';

let kok: string;
const temizlik: (() => void | Promise<void>)[] = [];

beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'm1ac-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  rmSync(kok, { recursive: true, force: true });
});

function kur(fetchFn = vi.fn<typeof fetch>(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))))) {
  const f = testKur(kok, fetchFn);
  const ac = () => {
    const oturum = f.ac();
    temizlik.push(() => oturum.db.kapat());
    return oturum;
  };
  return { ...f, ac, ...ac(), fetchFn };
}

describe('M1a İş Kabul', () => {
  it('eksik alanları sorar; önizleme yalnız yerel çıktı yazar ve teklif varsayılanı taslaktır', async () => {
    const { kayit, fetchFn, db, ciktiYolu } = kur();
    const { oturumId } = await kayit.oturumlar.baslat();
    await kayit.oturumlar.yanitla({ oturumId, alanlar: {
      musteriAd: 'Sentetik', baslik: 'Site', fiyat: { tutarKurus: 50000, paraBirimi: 'TRY' },
    } });
    await expect(kayit.onayHazirla(secim(oturumId))).rejects.toMatchObject({
      kod: 'onizleme_eksik', alanlar: expect.arrayContaining(['baslangic', 'bitis', 'odemePlani']),
    });
    const d = await kayit.onayHazirla(secim(oturumId, { niyet: 'teklif_hazirla' }));
    const teklif = join(ciktiYolu, oturumId, 'teklif.json');
    expect(JSON.parse(readFileSync(teklif, 'utf8'))).toMatchObject({
      project: null, payments: [], services: [], proposal: { publish: false },
    });
    expect(statSync(teklif).mode & 0o777).toBe(0o600);
    expect(d.asama).toBe('onay_bekliyor');
    expect(db.all("SELECT * FROM approval WHERE status = 'izin'")).toHaveLength(0);
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(kayit.kaydet(onay(d))).resolves.toMatchObject({ asama: 'kaydedildi', kurulum: 'yok' });
  });

  it.each(['gecici', 'aktif'] as const)('IPC → sahte HTTP → %s proje ve docs çıktısı', async durum => {
    const { kayit, fetchFn, db, ciktiYolu, yamlOku, config } = kur();
    const soketYolu = join(kok, 'h.sock');
    const token = 'b'.repeat(64);
    const sunucu = new IpcSunucusu({ soketYolu, token, hostVersion: 'test' });
    const yayinci = new OlayYazici(db);
    temizlik.push(() => yayinci.kapat(), () => sunucu.kapat());
    cekirdekMetotlariKaydet({
      sunucu, yayinci, hostVersion: 'test', intakeKayit: kayit, kurumEsleme: new KurumEsleme(config, () => []),
    });
    await sunucu.dinle();
    const istemci = await Istemci.ac(soketYolu);
    temizlik.push(() => void istemci.soket.destroy());
    istemci.gonder({ protocolVersion: 1, token, rol: 'ui' });
    await istemci.bekle(1);

    const id = await taslakAc(kayit, { proje: { projeAdi: 'Sentetik site', yerelKlasor: null, repo: 'ornek/site', durum } });
    const hazir = secim(id, { yayin: true });
    istemci.gonder({ v: 1, id: 'kart', method: 'intake.onayHazirla', params: hazir });
    const kartYaniti = YanitSemasi.parse(await istemci.bul(idIle('kart')));
    expect(kartYaniti.ok).toBe(true);
    if (!kartYaniti.ok) throw new Error(kartYaniti.hata.kod);
    const kart = IntakeKayitDurumuSemasi.parse(kartYaniti.result);
    expect(kart.kart?.etkiler).toEqual(['db.canli', 'yayin']);
    expect(fetchFn).not.toHaveBeenCalled();

    istemci.gonder({ v: 1, id: 'kaydet', method: 'intake.kaydet', params: onay(kart) });
    const sonuc = YanitSemasi.parse(await istemci.bul(idIle('kaydet')));
    expect(sonuc.ok).toBe(true);
    if (!sonuc.ok) throw new Error(sonuc.hata.kod);
    const g = IntakeKayitDurumuSemasi.parse(sonuc.result);
    expect(g).toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir', makbuz: { odemeIdleri: [expect.any(String)] } });
    const proje = OfisYamlSemasi.parse(parse(yamlOku())).projeler?.[g.projeId ?? ''];
    expect(proje).toMatchObject({ kurum: 'meanval', durum, repoId: 'ornek/site' });
    if (durum === 'gecici') expect(proje?.geciciBitis).toBe('2026-12-07');
    expect(yamlOku()).toContain('# CRM yorumu');
    expect(yamlOku()).toContain('# Üst yorum');
    const doc = readFileSync(join(ciktiYolu, id, 'docs', 'musteriden-beklenenler.md'), 'utf8');
    expect(doc).toContain('Logo dosyası');
    expect(doc).toContain(g.makbuz?.teklifId);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(govdeAl(fetchFn.mock.calls[0]?.[1])).toMatchObject({ proposal: { publish: true, total_price: '1500.25' } });
  });

  it.each(['timeout', '503'] as const)('%s ardından aynı gövde ve anahtar yeniden açılışta makbuzu bulur', async hata => {
    const dbSahte = new Map<string, { makbuz: SahteMakbuz; odendi: boolean }>();
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
      const g = govdeAl(init);
      const s = dbSahte.get(g.mutation_key);
      if (s) return makbuzYanit(s.makbuz, true);
      dbSahte.set(g.mutation_key, { makbuz: makbuzUret(g), odendi: true });
      if (hata === 'timeout') throw new DOMException('timeout', 'TimeoutError');
      return Response.json({ code: 'db_unavailable', request_id: randomUUID() }, { status: 503 });
    });
    const { ac, kayit, db, yamlOku } = kur(fetchFn);
    const id = await taslakAc(kayit);
    const a = onay(await kayit.onayHazirla(secim(id)));
    await expect(kayit.kaydet(a)).resolves.toMatchObject({ asama: 'taslak', tekrar: true });
    expect(kayit.durum(id).makbuz).toBeUndefined();
    expect(yamlOku()).not.toContain('Sentetik site');
    await expect(kayit.oturumlar.yanitla({ oturumId: id, alanlar: { baslik: 'Değişiklik' } }))
      .rejects.toMatchObject({ kod: 'taslak_kilitli' });
    db.kapat();

    const tekrar = ac().kayit;
    const [ilk, ikinci] = await Promise.all([tekrar.kaydet(a), tekrar.kaydet(a)]);
    expect(ilk).toEqual(ikinci);
    expect(ilk.asama).toBe('kaydedildi');
    expect(dbSahte.size).toBe(1);
    expect(dbSahte.values().next().value?.odendi).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0]?.[1]?.body).toBe(fetchFn.mock.calls[1]?.[1]?.body);
  });

  it('CRM anahtarı reddedilirse taslağı ve onayı tutar', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code: 'invalid_token', request_id: randomUUID() }, { status: 401 }));
    const { kayit, yamlOku } = kur(fetchFn);
    const id = await taslakAc(kayit);
    const a = onay(await kayit.onayHazirla(secim(id)));
    const d = await kayit.kaydet(a);
    expect(d).toMatchObject({ asama: 'taslak', tekrar: false, hata: { kod: 'invalid_token', httpDurum: 401 } });
    expect(d.makbuz).toBeUndefined();
    expect(yamlOku()).not.toContain('Sentetik site');
  });

  it('CRM başarıdan sonra dış YAML düzenlenirse yalnız proje kurulumu tekrar edilir', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
      writeFileSync(f.dosyaYolu, f.yamlOku() + '\n# Dış düzenleme\n');
      return makbuzYanit(makbuzUret(govdeAl(init)));
    });
    const f = kur(fetchFn);
    const id = await taslakAc(f.kayit);
    const a = onay(await f.kayit.onayHazirla(secim(id)));
    const sonuc = await f.kayit.kaydet(a);
    expect(sonuc).toMatchObject({ asama: 'kaydedildi', kurulum: 'proje_kurulumu_bekliyor' });
    expect(sonuc.makbuz).toBeDefined();
    expect(existsSync(join(f.ciktiYolu, id, 'docs'))).toBe(false);
    f.yamlOnayla();
    await expect(f.kayit.kurulumDene(id)).resolves.toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir', makbuz: sonuc.makbuz });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(f.yamlOku()).toContain('# Dış düzenleme');
  });

  it.each(['append_proposal_payments', 'vazgec'] as const)('mevcut müşteride ikinci iş kararı: %s', async karar => {
    const detayId = randomUUID();
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: 'second_job_decision_required', request_id: randomUUID(),
        details: { project_detail_id: detayId } }, { status: 409 }))
      .mockImplementation(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
    const { kayit, yamlOku } = kur(fetchFn);
    const id = await taslakAc(kayit, { mevcutMusteri: true });
    await expect(kayit.onayHazirla(secim(id))).rejects.toMatchObject({ alanlar: expect.arrayContaining(['customerId']) });
    const d = await kayit.onayHazirla(secim(id, { musteri: { tur: 'mevcut', id: MEVCUT_ID } }));
    const ilk = onay(d);
    const ikinci = await kayit.kaydet(ilk);
    expect(ikinci).toMatchObject({ asama: 'hata', ikinciIs: ['append_proposal_payments', 'vazgec'],
      hata: { mevcutProjeDetayId: detayId } });
    await expect(kayit.kaydet(ilk)).rejects.toMatchObject({ kod: 'karar_gerekli' });
    const yeni = await kayit.ikinciIs({ ...ilk, karar });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    if (karar === 'vazgec') {
      expect(yeni).toMatchObject({ asama: 'taslak' });
      expect(yeni.kart).toBeUndefined();
      return;
    }
    expect(yeni.revizyon).toBeGreaterThan(ilk.revizyon);
    await expect(kayit.kaydet(onay(yeni))).resolves.toMatchObject({ asama: 'kaydedildi', kurulum: 'yok' });
    const append = govdeAl(fetchFn.mock.calls[1]?.[1]);
    expect(append).toMatchObject({
      intent: 'append_proposal_payments', customer: { mode: 'existing', id: MEVCUT_ID }, project: null,
      services: [], payments: [{ key: 'pesin' }],
    });
    expect(append.mutation_key).not.toBe(govdeAl(fetchFn.mock.calls[0]?.[1]).mutation_key);
    expect(yamlOku()).not.toContain('Sentetik site');
  });

  it('slug çakışması önerisi seçime dönüşmeden tekrar veya müşteri açma yapmaz', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      code: 'slug_conflict', request_id: randomUUID(), details: { existing_customer_id: MEVCUT_ID },
    }, { status: 409 }));
    const { kayit } = kur(fetchFn);
    const id = await taslakAc(kayit);
    const d = await kayit.onayHazirla(secim(id));
    const cevap = await kayit.kaydet(onay(d));
    expect(cevap).toMatchObject({ asama: 'hata', hata: { kod: 'slug_conflict', onerilenMusteriId: MEVCUT_ID } });
    await expect(kayit.kaydet(onay(d))).rejects.toMatchObject({ kod: 'karar_gerekli' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('eski revizyon, dış YAML düzenlemesi ve Showcase kurum taşıma girişimleri sıfır POST üretir', async () => {
    const f = kur();
    const id = await taslakAc(f.kayit);
    const ilk = onay(await f.kayit.onayHazirla(secim(id)));
    await f.kayit.oturumlar.yanitla({ oturumId: id, alanlar: { kurum: { secim: 'diger', kurumId: 'ark' } } });
    await expect(f.kayit.kaydet(ilk)).rejects.toMatchObject({ kod: 'onizleme_bayat' });
    await expect(f.kayit.onayHazirla(secim(id))).rejects.toMatchObject({ kod: 'showcase_kurum_sabit' });
    expect(f.fetchFn).not.toHaveBeenCalled();

    await f.kayit.oturumlar.yanitla({ oturumId: id, alanlar: { kurum: { secim: 'meanval' } } });
    const ikinci = onay(await f.kayit.onayHazirla(secim(id)));
    const kurum = new KurumEsleme(f.config, () => []);
    await expect(kurum.ata({ projeId: 'crm-vitrin', kurumId: 'ark' }))
      .rejects.toMatchObject({ kod: 'showcase_kurum_sabit' });
    await expect(f.kayit.onayHazirla(secim(id, { kurumId: 'ark' })))
      .rejects.toMatchObject({ kod: 'showcase_kurum_sabit' });
    expect(f.fetchFn).not.toHaveBeenCalled();

    writeFileSync(f.dosyaYolu, f.yamlOku().replace('kurum: meanval # CRM', 'kurum: ark # CRM'));
    await expect(f.kayit.kaydet(ikinci)).rejects.toMatchObject({ kod: 'onizleme_bayat' });
    expect(f.fetchFn).not.toHaveBeenCalled();
  });
});

it('30 gün sonra tamamlanmış kişisel taslak temizlenir, makbuz ve yerel proje referansı kalır', async () => {
  const f = kur();
  const id = await taslakAc(f.kayit, { email: 'retention@example.test' });
  const a = onay(await f.kayit.onayHazirla(secim(id)));
  const sonuc = await f.kayit.kaydet(a);
  expect(sonuc.kurulum).toBe('hazir');
  f.db.run('UPDATE intake_session SET updated_at = 0 WHERE id = ?', id);
  expect(f.kayit.tamamlananlariTemizle()).toBe(1);
  expect(f.kayit.oturumlar.onizle(id).taslak.email.deger).toBeNull();
  const satir = f.db.get('SELECT draft_json, session_json, preview_json FROM intake_session WHERE id = ?', id);
  expect(JSON.stringify(satir)).not.toMatch(/retention@example\.test|Sentetik Müşteri|Logo dosyası/);
  await expect(f.kayit.kaydet(a)).resolves.toEqual(sonuc);
  expect(f.fetchFn).toHaveBeenCalledTimes(1);
});

it('reddedilen kart eski hash ile tekrar kullanılamaz, POST açılmaz', async () => {
  const f = kur();
  const id = await taslakAc(f.kayit);
  const a = onay(await f.kayit.onayHazirla(secim(id)));
  await expect(f.kayit.onayReddet(a)).resolves.toMatchObject({ asama: 'taslak' });
  expect(f.db.get('SELECT status FROM approval WHERE id = ?', a.onayId)).toMatchObject({ status: 'ret' });
  await expect(f.kayit.kaydet(a)).rejects.toMatchObject({ kod: 'onizleme_bayat' });
  expect(f.fetchFn).not.toHaveBeenCalled();
});

it('makbuz bekleyen işlem yeniden başlayan hostta farklı CRM hedefiyle onaylanamaz', async () => {
  const fetchFn = vi.fn<typeof fetch>().mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    .mockImplementation(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
  const f = testKur(kok, fetchFn);
  const ilk = f.ac();
  temizlik.push(() => ilk.db.kapat());
  const id = await taslakAc(ilk.kayit);
  const g = secim(id);
  const a = onay(await ilk.kayit.onayHazirla(g));
  await expect(ilk.kayit.kaydet(a)).resolves.toMatchObject({ tekrar: true });
  ilk.db.kapat();

  const b = 'https://yeni-showcase.example';
  const ilkYaml = f.yamlOku();
  writeFileSync(f.dosyaYolu, ilkYaml.replace('https://showcase.example', b));
  f.yamlOnayla();
  const yeni = f.ac(b);
  temizlik.push(() => yeni.db.kapat());
  await expect(yeni.kayit.onayHazirla(g)).rejects.toMatchObject({ kod: 'makbuz_hedefi_gecersiz' });
  await expect(yeni.kayit.kaydet(a)).rejects.toMatchObject({ kod: 'makbuz_hedefi_gecersiz' });
  expect(fetchFn).toHaveBeenCalledTimes(1);
  yeni.db.kapat();

  writeFileSync(f.dosyaYolu, ilkYaml);
  f.yamlOnayla();
  const asil = f.ac();
  temizlik.push(() => asil.db.kapat());
  await expect(asil.kayit.kaydet(a)).resolves.toMatchObject({ asama: 'kaydedildi' });
  expect(fetchFn.mock.calls.map(c => new URL(String(c[0])).origin)).toEqual(Array<string>(2).fill('https://showcase.example'));
});

it('DNS çözülürken disk bağı değişirse taşıyıcıya POST teslim edilmez', async () => {
  const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
  const f = testKur(kok, fetchFn, async () => {
    writeFileSync(f.dosyaYolu, f.yamlOku().replace('kurum: meanval # CRM', 'kurum: ark # CRM'));
    return ['203.0.113.1'];
  });
  const { db, kayit } = f.ac();
  temizlik.push(() => db.kapat());
  const id = await taslakAc(kayit);
  const a = onay(await kayit.onayHazirla(secim(id)));
  await expect(kayit.kaydet(a)).resolves.toMatchObject({ asama: 'taslak', tekrar: false, hata: { kod: 'onizleme_bayat' } });
  expect(fetchFn).not.toHaveBeenCalled();
});

it.each([400, 404, 413, 422])('belirsiz yazımdan kesin HTTP %i ret gelirse onay kilidi kalkar', async httpDurum => {
  const fetchFn = vi.fn<typeof fetch>().mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    .mockResolvedValueOnce(Response.json({ code: 'validation_error' }, { status: httpDurum }));
  const { kayit } = kur(fetchFn);
  const id = await taslakAc(kayit);
  const a = onay(await kayit.onayHazirla(secim(id)));
  await expect(kayit.kaydet(a)).resolves.toMatchObject({ tekrar: true });
  await expect(kayit.kaydet(a)).resolves.toMatchObject({ asama: 'hata', tekrar: false, hata: { httpDurum } });
  const yeni = await kayit.onayHazirla(secim(id));
  expect(yeni.revizyon).toBeGreaterThan(a.revizyon);
  expect(fetchFn).toHaveBeenCalledTimes(2);
});

it('host yeniden açıldığında bekleyen makbuz kartı oturum kimliği bilinmeden RPC ile bulunur', async () => {
  const fetchFn = vi.fn<typeof fetch>().mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    .mockImplementation(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
  const f = kur(fetchFn);
  const id = await taslakAc(f.kayit, { email: 'gizli-kurtarma@example.test' });
  const a = onay(await f.kayit.onayHazirla(secim(id)));
  await f.kayit.kaydet(a);
  f.db.run("UPDATE intake_session SET status = 'kaydediliyor' WHERE id = ?", id);
  await taslakAc(f.kayit);
  f.db.kapat();

  const { db, kayit } = f.ac();
  const sunucu = new IpcSunucusu({ soketYolu: join(kok, 'kullanilmayan.sock'), token: 'cd'.repeat(32), hostVersion: 'test' });
  const yayinci = new OlayYazici(db);
  temizlik.push(() => yayinci.kapat());
  const kayitliMetotlar = vi.spyOn(sunucu, 'metotKaydet');
  cekirdekMetotlariKaydet({ sunucu, yayinci, hostVersion: 'test', intakeKayit: kayit });
  const durum = kayitliMetotlar.mock.calls.find(([ad]) => ad === 'intake.durum');
  if (!durum) throw new Error('Durum RPC kaydı yok');
  const baglam = {
    baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
    kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
  };
  sunucu.kayitModu.ayarla(true);
  const yanit = await durum[1]({ bekleyen: true }, baglam);
  expect(durum[2]?.sonuc?.sema.safeParse(yanit).success).toBe(true);
  expect(yanit).toMatchObject({ oturumlar: [{ oturumId: id, tekrar: true, kurulum: 'yok' }] });
  expect(JSON.stringify(yanit)).not.toContain('gizli-kurtarma');
  const mevcutKart = IntakeKayitDurumuSemasi.parse(await durum[1]({ oturumId: id }, baglam));
  expect(onay(mevcutKart)).toEqual(a);
  await expect(kayit.kaydet(onay(mevcutKart))).resolves.toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir' });
  expect(await durum[1]({ bekleyen: true }, baglam)).toMatchObject({ oturumlar: [] });
});

it('eski makbuz kaydı, ilk onaylı YAML özeti aynıysa hedefi doğrular ve tekrar öncesinde sabitler', async () => {
  const fetchFn = vi.fn<typeof fetch>();
  const { kayit, db } = kur(fetchFn);
  const id = await taslakAc(kayit);
  const a = onay(await kayit.onayHazirla(secim(id)));
  db.run(`UPDATE intake_session SET status = 'kaydediliyor', pending_receipt = 1,
    preview_json = json_remove(preview_json, '$.crmHedefi') WHERE id = ?`, id);
  db.run("UPDATE approval SET status = 'izin' WHERE id = ?", a.onayId);
  fetchFn.mockImplementation(async (_url, init) => {
    expect(db.get("SELECT json_extract(preview_json, '$.crmHedefi') AS hedef FROM intake_session WHERE id = ?", id))
      .toEqual({ hedef: 'https://showcase.example' });
    return makbuzYanit(makbuzUret(govdeAl(init)), true);
  });
  await expect(kayit.kaydet(a)).resolves.toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir' });
});
