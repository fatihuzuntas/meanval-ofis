import { afterEach, describe, expect, it, vi } from 'vitest';
import { kimlikUret, ucAnahtariUret, zarfOlustur, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { MobilDepo } from '../../src/mobil/depo.js';
import { GelenIsleyici, type GidenSonuc } from '../../src/mobil/gelen.js';
import { akit, BASLANGIC, kopruTestKur, PIN, SahteTelefon, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu;
// Kurulumsuz birim testi de (tek başına süzülse bile) güvenle biter.
afterEach(() => { (t as TestKurulumu | undefined)?.kopru.baglanti.kapat(); });

type Sonuc = Extract<MacYuk, { tur: 'islem.sonuc' }>;

async function sonuclar(tel: SahteTelefon, macEd: string): Promise<Sonuc[]> {
  return (await t.yukler(tel, macEd)).filter((y): y is Sonuc => y.tur === 'islem.sonuc');
}

async function bekleSonuc(tel: SahteTelefon, macEd: string, islemId: string): Promise<Sonuc[]> {
  for (let i = 0; i < 300; i++) {
    const s = (await sonuclar(tel, macEd)).filter((y) => y.islemId === islemId);
    if (s.length > 0) return s;
    await akit(2);
  }
  throw new Error(`islem.sonuc gelmedi: ${islemId}`);
}

function isGonder(metin: string): Extract<TelYuk, { tur: 'is.gonder' }> {
  return { tur: 'is.gonder', islemId: kimlikUret(), metin, kaynak: 'elle' };
}

describe('telefondan iş (Mac açık)', () => {
  it('GM planla çağrılır; teslim kalıcı yazımdan SONRA; islem.sonuc + is.durum gider', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    await t.baglan();
    await t.oturumAc(tel, macX);
    const teslimAnindaSatir: unknown[] = [];
    const yuk = { ...isGonder('Siteyi güncelle'), projeId: 'kanarya' };
    t.role.teslimde = () => teslimAnindaSatir.push(t.db.get('SELECT durum FROM mobil_gelen WHERE islem_id = ?', yuk.islemId));
    t.role.tmEkle(await tel.zarf(yuk, macX, t.zaman.simdi));
    const [sonuc] = await bekleSonuc(tel, macEd, yuk.islemId);
    expect(t.gm.planla).toHaveBeenCalledWith({ prompt: 'Siteyi güncelle', projeId: 'kanarya' });
    expect(sonuc).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
    expect(teslimAnindaSatir).toEqual([{ durum: 'isleniyor' }]);
    expect(t.role.kuyrukTm).toEqual([]);
    const durum = (await t.yukler(tel, macEd)).find((y) => y.tur === 'is.durum');
    expect(durum).toMatchObject({ gorevId: 'gorev-1', asama: 'alindi', baslik: 'Siteyi güncelle', islemId: yuk.islemId });
    expect(t.db.get('SELECT durum, gorev_id FROM mobil_gelen WHERE islem_id = ?', yuk.islemId)).toEqual({ durum: 'tamam', gorev_id: 'gorev-1' });
  });

  it('teslim öncesi kopma: aynı zarf yeniden gelince planla İKİNCİ KEZ çağrılmaz, `zaten` + aynı görev', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    await t.baglan();
    await t.oturumAc(tel, macX);
    const yuk = isGonder('Rapor hazırla');
    const zarf = await tel.zarf(yuk, macX, t.zaman.simdi);
    t.role.tmEkle(zarf);
    await bekleSonuc(tel, macEd, yuk.islemId);
    // Röle teslimi almadı say: zarf yeniden gelir.
    t.role.tmEkle(zarf);
    for (let i = 0; i < 300 && (await bekleSonuc(tel, macEd, yuk.islemId)).length < 2; i++) await akit(2);
    const tum = await bekleSonuc(tel, macEd, yuk.islemId);
    expect(t.gm.planla).toHaveBeenCalledTimes(1);
    expect(tum.map((s) => s.durum)).toEqual(['tamam', 'zaten']);
    expect(tum[1]?.gorevId).toBe(tum[0]?.gorevId);
    // Aynı islemId farklı zarfla (HTTP yedek yolu) da yeniden yürütülmez.
    t.role.tmEkle(await tel.zarf(yuk, macX, t.zaman.simdi));
    for (let i = 0; i < 300 && (await bekleSonuc(tel, macEd, yuk.islemId)).length < 3; i++) await akit(2);
    expect(t.gm.planla).toHaveBeenCalledTimes(1);
  });

  it('`isleniyor` iken host yeniden açılırsa `belirsiz` olur ve yeniden yürütülmez', async () => {
    const db = dbAc(':memory:');
    migrationUygula(db);
    const sirlar = new BellekSirYazici();
    t = kopruTestKur({ db, sirlar });
    const { macEd, macX, tel } = await t.hazirla();
    const yuk = isGonder('Yarım kalan');
    const zarf = await tel.zarf(yuk, macX, t.zaman.simdi);
    db.run(`INSERT INTO mobil_gelen(islem_id, cihaz_id, tur, durum, alindi_at, guncellendi_at)
      VALUES (?, ?, 'is.gonder', 'isleniyor', 1, 1)`, yuk.islemId, tel.id);
    t.kopru.baglanti.kapat();
    // Yeni host örneği aynı DB ve Keychain ile.
    t = kopruTestKur({ db, sirlar });
    await t.hazirla(tel);
    const durdur = t.kopru.baslat();
    await t.baglan();
    expect(db.get('SELECT durum FROM mobil_gelen WHERE islem_id = ?', yuk.islemId)).toEqual({ durum: 'belirsiz' });
    expect((await bekleSonuc(tel, macEd, yuk.islemId))[0]).toMatchObject({ durum: 'belirsiz', kod: 'belirsiz' });
    t.role.tmEkle(zarf);
    for (let i = 0; i < 300 && (await bekleSonuc(tel, macEd, yuk.islemId)).length < 2; i++) await akit(2);
    // Yinelenen belirsiz sonuç `zaten` (başarı) olarak değil kendi durumuyla döner.
    expect((await bekleSonuc(tel, macEd, yuk.islemId))[1]).toMatchObject({ durum: 'belirsiz', kod: 'belirsiz' });
    expect(t.gm.planla).not.toHaveBeenCalled();
    await durdur();
    db.kapat();
  });
});

