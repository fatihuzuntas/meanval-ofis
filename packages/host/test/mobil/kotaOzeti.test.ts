// Telefona kota özeti (Faz 5): hesap etiketi ve gerçek hesap kimliği gitmez (opak `claude-1`); bayrak kapalıyken
// zarf yok, açıkken canlıya geçişte gider ve değişmeyen özet tikte yeniden gitmez.
import { afterEach, describe, expect, it } from 'vitest';
import type { OfisYaml } from '@ofis/contracts';
import { MacYukSemasi, type KotaOzetYuku } from '@ofis/mobil-protokol';
import { KOTA_GONDER, kotaOzetiUret } from '../../src/mobil/kotaOzeti.js';
import { akit, BASLANGIC, kopruTestKur, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
afterEach(() => { t?.kopru.baglanti.kapat(); t?.db.kapat(); t = null; KOTA_GONDER.acik = true; });

const HESAPLAR = [
  { id: 'kullanici-kisisel', saglayici: 'claude', etiket: 'kullanici@ornek.com', home: '/h/1' },
  { id: 'meanval-is', saglayici: 'claude', etiket: 'Meanval İş', home: '/h/2' },
  { id: 'codex-ana', saglayici: 'codex', home: '/h/3' },
] as OfisYaml['hesaplar'];

function kur() {
  const k = kopruTestKur({ yaml: { hesaplar: HESAPLAR } });
  t = k;
  k.db.run(`INSERT INTO account_state(account_id, health, windows_json, observed_at, source, limited_until)
    VALUES ('kullanici-kisisel', 'limitli', ?, ?, 'yokla', ?)`,
  JSON.stringify({ haftalik: { kullanim: 0.42, ts: BASLANGIC, sifirlanma: BASLANGIC + 600_000, durum: null } }), BASLANGIC, BASLANGIC + 3_600_000);
  return k;
}

describe('kota özeti', () => {
  it('yükte hesap etiketi ve gerçek kimlik yok; kimlik sağlayıcı içi sıra', () => {
    const k = kur();
    const y = kotaOzetiUret(k.db, k.yaml, BASLANGIC, 0, 1);
    expect(MacYukSemasi.safeParse(y).error?.message).toBeUndefined();
    expect(y.hesaplar.map((h) => h.id)).toEqual(['claude-1', 'claude-2', 'codex-1']);
    expect(y.hesaplar[0]).toMatchObject({
      saglayici: 'claude', saglik: 'limitli', limitBitis: BASLANGIC + 3_600_000, bayat: false,
      pencereler: [{ ad: 'haftalik', kullanim: 0.42, sifirlanma: BASLANGIC + 600_000 }],
    });
    const metin = JSON.stringify(y);
    for (const gizli of ['kullanici', 'Meanval', 'meanval-is', 'codex-ana', '/h/']) expect(metin).not.toContain(gizli);
  });

  it('bayrak kapalıyken kota.ozet gitmez; açıkken canlıya geçişte gider, değişmeyen tikte yeniden gitmez', async () => {
    for (const acik of [false, true]) {
      t?.kopru.baglanti.kapat(); t?.db.kapat();
      KOTA_GONDER.acik = acik;
      const k = kur();
      const { macEd, tel } = await k.hazirla();
      const ozetler = async (): Promise<KotaOzetYuku[]> =>
        (await k.yukler(tel, macEd)).filter((y): y is KotaOzetYuku => y.tur === 'kota.ozet');
      const tik = async (): Promise<void> => {
        await k.kopru.tik({ simdi: k.zaman.simdi, acilis: false, uykudanDondu: false });
        await k.kopru.bekle();
        await akit(5);
      };
      await k.baglan();
      if (!acik) {
        await tik();
        expect(await ozetler()).toEqual([]);
        continue;
      }
      expect(await ozetler()).toHaveLength(1);
      await k.zaman.ilerle(60_000);
      await tik();
      expect(await ozetler()).toHaveLength(1);
      k.db.run("UPDATE account_state SET health = 'hazir', limited_until = NULL WHERE account_id = 'kullanici-kisisel'");
      await tik();
      expect(await ozetler()).toHaveLength(2);
      expect((await ozetler()).at(-1)?.hesaplar[0]).toMatchObject({ id: 'claude-1', saglik: 'hazir', limitBitis: null });
    }
  });
});
