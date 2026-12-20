import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IlanAnahtariSemasi, OfisYamlSemasi, type IlanSuren } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kasaGerekliMi } from '../../../src/baslat/kasa.js';
import { BellekAnahtarSaglayici } from '../../../src/kisisel/anahtar.js';
import type { GorulenIlan } from '../../../src/kisisel/ilan/tipler.js';
import { ilanAnahtari } from '../../../src/kisisel/ilan/uyum.js';
import { KasaCozmeHatasi, KasaKilitli } from '../../../src/kisisel/kasa.js';
import { ilanKasaTestiKur } from './kurulum.js';

const ILK_AN = 1_800_000_000_000;
const BOS_SAYILAR = { yeni: 0, uygun: 0, basvuruldu: 0 };
const VERI = {
  baslik: 'İlan başlık kanaryası 9af01',
  sirket: 'Şirket kanaryası 19f84',
  konum: 'Konum kanaryası 31a64',
  url: 'https://kariyer.net/ilan/adres-kanaryasi-c9b43',
  eslesen: ['Eşleşen kanaryası 44b32'],
  eksik: ['Eksik kanaryası 509b3'],
};

function taramaUret(): IlanSuren {
  return {
    taramaId: randomUUID(), termId: randomUUID(), sessionId: randomUUID(),
    hesapId: 'hesap-kanaryasi-61dad', konu: 'konu-kanaryasi-71ff4',
  };
}

function ilanUret(taramaId: string, ilanId?: string): GorulenIlan {
  const kaynak = 'kariyer_net';
  return { anahtar: ilanAnahtari(kaynak, null, ilanId, VERI.url), kaynak, puan: 42, durum: 'yeni', taramaId, veri: VERI };
}

