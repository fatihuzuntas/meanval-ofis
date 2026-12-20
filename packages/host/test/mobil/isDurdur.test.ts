// Telefondan durdurma (`is.durdur`, Faz 5): metinsiz iptal (PIN'siz), metinli yönlendirme (PIN oturumu, hassas ve
// kayıt modunda ret), bayat istek reddi, yabancı görev `gorev_yok`; masaüstü görevi yalnız bayrak açıkken.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kimlikUret, type TelYuk } from '@ofis/mobil-protokol';
import type { GorevIptalParams, GorevYonlendirParams } from '@ofis/contracts';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { MASA_ISLERI_GONDER } from '../../src/mobil/masaIsleri.js';
import { akit, kopruTestKur, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
afterEach(() => { t?.kopru.baglanti.kapat(); t?.db.kapat(); t = null; MASA_ISLERI_GONDER.acik = true; });

async function kur(orkestraVar = true) {
  const iptal = vi.fn((p: GorevIptalParams) => ({ iptal: p.gorevId !== 'durmus', durum: 'iptal' as const }));
  const yonlendir = vi.fn(async (p: GorevYonlendirParams) => {
    if (p.mesaj === 'kapı') throw new IpcHatasi('surmuyor', 'Görev şu an sürmüyor');
    return { gorevId: p.gorevId, kosuId: 'r2', oncekiKosuId: 'r1', durum: 'kuyrukta' as const, yol: 'canli' as const };
  });
  const yanitla = vi.fn();
  const k = kopruTestKur({ ek: { orkestra: (orkestraVar ? { yanitla, iptal, yonlendir } : { yanitla }) as never } });
  t = k;
  const { macEd, macX, tel } = await k.hazirla();
  await k.baglan();
  // Telefon işi: gorev-1 (mobil_is bağlı).
  const gonder: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'Kayıt akışı ekle', kaynak: 'elle' };
  k.role.tmEkle(await tel.zarf(gonder, macX, k.zaman.simdi));
  for (let i = 0; i < 300 && k.gm.planla.mock.calls.length === 0; i++) await akit(2);
  await k.kopru.bekle();
  const durdur = (gorevId: string, metin?: string) => k.isle(tel, macX, macEd, {
    tur: 'is.durdur', islemId: kimlikUret(), gorevId, ...(metin === undefined ? {} : { metin }),
  });
  return { k, tel, macX, iptal, yonlendir, durdur };
}

