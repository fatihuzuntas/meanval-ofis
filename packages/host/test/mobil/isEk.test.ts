// Telefondan fotoğraf (`is.ek`): parçalar gerçek ek deposuna yazılır, `is.gonder`/`is.yanitla` ekleri Mac
// kimliğiyle GM'e/orkestraya gider; eksik parça ve görsel olmayan veri `gecersiz_yuk`, kayıt modu `kayit_modu`.
import { rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64e, EK_TEL_PARCA_BAYT, kimlikUret, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import type { GorevYanitlaParams } from '@ofis/contracts';
import { EkServisi } from '../../src/ekler/servis.js';
import { EK_ULASMADI } from '../../src/mobil/isEkleri.js';
import { OZEL_OZET_GONDER, ozelRaporAlintisi } from '../../src/mobil/ozelRapor.js';
import { png } from '../ekler/yardimci.js';
import { geciciDizin } from '../orkestrasyon/yardimci.js';
import { akit, kopruTestKur, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
let dizin: string | null = null;
afterEach(async () => {
  t?.kopru.baglanti.kapat(); t?.db.kapat(); t = null; OZEL_OZET_GONDER.acik = true;
  // Görev ekleri veri dizininin kardeşine (`<veri>-ekler`) yazılır.
  if (dizin !== null) for (const d of [dizin, `${dizin}-ekler`]) await rm(d, { recursive: true, force: true });
  dizin = null;
});

/** Gerçek EkServisi (geçici dizin) köprüye orkestra eki olarak verilir. */
async function kur() {
  dizin = await geciciDizin();
  let servis: EkServisi | null = null;
  const ekler = {
    yukle: (p: unknown) => servis!.yukle(p),
    yuklemeleriDogrula: (ids?: string[]) => servis!.yuklemeleriDogrula(ids),
    birak: (ids: readonly string[]) => servis!.birak(ids),
  };
  const yanitla = vi.fn(async (p: GorevYanitlaParams) => ({ gorevId: p.gorevId, kosuId: 'r2', oncekiKosuId: 'r1', durum: 'kuyrukta' as const }));
  const k = kopruTestKur({ ek: { orkestra: { yanitla, ekler } } });
  t = k;
  servis = new EkServisi(k.db, dizin, k.zaman.saat);
  await servis.baslat(() => k.mod.acik);
  const { macEd, macX, tel } = await k.hazirla();
  await k.baglan();
  const isle = async (y: TelYuk): Promise<void> => {
    k.role.tmEkle(await tel.zarf(y, macX, k.zaman.simdi));
    for (let i = 0; i < 300 && k.role.kuyrukTm.length > 0; i++) await akit(2);
    await k.kopru.bekle();
  };
  const sonuc = async (islemId: string) => (await k.yukler(tel, macEd))
    .filter((y): y is Extract<MacYuk, { tur: 'islem.sonuc' }> => y.tur === 'islem.sonuc' && y.islemId === islemId);
  return { k, yanitla, isle, sonuc, tel, macX, macEd };
}

function parcalar(veri: Buffer, ekId = kimlikUret()): Extract<TelYuk, { tur: 'is.ek' }>[] {
  const toplam = Math.ceil(veri.length / EK_TEL_PARCA_BAYT);
  return Array.from({ length: toplam }, (_, sira) => ({
    tur: 'is.ek' as const, islemId: kimlikUret(), ekId, sira, toplam,
    veri: b64e(veri.subarray(sira * EK_TEL_PARCA_BAYT, (sira + 1) * EK_TEL_PARCA_BAYT)),
  }));
}

describe('is.ek', () => {
  it('iki parçalı PNG yazılır, is.gonder ekleri Mac kimliğiyle gm.planla\'ya gider', async () => {
    const { k, isle, sonuc } = await kur();
    const p = parcalar(png(300_000));
    expect(p).toHaveLength(2);
    for (const y of p) await isle(y);
    for (const y of p) expect(await sonuc(y.islemId)).toMatchObject([{ durum: 'tamam' }]);
    const is: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'Fotoğrafa bak', kaynak: 'elle', ekler: [p[0]!.ekId] };
    await isle(is);
    expect(await sonuc(is.islemId)).toMatchObject([{ durum: 'tamam', gorevId: 'gorev-1' }]);
    expect(k.gm.planla.mock.calls[0]?.[0]).toMatchObject({ prompt: 'Fotoğrafa bak', ekler: [`cep-${p[0]!.ekId}`] });
  });

  it('eksik parçayla iş reddedilir ve GM\'e gitmez; görsel olmayan veri son parçada reddedilir', async () => {
    const { k, isle, sonuc } = await kur();
    const p = parcalar(png(300_000));
    await isle(p[0]!);
    const is: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'eksik', kaynak: 'elle', ekler: [p[0]!.ekId] };
    await isle(is);
    expect(await sonuc(is.islemId)).toMatchObject([{ durum: 'ret', kod: 'gecersiz_yuk', mesaj: EK_ULASMADI }]);
    expect(k.gm.planla).not.toHaveBeenCalled();

    const [bozuk] = parcalar(Buffer.from('bu bir görsel değil, düz metin'));
    await isle(bozuk!);
    expect(await sonuc(bozuk!.islemId)).toMatchObject([{ durum: 'ret', kod: 'gecersiz_yuk' }]);
  });

  it('kayıt modunda parça reddedilir', async () => {
    const { k, isle, sonuc } = await kur();
    k.mod.ayarla(true);
    const [y] = parcalar(png());
    await isle(y!);
    expect(await sonuc(y!.islemId)).toMatchObject([{ durum: 'ret', kod: 'kayit_modu' }]);
  });

  it('is.yanitla ekleri orkestra yanitla\'ya gider; eksizde anahtar yok', async () => {
    const { k, yanitla, isle, sonuc } = await kur();
    await isle({ tur: 'is.gonder', islemId: kimlikUret(), metin: 'ilk', kaynak: 'elle' });
    k.db.run("UPDATE task SET status = 'bitti' WHERE id = 'gorev-1'");
    k.db.run("UPDATE mobil_is SET son_asama = 'bitti', bitti_bildirildi = 1 WHERE gorev_id = 'gorev-1'");
    const [y] = parcalar(png());
    await isle(y!);
    const yanit: TelYuk = { tur: 'is.yanitla', islemId: kimlikUret(), gorevId: 'gorev-1', metin: 'bu da var', ekler: [y!.ekId] };
    await isle(yanit);
    expect(await sonuc(yanit.islemId)).toMatchObject([{ durum: 'tamam', gorevId: 'gorev-1' }]);
    expect(yanitla).toHaveBeenCalledWith({ gorevId: 'gorev-1', mesaj: 'bu da var', ekler: [`cep-${y!.ekId}`] });
  });

  it('uyanış partisinde parçalar ve iş geliş sırasıyla işlenir', async () => {
    const { k, sonuc, tel, macX } = await kur();
    await k.oturumAc(tel, macX);
    k.role.kapat(1006);
    await akit(5);
    k.zaman.simdi += 60_000;
    const p = parcalar(png(300_000));
    const is: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'uyanışta', kaynak: 'elle', ekler: [p[0]!.ekId] };
    for (const y of [...p, is]) k.role.tmEkle(await tel.zarf(y, macX, k.zaman.simdi), false);
    k.zaman.simdi += 60_000;
    await k.zaman.ilerle(1000);
    for (let i = 0; i < 300 && k.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    await k.kopru.bekle();
    for (let i = 0; i < 300 && k.role.kuyrukTm.length > 0; i++) await akit(2);
    await k.kopru.bekle();
    expect(await sonuc(is.islemId)).toMatchObject([{ durum: 'tamam' }]);
    expect(k.gm.planla.mock.calls[0]?.[0]).toMatchObject({ ekler: [`cep-${p[0]!.ekId}`] });
  });

  it('uyanış kümesinde parçalarından önce gelen iş (canlı iletim) yine parçalardan sonra işlenir', async () => {
    const { k, sonuc, tel, macX } = await kur();
    await k.oturumAc(tel, macX);
    k.role.kapat(1006);
    await akit(5);
    k.zaman.simdi += 60_000;
    const p = parcalar(png(300_000));
    const zarflar = [];
    for (const y of p) zarflar.push(await tel.zarf(y, macX, k.zaman.simdi));
    const is: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'önce iş', kaynak: 'elle', ekler: [p[0]!.ekId] };
    zarflar.unshift(await tel.zarf(is, macX, k.zaman.simdi));
    for (const z of zarflar) k.role.tmEkle(z, false);
    k.zaman.simdi += 60_000;
    await k.zaman.ilerle(1000);
    for (let i = 0; i < 300 && k.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    await k.kopru.bekle();
    for (let i = 0; i < 300 && k.role.kuyrukTm.length > 0; i++) await akit(2);
    await k.kopru.bekle();
    expect(await sonuc(is.islemId)).toMatchObject([{ durum: 'tamam' }]);
  });

  it('reddedilen işin bağsız fotoğrafı Mac\'te bırakılmaz', async () => {
    const { k, isle, sonuc } = await kur();
    const p = parcalar(png(300_000));
    for (const y of p) await isle(y);
    const gelenYol = join(dizin!, 'ekler', 'gelen', `cep-${p[0]!.ekId}`);
    expect(await stat(gelenYol)).toBeDefined();
    k.gm.planla.mockRejectedValueOnce(Object.assign(new Error('yok'), { kod: 'proje_yok' }));
    const is: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'proje yok', kaynak: 'elle', ekler: [p[0]!.ekId] };
    await isle(is);
    expect(await sonuc(is.islemId)).toMatchObject([{ durum: 'ret', kod: 'proje_yok' }]);
    await expect(stat(gelenYol)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(k.db.get('SELECT id FROM task_attachment WHERE id = ?', `cep-${p[0]!.ekId}`)).toBeUndefined();
  });
});

