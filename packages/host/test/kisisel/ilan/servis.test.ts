import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IlanListeSonucuSemasi, type IlanAyari, type IlanGuncellendiOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cikisaHazirla } from '../../../src/cikis/cikis.js';
import { KayitModu } from '../../../src/cikis/kayitModu.js';
import { satirYap } from '../../../src/ipc/cerceve.js';
import { KasaKilitli } from '../../../src/kisisel/kasa.js';
import { ilanAnahtarHash } from '../../../src/kisisel/ilan/depo.js';
import { SONUC_AZAMI_BAYT } from '../../../src/kisisel/ilan/iceAl.js';
import { ilanServisiKur, type IlanServisi } from '../../../src/kisisel/ilan/servis.js';
import { GUN_MS, SONRA_ERTELEME_MS } from '../../../src/kisisel/ilan/vade.js';
import { ilanKasaTestiKur } from './kurulum.js';
import { ILAN_AYARI, ILAN_HESAPLARI, ilanSatiri, sahteIlanTerminali } from './sahteTerminal.js';

const BASLANGIC = Date.parse('2026-11-28T09:00:00Z');
const TEMIZLIK: (() => void)[] = [];
afterEach(() => { for (const t of TEMIZLIK.splice(0)) t(); });

function kur(ayarIlk: IlanAyari | undefined = ILAN_AYARI) {
  const o = { an: BASLANGIC, ayar: ayarIlk, kayitModu: false, kasaAcik: true, hesaplar: ILAN_HESAPLARI };
  const k = ilanKasaTestiKur(() => o.an);
  TEMIZLIK.push(() => k.temizle());
  const kisiselKok = join(k.dizin, 'kisisel');
  mkdirSync(kisiselKok, { mode: 0o700 });
  const sahte = sahteIlanTerminali(kisiselKok);
  const olaylar: IlanGuncellendiOlay[] = [];
  const loglar: string[] = [];
  const servisKur = (): IlanServisi => {
    const s = ilanServisiKur({
      kasa: () => (o.kasaAcik ? k.kasa.ilan() : null), ayar: () => o.ayar, hesaplar: () => o.hesaplar,
      kayitModu: () => o.kayitModu, olay: (x) => olaylar.push(x), log: (s) => loglar.push(s), simdi: () => o.an,
    });
    s.bagla(sahte.terminal);
    return s;
  };
  return { o, k, kisiselKok, sahte, olaylar, loglar, servis: servisKur(), servisKur };
}

const ilan = (url: string, ek: Record<string, unknown> = {}) => ilanSatiri({ tur: 'ilan', url, baslik: 'İlan', aciklama: '', ...ek });
const basvuru = (url: string, ek: Record<string, unknown> = {}) => ilanSatiri({ tur: 'basvuru', url, durum: 'gonderildi', ...ek });

async function hataKodu(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    if (e instanceof KasaKilitli) return 'kasa_kilitli';
    return (e as { kod?: string }).kod ?? String(e);
  }
  return 'hata yok';
}