describe('ilan kasası ve deposu', () => {
  let an: number;
  let ortam: ReturnType<typeof ilanKasaTestiKur>;

  beforeEach(() => {
    an = ILK_AN;
    ortam = ilanKasaTestiKur(() => an);
  });

  afterEach(() => ortam.temizle());

  it('etkin ilan modülü tek başına kasayı gerektirir', () => {
    const ham = {
      surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } }, projeler: {},
    };
    expect(kasaGerekliMi(OfisYamlSemasi.parse({ ...ham, kisisel: { ilan: { etkin: false } } }))).toBe(false);
    const ilan = { etkin: true, arama: { anahtarKelimeler: ['dene'] } };
    expect(kasaGerekliMi(OfisYamlSemasi.parse({ ...ham, kisisel: { ilan } }))).toBe(true);
  });

  it('8. sürümdeki kasayı ilk ilan erişiminde yükseltir ve önceki kayıtları korur', () => {
    const { id } = ortam.kasa.planEkle({ dilim: 'sabah', zamanlama: {}, saglik: { ad: 'Sentetik ilaç' } });
    ortam.kasa.abonelik().donemleriYaz([]);
    ortam.yenidenAc();
    expect(ortam.dbIle(db => db.get('PRAGMA user_version'))).toEqual({ user_version: 8 });
    expect(ortam.dbIle(db => db.get("SELECT name FROM sqlite_schema WHERE name = 'ilan_kaydi'"))).toBeUndefined();

    expect(ortam.depo.sayilar()).toEqual(BOS_SAYILAR);
    expect(ortam.dbIle(db => db.get('PRAGMA user_version'))).toEqual({ user_version: 10 });
    expect(ortam.kasa.panelGorunumu()).toMatchObject([{ id, saglik: { deger: { ad: 'Sentetik ilaç' } } }]);
    expect(ortam.depo.sonTarama()).toBeNull();
    expect(ortam.depo.zamanOku()).toEqual({ ertelendi: null, atlanan: null });
  });

  it('9. sürümdeki ilan tablosu LinkedIn kaynağına açılır; satırlar ve şifreli veri korunur', () => {
    const tarama = taramaUret();
    ortam.depo.taramaAc(tarama);
    const eski = ilanUret(tarama.taramaId, 'eski-1');
    ortam.depo.ekleVeyaGor(eski);
    // 9. sürüm şeması: kaynak CHECK'inde linkedin yok.
    ortam.dbIle(db => db.exec(`ALTER TABLE ilan_kaydi RENAME TO ilan_kaydi_eski;
      CREATE TABLE ilan_kaydi (anahtar_hash TEXT PRIMARY KEY NOT NULL,
        kaynak TEXT NOT NULL CHECK(kaynak IN ('kariyer_net', 'kariyer_kapisi', 'iskur', 'sirket')),
        puan INTEGER NOT NULL, durum TEXT NOT NULL, ilk_gorulme INTEGER NOT NULL, son_gorulme INTEGER NOT NULL,
        basvuru_at INTEGER, tarama_id TEXT NOT NULL REFERENCES ilan_tarama(id), veri_enc BLOB NOT NULL,
        elle_isaretli INTEGER NOT NULL DEFAULT 0);
      INSERT INTO ilan_kaydi SELECT * FROM ilan_kaydi_eski; DROP TABLE ilan_kaydi_eski; PRAGMA user_version = 9`));
    ortam.yenidenAc();

    expect(ortam.depo.liste().map(i => [i.kaynak, i.baslik])).toEqual([['kariyer_net', VERI.baslik]]);
    expect(ortam.dbIle(db => db.get('PRAGMA user_version'))).toEqual({ user_version: 10 });
    const li = { ...eski, kaynak: 'linkedin' as const, anahtar: ilanAnahtari('linkedin', null, '7', 'https://www.linkedin.com/jobs/view/7') };
    ortam.depo.ekleVeyaGor(li);
    expect(ortam.depo.liste().map(i => i.kaynak).sort()).toEqual(['kariyer_net', 'linkedin']);
    expect(ortam.dbIle(db => db.get<{ n: number }>(
      "SELECT count(*) AS n FROM sqlite_schema WHERE tbl_name = 'ilan_kaydi' AND type = 'index'",
    ))).toEqual({ n: 3 });
  });

  it('aynı anahtarı tek satırda tutar ve ilk görülme zamanını korur', () => {
    const { depo } = ortam;
    const tarama = taramaUret();
    depo.taramaAc(tarama);
    const ilan = ilanUret(tarama.taramaId);
    const anahtar = depo.ekleVeyaGor(ilan);
    expect(anahtar).toBe(createHash('sha256').update(ilan.anahtar).digest('base64url'));
    expect(IlanAnahtariSemasi.safeParse(anahtar).success).toBe(true);

    an += 1_000;
    const veri = { ...VERI, baslik: 'Yenilenen ilan' };
    expect(depo.ekleVeyaGor({ ...ilan, veri, puan: 100, durum: 'uygun' })).toBe(anahtar);
    depo.ekleVeyaGor(ilan, ILK_AN);
    expect(depo.liste()).toEqual([{
      ...veri, anahtar, kaynak: ilan.kaynak, taramaId: ilan.taramaId, puan: 100, durum: 'uygun',
      ilkGorulme: ILK_AN, sonGorulme: an, basvuruAt: null,
    }]);
    expect(depo.liste('yeni')).toEqual([]);
    expect(depo.liste('uygun')).toHaveLength(1);
    expect(depo.sayilar()).toEqual({ ...BOS_SAYILAR, uygun: 1 });
  });

  it('başvuruyu ve elle düzeltmeyi içe alma tekrarlarında korur', () => {
    const { depo } = ortam;
    const tarama = taramaUret();
    const { taramaId } = tarama;
    depo.taramaAc(tarama);
    const ilan = ilanUret(taramaId);
    const anahtar = depo.ekleVeyaGor({ ...ilan, durum: 'belirsiz' });
    depo.ekleVeyaGor(ilan);
    expect(depo.liste('belirsiz')).toHaveLength(1);

    an += 1_000;
    expect(depo.isaretle(anahtar, 'basvuruldu', taramaId)).toEqual({ anahtar, durum: 'basvuruldu' });
    const basvuruAt = an;
    an += 2_000;
    depo.ekleVeyaGor({ ...ilan, durum: 'engel' });
    expect(depo.isaretle(anahtar, 'vazgecildi', taramaId)).toBeUndefined();
    expect(depo.liste('basvuruldu')).toMatchObject([{ anahtar, basvuruAt, sonGorulme: an }]);
    expect(depo.sayilar()).toEqual({ ...BOS_SAYILAR, basvuruldu: 1 });

    expect(depo.isaretle(anahtar, 'elendi')).toEqual({ anahtar, durum: 'elendi' });
    depo.ekleVeyaGor({ ...ilan, durum: 'basvuruldu' });
    expect(depo.isaretle(anahtar, 'basvuruldu', taramaId)).toBeUndefined();
    expect(depo.liste('elendi')).toMatchObject([{ anahtar, basvuruAt: null }]);
    expect(depo.isaretle('olmayan', 'elendi')).toBeUndefined();
    expect(depo.sayilar()).toEqual(BOS_SAYILAR);
  });

  it('taramayı kapatır ve yeniden açar, sayaçları ve vadeyi diskten geri okur', () => {
    const { depo } = ortam;
    const birinci = taramaUret();
    const ikinci = taramaUret();
    expect(depo.taramaAc(birinci)).toBe(true);
    expect(depo.taramaAc(birinci)).toBe(false);
    expect(depo.taramaAc(ikinci)).toBe(false);
    depo.ekleVeyaGor(ilanUret(birinci.taramaId));
    expect(depo.sonTarama()).toEqual({
      ...birinci, durum: 'suruyor', baslangic: ILK_AN, bitis: null, sayilar: { ...BOS_SAYILAR, yeni: 1 },
    });

    an += 1_000;
    expect(depo.taramaKapat(birinci.taramaId, 'kesildi')).toBe(true);
    expect(depo.taramaKapat(birinci.taramaId, 'bitti')).toBe(false);
    depo.zamanYaz({ ertelendi: an, atlanan: ILK_AN });
    ortam.yenidenAc();
    expect(depo.zamanOku()).toEqual({ ertelendi: an, atlanan: ILK_AN });
    expect(depo.sonTarama()).toMatchObject({ ...birinci, durum: 'kesildi', bitis: an, sayilar: { yeni: 1 } });
    expect(depo.taramaYenidenAc(birinci.taramaId)).toBe(true);
    expect(depo.sonTarama()).toMatchObject({ ...birinci, durum: 'suruyor', baslangic: ILK_AN, bitis: null });
    expect(depo.taramaYenidenAc(birinci.taramaId)).toBe(false);
    expect(depo.taramaKapat(birinci.taramaId, 'bitti')).toBe(true);

    expect(depo.taramaAc(ikinci)).toBe(true);
    expect(depo.taramaYenidenAc(birinci.taramaId)).toBe(false);
    expect(depo.sonTarama()).toMatchObject({ ...ikinci, durum: 'suruyor', sayilar: BOS_SAYILAR });
    depo.zamanYaz({ ertelendi: null, atlanan: an });
    expect(depo.zamanOku()).toEqual({ ertelendi: null, atlanan: an });
    expect(ortam.dbIle(db => db.all('SELECT id FROM ilan_zaman'))).toEqual([{ id: 1 }]);
  });

  it('özel alanları kasa, WAL ve yedekte şifreler ve yalnız doğru anahtarla geri okur', async () => {
    const { depo, yol } = ortam;
    const tarama = taramaUret();
    depo.taramaAc(tarama);
    const ilan = ilanUret(tarama.taramaId);
    depo.ekleVeyaGor(ilan);
    const yedek = join(ortam.dizin, 'ilan-yedek.db');
    await ortam.kasa.backup(yedek);
    const sirlar = [ilan.anahtar, VERI.baslik, VERI.sirket, VERI.konum, VERI.url, ...VERI.eslesen, ...VERI.eksik,
      tarama.hesapId, tarama.konu, tarama.sessionId];
    for (const dosya of [yol, `${yol}-wal`, yedek]) {
      const baytlar = readFileSync(dosya);
      for (const sir of sirlar) expect(baytlar.includes(sir), dosya).toBe(false);
    }

    ortam.yenidenAc(new BellekAnahtarSaglayici());
    expect(() => depo.liste()).toThrow(KasaKilitli);
    ortam.yenidenAc();
    expect(depo.liste()).toMatchObject([VERI]);
    expect(depo.sonTarama()).toMatchObject(tarama);
  });

  it('bir ilanın şifreli verisini başka ilanın satırında çözmez', () => {
    const { depo } = ortam;
    const tarama = taramaUret();
    depo.taramaAc(tarama);
    const asilAnahtar = depo.ekleVeyaGor(ilanUret(tarama.taramaId, 'ilan-a'));
    const digerAnahtar = depo.ekleVeyaGor(ilanUret(tarama.taramaId, 'ilan-b'));
    ortam.dbIle(db => db.run(`UPDATE ilan_kaydi SET veri_enc = (SELECT veri_enc FROM ilan_kaydi WHERE anahtar_hash = ?)
      WHERE anahtar_hash = ?`, asilAnahtar, digerAnahtar));
    expect(() => depo.liste()).toThrow(KasaCozmeHatasi);
  });
});