describe('uyanış boşaltması', () => {
  it('öncelik: kişisel → anlık → işler ve durdurma (geliş sırası, tek tek); çevrimdışı Onayla yürümez', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    await t.baglan();
    // Oturum aç, bekleyen kalkan kartının jetonunu al.
    t.db.run(`INSERT INTO approval(id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at)
      VALUES ('onay-1', 'kosu-1', NULL, 'dis_eylem', 'git.push', 'main dalına push', '{}', 'bekliyor', 1)`);
    const giris: TelYuk = { tur: 'oturum.ac', islemId: kimlikUret(), pin: PIN };
    t.role.tmEkle(await tel.zarf(giris, macX, t.zaman.simdi));
    expect((await bekleSonuc(tel, macEd, giris.islemId))[0]?.durum).toBe('tamam');
    let liste: Extract<MacYuk, { tur: 'onay.liste' }> | undefined;
    for (let i = 0; i < 300 && liste?.kartlar.length !== 1; i++) {
      liste = (await t.yukler(tel, macEd)).filter((y): y is Extract<MacYuk, { tur: 'onay.liste' }> => y.tur === 'onay.liste').at(-1);
      await akit(2);
    }
    const jeton = liste?.kartlar[0]?.jetonOnayla;
    if (jeton === undefined) throw new Error('jeton yok');
    // Mac uyur; telefon kuyruğa yazar.
    t.role.kapat(1006);
    await akit(5);
    t.zaman.simdi += 60_000;
    const is1 = isGonder('bir');
    const onay: TelYuk = { tur: 'onay.karar', islemId: kimlikUret(), jeton, karar: 'onayla' };
    const is2 = isGonder('iki');
    const hat: TelYuk = {
      tur: 'hatirlatma.eylem', islemId: kimlikUret(), fireId: '11111111-1111-4111-8111-111111111111',
      tabanRevizyon: 1, adim: 0, eylem: 'aldim', eylemAni: t.zaman.simdi,
    };
    const is3 = isGonder('üç');
    // Aynı görev için önce yanıt, sonra durdurma: durdurma işle aynı kovada, gönderen sırasıyla yanıttan sonra.
    const yan: TelYuk = { tur: 'is.yanitla', islemId: kimlikUret(), gorevId: 'yok', metin: 'devam' };
    const dur: TelYuk = { tur: 'is.durdur', islemId: kimlikUret(), gorevId: 'yok' };
    for (const y of [is1, onay, is2, hat, yan, is3, dur]) t.role.tmEkle(await tel.zarf(y, macX, t.zaman.simdi), false);
    t.zaman.simdi += 60_000;
    await t.zaman.ilerle(1000);
    for (let i = 0; i < 300 && t.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    await t.kopru.bekle();
    for (let i = 0; i < 300 && t.role.kuyrukTm.length > 0; i++) await akit(2);
    await t.kopru.bekle();
    const sirali = (await sonuclar(tel, macEd)).map((s) => s.islemId);
    const beklenen = [hat.islemId, onay.islemId, is1.islemId, is2.islemId, yan.islemId, is3.islemId, dur.islemId];
    expect(sirali.filter((id) => beklenen.includes(id))).toEqual(beklenen);
    expect((await bekleSonuc(tel, macEd, onay.islemId))[0]).toMatchObject({ durum: 'ret', kod: 'cevrimdisi_onay_yok' });
    expect(t.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['bir', 'iki', 'üç']);
  });
});