describe('ilan servisi', () => {
  it('Başlat talimatı yazar, terminali açar; sonuç içe alınır, terminal bitince tarama kapanır', async () => {
    const t = kur();
    const ilk = await t.servis.durum();
    expect(ilk).toMatchObject({ etkin: true, vadesiGeldi: true, suren: null, hazir: { hesap: true, chrome: true, cv: false } });

    const suren = await t.servis.baslat();
    expect(suren).toMatchObject({ hesapId: 'claude-kisisel', konu: 'is-arama' });
    const kok = join(t.kisiselKok, 'is-arama');
    expect(t.sahte.baslatilan).toEqual([{
      hedef: { tur: 'kisisel', konu: 'is-arama' }, hesapId: 'claude-kisisel',
      soru: expect.stringContaining(`tarama/${suren.taramaId}/TALIMAT.md`), baslik: 'İş taraması',
    }]);
    expect(t.sahte.baslatilan[0]?.soru).not.toContain('TypeScript');
    const talimat = join(kok, 'tarama', suren.taramaId, 'TALIMAT.md');
    expect(readFileSync(talimat, 'utf8')).toContain(`tarama/${suren.taramaId}/sonuc.jsonl`);
    expect(statSync(talimat).mode & 0o777).toBe(0o600);
    expect(statSync(join(kok, 'tarama', suren.taramaId)).mode & 0o777).toBe(0o700);
    expect(await hataKodu(t.servis.baslat())).toBe('tarama_suruyor');

    const sonuc = join(kok, 'tarama', suren.taramaId, 'sonuc.jsonl');
    writeFileSync(sonuc, ilanSatiri({ tur: 'ilan', url: 'https://www.kariyer.net/is-ilani/ts-1', baslik: 'TypeScript React geliştirici', aciklama: 'Uzaktan' })
      + ilanSatiri({ tur: 'ilan', url: 'https://kariyer.net/is-ilani/ts-1?utm_source=x', baslik: 'Yinelenen', aciklama: 'x' })
      + ilanSatiri({ tur: 'ilan', url: 'https://bilinmeyen-ilan.example/is/1', baslik: 'Yabancı', aciklama: 'x' })
      + '{bozuk\n');
    await t.servis.tik(t.o.an);
    const liste = t.servis.liste().ilanlar;
    expect(liste).toHaveLength(1);
    expect(liste[0]).toMatchObject({ kaynak: 'kariyer_net', puan: 100, durum: 'uygun', baslik: { sinif: 'ozel', deger: 'TypeScript React geliştirici' } });
    expect(readFileSync(join(kok, 'gorulenler.txt'), 'utf8')).toBe('https://kariyer.net/is-ilani/ts-1\n');
    expect(t.olaylar.at(-1)).toMatchObject({ yeniSayisi: 0, uygunSayisi: 1, basvuruSayisi: 0, vadesiGeldi: false });

    appendFileSync(sonuc, ilanSatiri({ tur: 'basvuru', url: 'https://kariyer.net/is-ilani/ts-1', durum: 'gonderildi' }));
    t.sahte.durumlar.set(suren.termId, 'bitti');
    await t.servis.tik(t.o.an);
    const son = await t.servis.durum();
    expect(son).toMatchObject({ suren: null, vadesiGeldi: false, sonTarama: BASLANGIC, sonraki: BASLANGIC + 3 * GUN_MS,
      sayilar: { yeni: 0, uygun: 0, basvuruldu: 1 } });
    expect(t.k.kasa.ilan().db.get<{ durum: string }>('SELECT durum FROM ilan_tarama')?.durum).toBe('bitti');
  });

  it('normalleşince taşan URL ve depo hatası sonraki ilanı ve başvuruyu düşürmez', async () => {
    const t = kur();
    const { taramaId } = await t.servis.baslat();
    const kok = join(t.kisiselKok, 'is-arama');
    const hataliHash = ilanAnahtarHash('kariyer_net|id|depo-hatasi');
    t.k.kasa.ilan().db.exec(`CREATE TRIGGER ilan_reddet BEFORE INSERT ON ilan_kaydi
      WHEN NEW.anahtar_hash = '${hataliHash}' BEGIN SELECT RAISE(ABORT, 'test'); END;`);
    const gecerli = 'https://kariyer.net/ilan/saglam';
    writeFileSync(join(kok, 'tarama', taramaId, 'sonuc.jsonl'),
      ilan(`https://kariyer.net/${'ş'.repeat(400)}`) + ilan('https://kariyer.net/ilan/hata', { ilanId: 'depo-hatasi' })
      + ilan(gecerli) + basvuru(gecerli));
    await t.servis.tik(t.o.an);
    expect(t.servis.liste('basvuruldu').ilanlar.map((i) => i.url.deger)).toEqual([gecerli]);
    expect(t.loglar).toContain('ilan satırı içe alınamadı');
    expect(readFileSync(join(kok, 'gorulenler.txt'), 'utf8')).toBe(`${gecerli}\n`);
  });

  it('kalıcı olmayan depo hatasında dosya imzası yazılmaz, sonraki tik aynı dosyayı yeniden içe alır', async () => {
    const t = kur();
    const { taramaId } = await t.servis.baslat();
    const kok = join(t.kisiselKok, 'is-arama');
    t.k.kasa.ilan().db.exec(`CREATE TRIGGER ilan_hepsi BEFORE INSERT ON ilan_kaydi BEGIN SELECT RAISE(ABORT, 'disk'); END;`);
    writeFileSync(join(kok, 'tarama', taramaId, 'sonuc.jsonl'), ilan('https://kariyer.net/ilan/1') + ilan('https://kariyer.net/ilan/2'));
    await t.servis.tik(t.o.an);
    expect(t.servis.liste().ilanlar).toHaveLength(0);
    t.k.kasa.ilan().db.exec('DROP TRIGGER ilan_hepsi');
    await t.servis.tik(t.o.an);
    expect(t.servis.liste().ilanlar.map((i) => i.url.deger).sort()).toEqual(['https://kariyer.net/ilan/1', 'https://kariyer.net/ilan/2']);
  });

  it('başarısız Başlat tarama dizinini ve talimatı bırakmaz', async () => {
    const t = kur();
    t.sahte.terminal.baslat = () => Promise.reject(new Error('pty açılamadı'));
    expect(await hataKodu(t.servis.baslat())).toContain('pty açılamadı');
    expect(readdirSync(join(t.kisiselKok, 'is-arama', 'tarama'))).toEqual([]);
  });

  it('aynı dosya ve önceki taramadaki başvuruları aynı kaynakta normal URL ile eşler', async () => {
    const t = kur();
    const ilk = await t.servis.baslat();
    const kok = join(t.kisiselKok, 'is-arama');
    const eski = 'https://kariyer.net/ilan/eski';
    writeFileSync(join(kok, 'tarama', ilk.taramaId, 'sonuc.jsonl'), ilan(eski, { ilanId: 'eski' }));
    t.sahte.durumlar.set(ilk.termId, 'bitti');
    await t.servis.tik(t.o.an);
    const ikinci = await t.servis.baslat();
    const idli = 'https://kariyer.net/ilan/idli';
    const idsiz = 'https://kariyer.net/ilan/idsiz';
    const eslesmeyen = 'https://kariyer.net/ilan/eslesmeyen';
    writeFileSync(join(kok, 'tarama', ikinci.taramaId, 'sonuc.jsonl'),
      basvuru(idli) + ilan(`${idli}?utm_source=x`, { ilanId: 'idli' }) + ilan(idsiz)
      + basvuru(idsiz, { ilanId: 'idsiz' }) + basvuru(`${eski}/?utm_source=x`) + basvuru(eslesmeyen));
    await t.servis.tik(t.o.an);
    expect(t.servis.liste('basvuruldu').ilanlar.map((i) => i.url.deger).sort()).toEqual([eski, idli, idsiz]);
    expect(t.loglar).toContain('ilan içe alma: 1 eşleşmeyen başvuru');
    expect(readFileSync(join(kok, 'gorulenler.txt'), 'utf8')).not.toContain(eslesmeyen);
  });

  it('kuyrukta bekleyen Başlat güncel etkinlik ayarını okur', async () => {
    const t = kur();
    const bekliyor = Promise.withResolvers<void>();
    const devam = Promise.withResolvers<void>();
    const kokCoz = t.sahte.terminal.kokCoz;
    vi.spyOn(t.sahte.terminal, 'kokCoz').mockImplementationOnce(async (hedef) => {
      bekliyor.resolve();
      await devam.promise;
      return kokCoz(hedef);
    });
    const durum = t.servis.durum();
    await bekliyor.promise;
    const baslat = hataKodu(t.servis.baslat());
    t.o.ayar = { etkin: false };
    devam.resolve();
    await durum;
    expect(await baslat).toBe('ilan_kapali');
    expect(t.sahte.baslatilan).toHaveLength(0);
  });

  it.each([
    { sonuc: 'IGNORE', hata: 'tarama_suruyor' },
    { sonuc: "ABORT, 'test'", hata: 'Error: test' },
  ])('tarama kaydı başarısızsa PTY kapanır ve eski talimat korunur ($sonuc)', async ({ sonuc, hata }) => {
    const t = kur();
    const ilk = await t.servis.baslat();
    const kok = join(t.kisiselKok, 'is-arama');
    const eskiTalimat = join(kok, 'tarama', ilk.taramaId, 'TALIMAT.md');
    const eskiIcerik = readFileSync(eskiTalimat, 'utf8');
    t.sahte.durumlar.set(ilk.termId, 'bitti');
    t.o.ayar = { ...ILAN_AYARI, arama: { anahtarKelimeler: ['Yeni ölçüt'] } };
    t.k.kasa.ilan().db.exec(`CREATE TRIGGER tarama_reddet BEFORE INSERT ON ilan_tarama BEGIN SELECT RAISE(${sonuc}); END;`);
    expect(await hataKodu(t.servis.baslat())).toBe(hata);
    expect(t.sahte.kapatilan).toHaveLength(1);
    expect(t.sahte.kapatilan[0]).not.toBe(ilk.termId);
    expect([...t.sahte.durumlar.values()]).toEqual(['bitti', 'bitti']);
    expect(readFileSync(eskiTalimat, 'utf8')).toBe(eskiIcerik);
    expect(existsSync(join(kok, 'TALIMAT.md'))).toBe(false);
  });

  it('listedeki satır ve UTF-8 boyut sınırlarını en son görülenlerden başlayarak uygular', async () => {
    const t = kur();
    const { taramaId } = await t.servis.baslat();
    const azamiMetin = '\u0000'.repeat(200);
    for (let i = 0; i < 205; i++) {
      t.k.depo.ekleVeyaGor({ anahtar: String(i), kaynak: 'kariyer_net', puan: 0, durum: 'yeni', taramaId,
        veri: { baslik: `İlan ${i}`, sirket: null, konum: null, url: `https://kariyer.net/ilan/${i}`, eslesen: [], eksik: [] },
      }, BASLANGIC + i);
    }
    const normal = t.servis.liste();
    expect(normal.ilanlar).toHaveLength(200);
    expect(normal.devami).toBe(true);
    expect(normal.ilanlar.map((i) => i.url.deger)).toEqual(
      Array.from({ length: 200 }, (_, i) => `https://kariyer.net/ilan/${204 - i}`),
    );
    const uzunAdres = `https://kariyer.net/${'a'.repeat(2000)}`;
    for (let i = 0; i < 205; i++) {
      t.k.depo.ekleVeyaGor({ anahtar: String(i), kaynak: 'kariyer_net', puan: 0, durum: 'yeni', taramaId,
        veri: { baslik: azamiMetin, sirket: azamiMetin, konum: azamiMetin, url: `${uzunAdres}${i}`,
          eslesen: Array<string>(20).fill(azamiMetin), eksik: Array<string>(20).fill('ş'.repeat(200)) },
      }, BASLANGIC + i);
    }
    const uzun = IlanListeSonucuSemasi.parse(t.servis.liste());
    const mod = new KayitModu();
    const yanit = cikisaHazirla({ tur: 'yanit', yanit: { id: 'liste', ok: true, result: uzun }, baslangic: mod.anlik() }, mod);
    expect(yanit.ok).toBe(true);
    expect(Buffer.byteLength(satirYap(yanit))).toBeLessThan(512 * 1024);
    expect(uzun.devami).toBe(true);
    expect(uzun.ilanlar[0]?.url.deger).toBe(`${uzunAdres}204`);
    expect(uzun.ilanlar.at(-1)?.sonGorulme).toBe(BASLANGIC + 205 - uzun.ilanlar.length);
    expect(t.servis.liste('basvuruldu')).toEqual({ ilanlar: [], devami: false });
  });

  it('tarama üst dizini bağsa kök dışında yeni klasör oluşturmaz', async () => {
    const t = kur();
    const kok = join(t.kisiselKok, 'is-arama');
    const dis = join(t.k.dizin, 'dis');
    mkdirSync(kok);
    mkdirSync(dis);
    symlinkSync(dis, join(kok, 'tarama'));
    await expect(t.servis.baslat()).rejects.toThrow('Güvenli tarama dizini bulunamadı');
    expect(readdirSync(dis)).toEqual([]);
    expect(t.sahte.baslatilan).toHaveLength(0);
  });

  it('BOM sonrasında bayt sınırına denk gelen yarım satırı içe almaz', async () => {
    const t = kur();
    const { taramaId } = await t.servis.baslat();
    const ilk = ilan('https://kariyer.net/ilan/ilk');
    const yarim = ilan('https://kariyer.net/ilan/yarim').trimEnd();
    const dolgu = ' '.repeat(SONUC_AZAMI_BAYT - Buffer.byteLength(ilk + yarim) - 3);
    writeFileSync(join(t.kisiselKok, 'is-arama', 'tarama', taramaId, 'sonuc.jsonl'), `\uFEFF${ilk}${dolgu}\n${yarim}xxx`);
    await t.servis.tik(t.o.an);
    expect(t.servis.liste().ilanlar.map((i) => i.url.deger)).toEqual(['https://kariyer.net/ilan/ilk']);
  });

  it('tarama kimliği dizini bağla değiştirildiyse dışarıdaki sonucu okumaz', async () => {
    const t = kur();
    const { taramaId } = await t.servis.baslat();
    const dizin = join(t.kisiselKok, 'is-arama', 'tarama', taramaId);
    const dis = join(t.k.dizin, 'dis');
    renameSync(dizin, dis);
    writeFileSync(join(dis, 'sonuc.jsonl'), ilan('https://kariyer.net/ilan/dis'));
    symlinkSync(dis, dizin);
    await t.servis.tik(t.o.an);
    expect(t.servis.liste().ilanlar).toEqual([]);
  });

  it('Chrome oturumu açılmadan önce eski görülenler dosyasını temizler', async () => {
    const t = kur();
    const kok = join(t.kisiselKok, 'is-arama');
    const yol = join(kok, 'gorulenler.txt');
    mkdirSync(kok);
    writeFileSync(yol, 'https://kariyer.net/ilan/eski?jobId=5&email=kisi%40ornek.test\n');
    const baslat = t.sahte.terminal.baslat;
    vi.spyOn(t.sahte.terminal, 'baslat').mockImplementationOnce((p, ic) => {
      expect(readFileSync(yol, 'utf8')).toBe('https://kariyer.net/ilan/eski?jobId=5\n');
      return baslat(p, ic);
    });
    await t.servis.baslat();
  });

  it('kayıt modunda tik sonuç dosyasını okumaz, kasaya ve olaylara yazmaz', async () => {
    const t = kur();
    const { taramaId } = await t.servis.baslat();
    const kok = join(t.kisiselKok, 'is-arama');
    writeFileSync(join(kok, 'tarama', taramaId, 'sonuc.jsonl'), ilan('https://kariyer.net/ilan/1'));
    const kokCoz = vi.spyOn(t.sahte.terminal, 'kokCoz');
    const olayAdedi = t.olaylar.length;
    t.o.kayitModu = true;
    await t.servis.tik(t.o.an);
    expect(kokCoz).not.toHaveBeenCalled();
    expect(t.k.depo.liste()).toEqual([]);
    expect(existsSync(join(kok, 'gorulenler.txt'))).toBe(false);
    expect(t.olaylar).toHaveLength(olayAdedi);
    t.o.kayitModu = false;
    await t.servis.tik(t.o.an);
    expect(t.servis.liste().ilanlar).toHaveLength(1);
  });

  it('başlatma sırası: kayıt modu, kapalı, kilitli kasa, hesap, Chrome', async () => {
    const t = kur();
    t.o.kayitModu = true;
    expect(await hataKodu(t.servis.baslat())).toBe('kayit_modu');
    expect(await hataKodu(t.servis.durum())).toBe('kayit_modu');
    t.o.kayitModu = false;
    t.o.ayar = { etkin: false };
    expect(await hataKodu(t.servis.baslat())).toBe('ilan_kapali');
    expect(await t.servis.durum()).toMatchObject({ etkin: false, vadesiGeldi: false });
    t.o.ayar = ILAN_AYARI;
    t.o.kasaAcik = false;
    expect(await hataKodu(t.servis.baslat())).toBe('kasa_kilitli');
    t.o.kasaAcik = true;
    t.o.hesaplar = [{ id: 'claude-is', saglayici: 'claude', home: 'varsayilan' }];
    expect(await hataKodu(t.servis.baslat())).toBe('chrome_yok');
    t.o.hesaplar = ILAN_HESAPLARI;
    t.o.ayar = { ...ILAN_AYARI, hesap: 'claude-is' };
    expect(await hataKodu(t.servis.baslat())).toBe('chrome_yok');
    t.o.ayar = ILAN_AYARI;
    t.sahte.s.chromeBos = false;
    expect(await hataKodu(t.servis.baslat())).toBe('chrome_mesgul');
    expect(t.sahte.baslatilan).toHaveLength(0);
    expect(existsSync(join(t.kisiselKok, 'is-arama', 'TALIMAT.md'))).toBe(false);
  });

  it('ertele: "sonra" 4 saat, "atla" aralık kadar öteler; işaretle elle durum yazar', async () => {
    const t = kur();
    expect(t.servis.ertele('sonra')).toEqual({ vadesiGeldi: false, sonraki: BASLANGIC + SONRA_ERTELEME_MS });
    t.o.an += SONRA_ERTELEME_MS;
    expect((await t.servis.durum()).vadesiGeldi).toBe(true);
    expect(t.servis.ertele('atla')).toEqual({ vadesiGeldi: false, sonraki: t.o.an + 3 * GUN_MS });
    expect(await hataKodu(() => t.servis.isaretle('a'.repeat(43), 'elendi'))).toBe('bulunamadi');

    const suren = await t.servis.baslat();
    writeFileSync(join(t.kisiselKok, 'is-arama', 'tarama', suren.taramaId, 'sonuc.jsonl'),
      ilanSatiri({ tur: 'ilan', url: 'https://esube.iskur.gov.tr/ilan/5', baslik: 'Destek', aciklama: 'x' }));
    await t.servis.tik(t.o.an);
    const [ilan] = t.servis.liste('yeni').ilanlar;
    if (ilan === undefined) throw new Error('ilan yok');
    expect(t.servis.isaretle(ilan.anahtar, 'basvuruldu')).toEqual({ anahtar: ilan.anahtar, durum: 'basvuruldu' });
    expect(t.servis.liste('basvuruldu').ilanlar[0]?.basvuruAt).toBe(t.o.an);
  });

  it('host yeniden açılınca canlı olmayan yarım tarama kesildi olur; oturum yeniden canlıysa sürer', async () => {
    const t = kur();
    const suren = await t.servis.baslat();
    t.sahte.durumlar.delete(suren.termId);
    const yeni = t.servisKur();
    await yeni.tik(t.o.an);
    expect((await yeni.durum()).suren).toBeNull();
    expect(t.k.kasa.ilan().db.get<{ durum: string }>('SELECT durum FROM ilan_tarama')?.durum).toBe('kesildi');
    t.sahte.durumlar.set(suren.termId, 'canli');
    await yeni.tik(t.o.an);
    expect((await yeni.durum()).suren).toEqual(suren);
  });

  it('vade geçişinde bir kez olay; kapalı ya da kilitliyken tik iş yapmaz', async () => {
    const t = kur();
    t.servis.ertele('atla');
    const once = t.olaylar.length;
    await t.servis.tik(t.o.an);
    expect(t.olaylar).toHaveLength(once);
    t.o.an += 3 * GUN_MS;
    await t.servis.tik(t.o.an);
    await t.servis.tik(t.o.an);
    expect(t.olaylar.slice(once)).toEqual([expect.objectContaining({ type: 'ilan.guncellendi', vadesiGeldi: true })]);
    t.o.kasaAcik = false;
    await expect(t.servis.tik(t.o.an)).resolves.toBeUndefined();
    t.o.kasaAcik = true;
    t.o.ayar = { etkin: false };
    await expect(t.servis.tik(t.o.an)).resolves.toBeUndefined();
    expect(t.olaylar.slice(once)).toHaveLength(1);
  });
});
