import { afterEach, describe, expect, it } from 'vitest';
import {
  katilimOlustur, qrMetniCoz, sasHesapla, type EslemeQr, type MacYuk,
} from '@ofis/mobil-protokol';
import { MOBIL_METOTLARI } from '@ofis/contracts';
import { akit, kopruTestKur, ROLE_URL, SahteTelefon, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu;
afterEach(() => { t.kopru.baglanti.kapat(); t.db.kapat(); });

async function anahtarVeBaglan(): Promise<string> {
  const { macAnahtari } = await t.rpc('mobil.anahtarHazirla') as { macAnahtari: string };
  t.role.macEd = macAnahtari;
  await t.baglan();
  return macAnahtari;
}

async function katil(qr: EslemeQr, tel: SahteTelefon, kod = qr.k): Promise<void> {
  t.role.katilimGonder(await katilimOlustur({
    qr: { ...qr, k: kod }, cihazId: tel.id, telX: tel.x.acik, telE: tel.ed.acik, telEdGizli: tel.ed.gizli, zaman: t.zaman.simdi,
  }));
}

async function durumBekle(eslemeId: string, durum: string): Promise<{ durum: string; sas?: string }> {
  for (let i = 0; i < 300; i++) {
    const d = await t.rpc('mobil.eslemeDurum', { eslemeId }) as { durum: string; sas?: string };
    if (d.durum === durum) return d;
    await akit(2);
  }
  throw new Error(`eşleme durumu ${durum} olmadı`);
}

describe('QR + SAS eşleme', () => {
  it('tam akış: QR → katılım → SAS → onay; yeni cihaz eskisini iptal eder', async () => {
    t = kopruTestKur();
    t.db.run("INSERT INTO mobil_cihaz(id, ed_pub, x_pub, durum, eslendi_at) VALUES ('eskiCihazKimligi000001', 'a', 'b', 'etkin', 1)");
    const macEd = await anahtarVeBaglan();
    const b = await t.rpc('mobil.eslemeBaslat') as { eslemeId: string; qrMetni: string; bitis: number };
    expect(b.bitis).toBe(t.zaman.simdi + 5 * 60_000);
    expect(t.role.cerceveler).toContainEqual({ t: 'esleme.ac', eslemeId: b.eslemeId, bitis: b.bitis });
    const qr = qrMetniCoz(b.qrMetni);
    expect(qr).toMatchObject({ r: ROLE_URL, e: b.eslemeId, s: macEd });
    // Kod yalnız QR parçasında: röleye giden hiçbir çerçevede yok.
    expect(t.role.hamlar.join('\n')).not.toContain(qr.k);
    const tel = await SahteTelefon.kur();
    await katil(qr, tel);
    const d = await durumBekle(b.eslemeId, 'sas');
    const sas = await sasHesapla({ macX: qr.x, macE: qr.s, telX: tel.x.acik, telE: tel.ed.acik, eslemeId: qr.e });
    expect(d.sas).toBe(sas);
    const yanlis = sas === '000000' ? '000001' : '000000';
    await expect(t.rpc('mobil.eslemeOnayla', { eslemeId: b.eslemeId, sas: yanlis })).rejects.toMatchObject({ kod: 'sas_uyusmuyor' });
    expect(await t.rpc('mobil.eslemeOnayla', { eslemeId: b.eslemeId, sas })).toEqual({ tamam: true });
    expect(t.role.cerceveler).toContainEqual({ t: 'esleme.onayla', eslemeId: b.eslemeId, cihazId: tel.id });
    expect(t.db.all('SELECT id, durum FROM mobil_cihaz ORDER BY id')).toEqual(expect.arrayContaining([
      { id: 'eskiCihazKimligi000001', durum: 'iptal' }, { id: tel.id, durum: 'etkin' },
    ]));
    expect(await t.rpc('mobil.eslemeDurum', { eslemeId: b.eslemeId })).toMatchObject({ durum: 'tamam' });
    // Kod tek kullanımlık: aynı katılım ikinci kez SAS üretmez.
    await katil(qr, await SahteTelefon.kur());
    await akit(10);
    expect(await t.rpc('mobil.eslemeDurum', { eslemeId: b.eslemeId })).toMatchObject({ durum: 'tamam' });
    const durum = await t.rpc('mobil.durum') as { cihaz: { kimlikKisa: string; durum: string } };
    expect(durum.cihaz).toMatchObject({ kimlikKisa: tel.id.slice(0, 8), durum: 'etkin' });
  });

  it('yanlış kanıt reddedilir; süre aşımı `suresi_doldu`; kayıt modu süren eşlemeyi iptal eder', async () => {
    t = kopruTestKur();
    await anahtarVeBaglan();
    const b1 = await t.rpc('mobil.eslemeBaslat') as { eslemeId: string; qrMetni: string };
    await katil(qrMetniCoz(b1.qrMetni), await SahteTelefon.kur(), 'A'.repeat(22));
    await durumBekle(b1.eslemeId, 'reddedildi');
    expect(t.role.cerceveler).toContainEqual({ t: 'esleme.reddet', eslemeId: b1.eslemeId });
    const b2 = await t.rpc('mobil.eslemeBaslat') as { eslemeId: string };
    t.zaman.simdi += 5 * 60_000;
    expect(await t.rpc('mobil.eslemeDurum', { eslemeId: b2.eslemeId })).toMatchObject({ durum: 'suresi_doldu' });
    const b3 = await t.rpc('mobil.eslemeBaslat') as { eslemeId: string };
    const durdur = t.kopru.baslat();
    t.mod.ayarla(true);
    await akit(5);
    expect(t.role.cerceveler).toContainEqual({ t: 'esleme.reddet', eslemeId: b3.eslemeId });
    await durdur();
  });

  it('röleye bağlı değilken eşleme başlamaz; köprü kapalıyken `mobil_kapali`', async () => {
    t = kopruTestKur();
    await t.rpc('mobil.anahtarHazirla');
    await expect(t.rpc('mobil.eslemeBaslat')).rejects.toMatchObject({ kod: 'role_bagli_degil' });
    t.yamlYaz({ ...t.yaml, mobil: { etkin: false, roleUrl: ROLE_URL } });
    await expect(t.rpc('mobil.eslemeBaslat')).rejects.toMatchObject({ kod: 'mobil_kapali' });
    await expect(t.rpc('mobil.cihazIptal')).rejects.toMatchObject({ kod: 'cihaz_yok' });
    expect(await t.rpc('mobil.durum')).toMatchObject({ etkin: false, kopru: 'kapali', cihaz: null });
  });
});

describe('masaüstü RPC ve cihaz iptali', () => {
  it('tüm metotlar kayıtlı; kayıt modunda yalnız durum ve cihazIptal açık', async () => {
    t = kopruTestKur();
    expect([...t.metotlar.keys()].sort()).toEqual([...MOBIL_METOTLARI].sort());
    t.mod.ayarla(true);
    for (const ad of ['mobil.anahtarHazirla', 'mobil.eslemeBaslat'] as const) {
      await expect(t.rpc(ad)).rejects.toMatchObject({ kod: 'kayit_modu' });
    }
    await expect(t.rpc('mobil.eslemeDurum', { eslemeId: 'A'.repeat(22) })).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(await t.rpc('mobil.durum')).toMatchObject({ etkin: true });
    await expect(t.rpc('mobil.cihazIptal')).rejects.toMatchObject({ kod: 'cihaz_yok' });
    await expect(t.rpc('mobil.eslemeDurum', { eslemeId: 'kisa' })).rejects.toMatchObject({ kod: 'kayit_modu' });
  });

  it('çevrimdışı iptal bağlanınca ilk iş röleye bildirilir; iptal cihaza yük üretilmez', async () => {
    t = kopruTestKur();
    const { tel } = await t.hazirla();
    // Röle bağlı değil: yerelde iptal edilir ama başarı denmez (röle doğrulamadı).
    await expect(t.rpc('mobil.cihazIptal')).rejects.toMatchObject({ kod: 'role_bagli_degil' });
    expect(t.db.get('SELECT durum FROM mobil_cihaz WHERE id = ?', tel.id)).toEqual({ durum: 'iptal' });
    await t.baglan();
    const turler = t.role.turler();
    expect(turler.indexOf('cihaz.iptal')).toBeLessThan(turler.indexOf('bekleyenler'));
    expect(t.role.gelenMt.filter((z) => z.alici === tel.id)).toEqual([]);
    const yukler: MacYuk[] = await t.yukler(tel, t.role.macEd ?? '');
    expect(yukler).toEqual([]);
  });
});