describe('tekrar ve zaman penceresi', () => {
  it('zaman dışı, TTL aşımı, aynı (gönderen, sıra) ve iptal cihaz zarfları işlenmez ama teslim edilir', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    await t.baglan();
    await t.oturumAc(tel, macX);
    const z = tel;
    const ileri = await z.zarf(isGonder('ileri'), macX, t.zaman.simdi + 10 * 60_000);
    const eski = await z.zarf(isGonder('eski'), macX, t.zaman.simdi - 8 * 86_400_000);
    const ilk = await z.zarf(isGonder('ilk'), macX, t.zaman.simdi, 500);
    const ayniSira = await z.zarf(isGonder('ayni sira'), macX, t.zaman.simdi, 500);
    for (const zarf of [ileri, eski, ilk, ayniSira]) t.role.tmEkle(zarf);
    for (let i = 0; i < 300 && t.role.teslimler.length < 4; i++) await akit(2);
    await t.kopru.bekle();
    expect(t.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['ilk']);
    expect(t.role.teslimler).toEqual(expect.arrayContaining([ileri.id, eski.id, ilk.id, ayniSira.id]));
    // Yön TTL'i: tm zarfı 7 günden uzun bitiş taşıyamaz.
    const uzun = await zarfOlustur({
      yon: 'tm', gonderen: tel.id, alici: 'mac', sira: 900, zaman: t.zaman.simdi,
      bitis: t.zaman.simdi + 8 * 86_400_000, birlesim: null, canli: false,
      yuk: { tur: 'oturum.kapat', islemId: kimlikUret() }, gonderenEd: tel.ed.gizli, aliciX: macX,
    });
    t.role.tmEkle(uzun);
    for (let i = 0; i < 300 && !t.role.teslimler.includes(uzun.id); i++) await akit(2);
    expect(t.db.get("SELECT COUNT(*) AS n FROM mobil_gelen WHERE tur <> 'oturum.ac'")).toEqual({ n: 1 });
    // Yük sınıfı süresi: zarf geçerli ama anlık yük 10 dk'yı aşmış → işlenmez, `ret suresi_doldu` bildirilir.
    const bayat = { tur: 'oturum.kapat' as const, islemId: kimlikUret() };
    const bayatZarf = await z.zarf(bayat, macX, t.zaman.simdi - 11 * 60_000);
    t.role.tmEkle(bayatZarf);
    expect(await bekleSonuc(tel, macEd, bayat.islemId)).toEqual([expect.objectContaining({ durum: 'ret', kod: 'suresi_doldu' })]);
    expect(t.role.teslimler).toContain(bayatZarf.id);
    // Aynı zarf yeniden gelirse ikinci sonuç üretilmez.
    t.role.tmEkle(bayatZarf);
    await akit(20);
    await t.kopru.bekle();
    expect(await bekleSonuc(tel, macEd, bayat.islemId)).toHaveLength(1);
    expect(t.db.get("SELECT COUNT(*) AS n FROM mobil_gelen WHERE tur <> 'oturum.ac'")).toEqual({ n: 2 });
    // İptal cihaz (röle bariyerle doğruladı).
    expect(await t.rpc('mobil.cihazIptal')).toEqual({ tamam: true });
    const sonra = await z.zarf(isGonder('iptalden sonra'), macX, t.zaman.simdi);
    t.role.tmEkle(sonra);
    for (let i = 0; i < 300 && !t.role.teslimler.includes(sonra.id); i++) await akit(2);
    expect(t.gm.planla).toHaveBeenCalledTimes(1);
    expect(t.role.cerceveler).toContainEqual({ t: 'cihaz.iptal', cihazId: tel.id });
  });
});