describe('ozelRaporAlintisi', () => {
  async function gorev(k: TestKurulumu, id: string, hassas: string, mobil: boolean, rapor: string | null): Promise<void> {
    k.db.run("INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES (?, 0, 'kullanici', 'x', 'gm', 'bitti', ?)", id, hassas);
    if (mobil) k.db.run("INSERT INTO mobil_is(gorev_id, islem_id, son_asama) VALUES (?, ?, 'bitti')", id, kimlikUret());
    k.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES (?, ?, 0, 'c', '', 'bitti')", `s-${id}`, id);
    let yol: string | null = null;
    if (rapor !== null) {
      yol = join(dizin!, `${id}.md`);
      await writeFile(yol, rapor);
    }
    k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, report_path)
      VALUES (?, ?, 1, 'claude', 'h', '/', 'x', 'bitti', ?)`, `r-${id}`, `s-${id}`, yol);
  }
  const RAPOR = '# Görev raporu g\n\n## Koşu r (deneme 1)\n\n### Rapor\n\neski\n\n## Koşu r2 (deneme 2)\n\n### Rapor\n\nFaturayı okudum, tutar 120 ₺.\n\n';

  it('yalnız telefondan verilmiş özel görevde son rapor bölümü; bayrak kapalıyken null', async () => {
    dizin = await geciciDizin();
    const k = kopruTestKur();
    t = k;
    await gorev(k, 'ozel1', 'ozel', true, RAPOR);
    await gorev(k, 'is1', 'is', true, RAPOR);
    await gorev(k, 'fin1', 'finans', true, RAPOR);
    await gorev(k, 'masa', 'ozel', false, RAPOR);
    await gorev(k, 'bos', 'ozel', true, '### Rapor\n\n_(rapor metni yok)_\n');
    expect(await ozelRaporAlintisi(k.db, 'ozel1')).toBe('Faturayı okudum, tutar 120 ₺.');
    for (const id of ['is1', 'fin1', 'masa', 'bos']) expect(await ozelRaporAlintisi(k.db, id)).toBeNull();
    OZEL_OZET_GONDER.acik = false;
    expect(await ozelRaporAlintisi(k.db, 'ozel1')).toBeNull();
  });

  it('ajan metnindeki ### Rapor başlığı özeti kesmez; son koşu raporsuzsa eski koşu özeti gitmez', async () => {
    dizin = await geciciDizin();
    const k = kopruTestKur();
    t = k;
    const ic = '# Görev raporu\n\n## Koşu r (deneme 1)\n\n### Rapor\n\nÖzet başı.\n\n### Rapor\n\nAlt bölüm.\n\n';
    await gorev(k, 'ic', 'ozel', true, ic);
    expect(await ozelRaporAlintisi(k.db, 'ic')).toBe('Özet başı.\n\n### Rapor\n\nAlt bölüm.');
    await gorev(k, 'son', 'ozel', true, `${RAPOR}## Koşu r3 (deneme 3)\n\n- Sonuç: hata\n\n### Rapor\n\n_(rapor metni yok)_\n\n`);
    expect(await ozelRaporAlintisi(k.db, 'son')).toBeNull();
  });

  it('bitişte özel görevin özeti is.sonuc\'a gider; kayıt modunda boş', async () => {
    const { k, isle, tel, macEd } = await kur();
    await gorev(k, 'ozel2', 'ozel', true, RAPOR);
    k.db.run("UPDATE mobil_is SET son_asama = 'calisiyor' WHERE gorev_id = 'ozel2'");
    const ozet = async (): Promise<string | undefined> => (await k.yukler(tel, macEd))
      .filter((y): y is Extract<MacYuk, { tur: 'is.sonuc' }> => y.tur === 'is.sonuc' && y.gorevId === 'ozel2').at(-1)?.ozet;
    await isle({ tur: 'esitle.iste', islemId: kimlikUret(), neler: ['gorev'] });
    expect(await ozet()).toBe('Faturayı okudum, tutar 120 ₺.');
    k.mod.ayarla(true);
    k.db.run("UPDATE mobil_is SET son_asama = 'calisiyor', bitti_bildirildi = 0 WHERE gorev_id = 'ozel2'");
    await isle({ tur: 'esitle.iste', islemId: kimlikUret(), neler: ['gorev'] });
    expect(await ozet()).toBe('');
  });

  it('ekli yanıttan sonra özel görevde eski is koşusunun done.rapor\'u özete girmez', async () => {
    const { k, isle, tel, macEd } = await kur();
    await gorev(k, 'ozel3', 'ozel', true, '## Koşu r (deneme 2)\n\n### Rapor\n\n_(rapor metni yok)_\n\n');
    k.db.run("INSERT INTO event(ts, type, payload, run_id) VALUES (1, 'done', ?, 'r-ozel3')", JSON.stringify({ rapor: 'is döneminden kalan' }));
    k.db.run("UPDATE mobil_is SET son_asama = 'calisiyor' WHERE gorev_id = 'ozel3'");
    await isle({ tur: 'esitle.iste', islemId: kimlikUret(), neler: ['gorev'] });
    const son = (await k.yukler(tel, macEd))
      .filter((y): y is Extract<MacYuk, { tur: 'is.sonuc' }> => y.tur === 'is.sonuc' && y.gorevId === 'ozel3').at(-1);
    expect(son?.ozet).toBe('');
  });
});