function kosuEkle(k: TestKurulumu, id: string, durum: string, basladi: number | null, bitti: number | null = null): void {
  k.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 'gorev-1', 0, 'g', '', 'calisiyor') ON CONFLICT(id) DO NOTHING");
  k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at, ended_at)
    VALUES (?, 's1', 1, 'claude', 'h', '/yok', 'x', ?, ?, ?)`, id, durum, basladi, bitti);
}

describe('is.durdur', () => {
  it('telefon işi: metinsiz iptal PIN istemez; iptal edilemeyen görev surdurulemez', async () => {
    const { k, iptal, yonlendir, durdur } = await kur();
    expect(await durdur('gorev-1')).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
    expect(iptal).toHaveBeenCalledWith({ gorevId: 'gorev-1' });
    expect(yonlendir).not.toHaveBeenCalled();
    k.db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('durmus', 0, 'kullanici', 'x', 'gm', 'bitti')");
    k.db.run("INSERT INTO mobil_is(gorev_id, islem_id, son_asama) VALUES ('durmus', ?, 'bitti')", kimlikUret());
    expect(await durdur('durmus')).toMatchObject({ durum: 'ret', kod: 'surdurulemez', mesaj: 'Görev sürmüyor' });
  });

  it('metinli durdurma PIN oturumu istemeden yönlendirir; kapı reddi mesajla döner', async () => {
    const { k, yonlendir, durdur } = await kur();
    kosuEkle(k, 'r1', 'calisiyor', k.zaman.simdi - 1000);
    expect(await durdur('gorev-1', 'Testleri de yaz')).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
    expect(yonlendir).toHaveBeenCalledWith({ gorevId: 'gorev-1', mesaj: 'Testleri de yaz' });
    expect(await durdur('gorev-1', 'kapı')).toMatchObject({ durum: 'ret', kod: 'surdurulemez', mesaj: 'Görev şu an sürmüyor' });
    // Hassas görev yönlendirilemez (yalnız durdurulur); kayıt modunda da metin gitmez.
    k.db.run("UPDATE task SET sensitivity = 'ozel' WHERE id = 'gorev-1'");
    expect(await durdur('gorev-1', 'devam')).toMatchObject({ durum: 'ret', kod: 'desteklenmiyor' });
    k.db.run("UPDATE task SET sensitivity = 'is' WHERE id = 'gorev-1'");
    k.mod.ayarla(true);
    expect(await durdur('gorev-1', 'devam')).toMatchObject({ durum: 'ret', kod: 'kayit_modu' });
    expect(yonlendir).toHaveBeenCalledTimes(2);
  });

  it('bayat istek reddedilir; yabancı görev gorev_yok; orkestra işlevi yoksa desteklenmiyor', async () => {
    const { k, iptal, durdur } = await kur();
    k.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 'gorev-1', 0, 'g', '', 'calisiyor')");
    k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at)
      VALUES ('r9', 's1', 1, 'claude', 'h', '/yok', 'x', 'calisiyor', ?)`, k.zaman.simdi + 60_000);
    expect(await durdur('gorev-1')).toMatchObject({ durum: 'ret', kod: 'surdurulemez', mesaj: expect.stringContaining('görev değişti') });
    // Masaüstü görevi bayrak kapalıyken telefona ait değil.
    MASA_ISLERI_GONDER.acik = false;
    k.db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('masa', ?, 'kullanici', 'x', 'gm', 'suruyor')", k.zaman.simdi);
    expect(await durdur('masa')).toMatchObject({ durum: 'ret', kod: 'gorev_yok' });
    expect(await durdur('yok')).toMatchObject({ durum: 'ret', kod: 'gorev_yok' });
    expect(iptal).not.toHaveBeenCalled();
    // Bayrak açıkken görünür masaüstü görevi durdurulur.
    MASA_ISLERI_GONDER.acik = true;
    expect(await durdur('masa')).toMatchObject({ durum: 'tamam', gorevId: 'masa' });
    expect(iptal).toHaveBeenCalledWith({ gorevId: 'masa' });

    {
      // Sen gönderdikten sonra biten koşu (ardından kuyruğa giren koşu) da bayattır: kuyruktaki iş iptal edilmez.
      const b = await kur();
      kosuEkle(b.k, 'r1', 'bitti', b.k.zaman.simdi - 60_000, b.k.zaman.simdi + 30_000);
      kosuEkle(b.k, 'r2', 'kuyrukta', null);
      expect(await b.durdur('gorev-1')).toMatchObject({ durum: 'ret', kod: 'surdurulemez' });
      expect(b.iptal).not.toHaveBeenCalled();
      b.k.kopru.baglanti.kapat();
      b.k.db.kapat();
    }

    const o = await kur(false);
    expect(await o.durdur('gorev-1')).toMatchObject({ durum: 'ret', kod: 'desteklenmiyor' });
    o.k.kopru.baglanti.kapat();
    o.k.db.kapat();
  });

  it('metinli durdurma süren koşu yoksa yeni koşu açmaz: Görev sürmüyor', async () => {
    const { k, tel, macX, yonlendir, durdur } = await kur();
    await k.oturumAc(tel, macX);
    kosuEkle(k, 'r1', 'bitti', k.zaman.simdi - 60_000, k.zaman.simdi - 30_000);
    expect(await durdur('gorev-1', 'Şunu da yap')).toMatchObject({ durum: 'ret', kod: 'surdurulemez', mesaj: 'Görev sürmüyor' });
    expect(yonlendir).not.toHaveBeenCalled();
  });
});