describe('sonuç gönderim hatası', () => {
  it('kalıcı sonucun gönderimi reddedilirse parti sürer; yeniden teslimde `zaten` + aynı görev, yan etki bir kez', async () => {
    const db = dbAc(':memory:');
    migrationUygula(db);
    const depo = new MobilDepo(db);
    const mac = { x: await ucAnahtariUret('X25519'), ed: await ucAnahtariUret('Ed25519') };
    const tel = await SahteTelefon.kur();
    db.run(`INSERT INTO mobil_cihaz(id, ed_pub, x_pub, durum, eslendi_at) VALUES (?, ?, ?, 'etkin', ?)`,
      tel.id, tel.ed.acik, tel.x.acik, BASLANGIC);
    const [bir, iki, uc] = [isGonder('bir'), isGonder('iki'), isGonder('üç')];
    const zarflar = await Promise.all([bir, iki, uc].map((y) => tel.zarf(y, mac.x.acik, BASLANGIC)));
    const yanEtki: string[] = [];
    const gidenler: { islemId: string; sonuc: GidenSonuc }[] = [];
    const log = vi.fn();
    let reddedildi = false;
    const isleyici = new GelenIsleyici({
      depo, anahtarlar: async () => mac, saat: () => BASLANGIC, isTtlSaat: () => 72, canliAni: () => null,
      isle: async (yuk) => {
        yanEtki.push(yuk.islemId);
        return { durum: 'tamam', gorevId: `gorev-${yanEtki.length}` };
      },
      sonucGonder: async (islemId, sonuc) => {
        if (islemId === iki.islemId && !reddedildi) {
          // Sonuç gönderimden ÖNCE kalıcı yazılmış olmalı.
          expect(depo.gelen(islemId)?.durum).toBe('tamam');
          reddedildi = true;
          throw new Error('röle yok');
        }
        gidenler.push({ islemId, sonuc });
      },
      teslim: () => undefined, log,
    });
    await isleyici.parti(zarflar);
    expect(reddedildi).toBe(true);
    expect(yanEtki).toEqual([bir.islemId, iki.islemId, uc.islemId]);
    expect(gidenler.map((g) => g.islemId)).toEqual([bir.islemId, uc.islemId]);
    expect(depo.gelen(iki.islemId)?.durum).toBe('tamam');
    expect(depo.gelen(uc.islemId)?.durum).toBe('tamam');
    expect(log).toHaveBeenCalledWith('mobil köprü: işlem sonucu gönderilemedi');
    // Uyarı içerik taşımaz.
    expect(log.mock.calls.flat().join(' ')).not.toContain(iki.islemId);
    // Röle teslimi almadı say: ortadaki zarf yeniden gelir.
    await isleyici.zarf(zarflar[1]);
    expect(yanEtki).toEqual([bir.islemId, iki.islemId, uc.islemId]);
    expect(gidenler.at(-1)).toEqual({ islemId: iki.islemId, sonuc: { durum: 'zaten', gorevId: 'gorev-2' } });
    db.kapat();
  });
});
