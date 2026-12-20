import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { KayitModuSonucuSemasi, OlayCercevesiSemasi, sirKaydet, SinifliAlanSemasi, YanitSemasi, type KayitliOlay } from '@ofis/contracts';
import { cikisaHazirla, SUZGEC_HATASI } from '../src/cikis/cikis.js';
import { KayitModu, type ModAnligi, type ModDeposu } from '../src/cikis/kayitModu.js';
import { IpcSunucusu, PROTOKOL_SURUMU } from '../src/ipc/sunucu.js';
import { idIle, Istemci } from './yardimci/istemci.js';
import { tm } from './yardimci/testMetotlari.js';

// Geç yanıt veren `test.gec` ve modu çeviren `test.modAyarla` yer tutucuları (gerçek sözleşmelerden bağımsız).
vi.mock('@ofis/contracts', async (asil) =>
  (await import('./yardimci/testMetotlari.js')).contractsGenislet(await asil()));

const TOKEN = 'ef'.repeat(32);
const SIR = 'kanarya-sir-7f3a9c2e5b';
const SOZLUK = { Selvi: 'Proje-A' };
sirKaydet(SIR);

describe('cikisaHazirla (birim)', () => {
  const govde = {
    id: 'r1',
    ok: true as const,
    result: { ad: 'Selvi paneli', ilac: { sinif: 'saglik', deger: 'kanarya-ilac' }, not: `anahtar ${SIR}` },
  };

  it('mod kapalıyken: modRev eklenir, sırlar redakte edilir, ad korunur', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    const y = cikisaHazirla({ tur: 'yanit', yanit: govde, baslangic: mod.anlik() }, mod);
    expect(YanitSemasi.parse(y).modRev).toBe(0);
    const metin = JSON.stringify(y);
    expect(metin).toContain('Selvi');
    expect(metin).not.toContain(SIR);
  });

  it('mod açıkken: sunum uygulanır (takma ad, kişisel alan gizli), modRev yeni revizyon', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    mod.ayarla(true);
    const y = cikisaHazirla({ tur: 'yanit', yanit: govde, baslangic: mod.anlik() }, mod);
    const metin = JSON.stringify(y);
    expect(y.modRev).toBe(1);
    expect(metin).toContain('Proje-A');
    expect(metin).not.toContain('Selvi');
    expect(metin).not.toContain('kanarya-ilac');
    expect(metin).not.toContain(SIR);
  });

  it('istek kapalı modda başlayıp mod açıldıktan sonra biterse: eski modRev + süzülmüş gövde', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    const baslangic = mod.anlik();
    mod.ayarla(true);
    const y = cikisaHazirla({ tur: 'yanit', yanit: govde, baslangic }, mod);
    expect(y.modRev).toBe(0);
    expect(JSON.stringify(y)).not.toContain('kanarya-ilac');
    expect(JSON.stringify(y)).not.toContain('Selvi');
  });

  it('sözlük okunamazsa fail-closed: içeriksiz hata yanıtı', () => {
    const mod = new KayitModu({
      takmaAdlar: () => {
        throw new Error('config yok');
      },
    });
    mod.ayarla(true);
    const y = cikisaHazirla({ tur: 'yanit', yanit: govde, baslangic: mod.anlik() }, mod);
    expect(y).toEqual({ id: 'r1', ok: false, hata: { kod: 'ic_hata', mesaj: 'Çıkış süzgeci başarısız' }, modRev: 1 });
  });

  it('olay çerçevesi: yapısal alanlar korunur, metin süzülür, güncel modRev', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    mod.ayarla(true);
    const olay = {
      id: 5, type: 'text' as const, provider: 'demo' as const, accountId: 'h', runId: 'r', seq: 0, ts: 1,
      text: `Selvi deposu ${SIR}`,
    };
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a1', olay }, mod);
    expect(OlayCercevesiSemasi.parse(c)).toMatchObject({ tur: 'olay', abonelikId: 'a1', modRev: 1, olay: { id: 5, type: 'text' } });
    expect(JSON.stringify(c)).not.toContain('Selvi');
    expect(JSON.stringify(c)).not.toContain(SIR);
  });
});

describe('çıkış hattı soket üzerinden', () => {
  let dizin: string;
  let sunucu: IpcSunucusu;
  let soketYolu: string;
  let birak: () => void = () => undefined;
  const istemciler: Istemci[] = [];

  beforeEach(async () => {
    dizin = await mkdtemp(join(tmpdir(), 'oc-'));
    soketYolu = join(dizin, 'host.sock');
    sunucu = new IpcSunucusu({
      soketYolu,
      token: TOKEN,
      hostVersion: '1',
      kayitModu: new KayitModu({ takmaAdlar: () => SOZLUK }),
    });
    const bekleme = new Promise<void>((coz) => {
      birak = coz;
    });
    sunucu.metotKaydet(
      tm('test.gec'),
      async () => {
        await bekleme;
        return { proje: 'Selvi', ilac: { sinif: 'saglik', deger: 'kanarya-ilac' } };
      },
      { sonuc: { sema: z.strictObject({ proje: z.string(), ilac: SinifliAlanSemasi }), adIcermez: false } },
    );
    sunucu.metotKaydet(
      tm('test.tutar'),
      async () => {
        await bekleme;
        return { tutarKurus: 4_242_424 };
      },
      { sonuc: { sema: z.strictObject({ tutarKurus: z.int() }), adIcermez: true, modGecisindeRet: true } },
    );
    sunucu.metotKaydet(
      tm('test.modAyarla'),
      (p) => {
        const durum = sunucu.kayitModu.ayarla((p as { acik: boolean }).acik);
        return { acik: durum.acik, modRev: durum.rev };
      },
      { modGecisi: true, sonuc: { sema: KayitModuSonucuSemasi, adIcermez: true } },
    );
    await sunucu.dinle();
  });

  afterEach(async () => {
    for (const i of istemciler.splice(0)) i.soket.destroy();
    await sunucu.kapat();
    await rm(dizin, { recursive: true, force: true });
  });

  async function baglan(): Promise<Istemci> {
    const i = await Istemci.ac(soketYolu);
    istemciler.push(i);
    i.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
    await i.bekle(1);
    return i;
  }

  it('geç yanıt eski modRev taşır ve mod açıldığı için içeriksiz reddedilir (bulgu 3)', async () => {
    const i = await baglan();
    i.gonder({ v: 1, id: 'gec', method: 'test.gec', params: {} });
    i.gonder({ v: 1, id: 'mod', method: 'test.modAyarla', params: { acik: true } });
    const mod = YanitSemasi.parse(await i.bul(idIle('mod')));
    expect(mod).toMatchObject({ ok: true, result: { modRev: 1 } });
    // Bulgu ipc/sunucu.ts:253 — modu değiştiren yanıtın zarfı geçiş sonrası revizyonu taşır.
    expect(mod.modRev).toBe(1);
    birak();
    const gec = YanitSemasi.parse(await i.bul(idIle('gec')));
    expect(gec.modRev).toBe(0);
    // Kapalı mod görünümü sokete çıkmaz: içerik yerine sabit kayıt modu hatası.
    expect(gec).toEqual({ id: 'gec', ok: false, hata: { kod: 'kayit_modu', mesaj: 'Kayıt modu değişti' }, modRev: 0 });
    expect(JSON.stringify(gec)).not.toContain('kanarya-ilac');
    expect(JSON.stringify(gec)).not.toContain('Selvi');
    // Sonraki istek yeni revizyonu taşır.
    i.gonder({ v: 1, id: 'yeni', method: 'test.gec', params: {} });
    expect(YanitSemasi.parse(await i.bul(idIle('yeni'))).modRev).toBe(1);
  });

  it('adIcermez ama tutar taşıyan sonuç (modGecisindeRet) mod geçişinde de reddedilir', async () => {
    const i = await baglan();
    i.gonder({ v: 1, id: 'tutar', method: 'test.tutar', params: {} });
    i.gonder({ v: 1, id: 'mod', method: 'test.modAyarla', params: { acik: true } });
    await i.bul(idIle('mod'));
    birak();
    const gec = YanitSemasi.parse(await i.bul(idIle('tutar')));
    expect(gec).toEqual({ id: 'tutar', ok: false, hata: { kod: 'kayit_modu', mesaj: 'Kayıt modu değişti' }, modRev: 0 });
    expect(JSON.stringify(gec)).not.toContain('4242424');
  });
});

const kosuOlayi = { id: 7, provider: 'demo', accountId: 'h', runId: 'kosu-1', seq: 2, ts: 1 } as const;

function acikMod(sozluk: boolean = true): KayitModu {
  const mod = new KayitModu(sozluk ? { takmaAdlar: () => SOZLUK } : {});
  mod.ayarla(true);
  return mod;
}

describe('çıkış hattı — 2. tur bulguları', () => {
  // Bulgu cikis/cikis.ts:61 — ofis olayında `status` ham kaynaktan geri kopyalanmaz.
  it('ofis olayının status alanı kayıt modunda süzülür (sınıflı nesne ve ad ham haliyle dönmez)', () => {
    const mod = acikMod();
    const sinifli = { id: 3, type: 'now.updated', ts: 1, status: { sinif: 'saglik', deger: 'kanarya-ilac-16' } } as KayitliOlay;
    const adli = { id: 4, type: 'now.updated', ts: 1, status: 'Selvi yayında' } as KayitliOlay;
    const c1 = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: sinifli }, mod);
    const c2 = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: adli }, mod);
    expect(JSON.stringify(c1)).not.toContain('kanarya-ilac-16');
    expect(c2?.olay).toMatchObject({ id: 4, type: 'now.updated', status: 'Proje-A yayında' });
  });

  // Bulgu cikis/cikis.ts:70 — kayıt modunda rapor, araç adı/özeti ve metin gövdeleri gitmez (plan §8.5).
  it('kayıt modunda koşu gövdeleri boşaltılır; tür, durum ve imleç kalır', () => {
    const olaylar = [
      { ...kosuOlayi, type: 'done', rapor: 'gizli-rapor-govdesi' },
      { ...kosuOlayi, type: 'tool_use', phase: 'start', kind: 'read', ad: 'gizli/dosya.ts', ozet: 'gizli-komut' },
      { ...kosuOlayi, type: 'text', text: 'gizli-metin' },
      { ...kosuOlayi, type: 'waiting_permission', reqId: 'q1', tur: 'git.push', ozet: 'gizli-onay' },
      { ...kosuOlayi, type: 'tool_use', phase: 'start', kind: 'subagent', ad: 'gizli-akis', ozet: 'gizli-ozet', akisAdi: 'gizli-akis', ustAraId: 'tu-1' },
      { ...kosuOlayi, type: 'bilgi', tur: 'ilerleme', araId: 'g-1', metin: 'gizli-ilerleme · son: Bash' },
    ] as KayitliOlay[];
    const kapali = new KayitModu({ takmaAdlar: () => SOZLUK });
    for (const olay of olaylar) {
      const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, acikMod());
      expect(c, olay.type).not.toBeNull();
      expect(JSON.stringify(c), olay.type).not.toMatch(/gizli/);
      expect(c?.olay).toMatchObject({ id: 7, type: olay.type, runId: 'kosu-1', seq: 2 });
      expect(JSON.stringify(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, kapali))).toMatch(/gizli/);
    }
    const arac = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: olaylar[1] as KayitliOlay }, acikMod());
    expect(arac?.olay).toMatchObject({ phase: 'start', kind: 'read', ad: '', ozet: '' });
    const akis = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: olaylar[4] as KayitliOlay }, acikMod());
    expect(akis?.olay).toMatchObject({ ad: '', ozet: '', akisAdi: '', ustAraId: 'tu-1' });
    const ilerleme = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: olaylar[5] as KayitliOlay }, acikMod());
    expect(ilerleme?.olay).toMatchObject({ tur: 'ilerleme', araId: 'g-1', metin: '' });
  });

  it('koşu kimlikleri korunur (sessionId dahil) ama değer düzeyinde redakte edilir', () => {
    const olay = { ...kosuOlayi, type: 'started', sessionId: 'sess-550e8400' } as KayitliOlay;
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, new KayitModu({ takmaAdlar: () => SOZLUK }));
    expect(c?.olay).toMatchObject({ sessionId: 'sess-550e8400', runId: 'kosu-1' });
    const sirli = { ...kosuOlayi, type: 'started', runId: `r-${SIR}` } as KayitliOlay;
    expect(JSON.stringify(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: sirli }, acikMod()))).not.toContain(SIR);
  });

  // Bulgu main.ts:60 — sözlük yüklenmeden ad içerebilen çıkış verilmez (fail-closed).
  it('sözlük yokken mod açık: adlı yanıt ve çerçeve verilmez; adIcermez sonuç çıkar', () => {
    const mod = acikMod(false);
    const adli = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result: { ad: 'Selvi' } }, baslangic: mod.anlik() }, mod);
    expect(adli).toEqual({ id: 'r', ok: false, hata: { ...SUZGEC_HATASI }, modRev: 1 });
    const adsiz = cikisaHazirla(
      { tur: 'yanit', yanit: { id: 'm', ok: true, result: { acik: true, modRev: 1 } }, baslangic: mod.anlik(), adIcermez: true },
      mod,
    );
    expect(adsiz).toEqual({ id: 'm', ok: true, result: { acik: true, modRev: 1 }, modRev: 1 });
    const olay = { id: 1, type: 'proje.durum', ts: 1, ad: 'Selvi' } as KayitliOlay;
    expect(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, mod)).toBeNull();
    // Mod kapalıyken sözlük gerekmez.
    const kapali = new KayitModu();
    expect(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, kapali)?.olay).toMatchObject({ ad: 'Selvi' });
  });

  // F5 eki: `telegram.komut` profil kimliği kayıt modunda olayla sızmaz (liste sunumu da 'gizli' yapar).
  it('telegram.komut olayında profilId ve istekId kayıt modunda düşer; proje sahne takma adını alır', () => {
    const olay = {
      id: 9, type: 'telegram.komut', ts: 1, komut: 'calistir', istekId: '0b9c6d2e-1111-4a4a-8888-123456789abc',
      projeId: 'Selvi', profilId: 'kanarya-profil-7f3a', neden: 'dis_eylem', durum: 'masaustu_karti',
    } as unknown as KayitliOlay;
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, acikMod());
    expect(c?.olay).toEqual({ id: 9, type: 'telegram.komut', ts: 1, projeId: 'Proje-A', durum: 'masaustu_karti' });
    expect(JSON.stringify(c)).not.toMatch(/kanarya-profil|Selvi/);
    expect(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, new KayitModu({ takmaAdlar: () => SOZLUK }))?.olay)
      .toMatchObject({ profilId: 'kanarya-profil-7f3a' });
  });
});

describe('kayıt modu kalıcılığı (v4 §28.4)', () => {
  function bellekDepo(baslangic: ModAnligi | null = null): ModDeposu & { kayit: ModAnligi | null; bozuk: boolean } {
    return {
      kayit: baslangic,
      bozuk: false,
      oku() {
        if (this.bozuk) throw new Error('okunamadı');
        return this.kayit;
      },
      yaz(d) {
        if (this.bozuk) throw new Error('yazılamadı');
        this.kayit = d;
      },
    };
  }

  it('depoda acik=1 olsa da yeni örnek kapalı ve ileri revizyonda açılır (K1)', () => {
    const depo = bellekDepo({ rev: 1, acik: true });
    const mod = new KayitModu({ depo });
    expect(mod.anlik()).toEqual({ rev: 2, acik: false });
    expect(depo.kayit).toEqual({ rev: 2, acik: false });
  });

  it('kayıt okunamazsa mod kapalı ve revizyon 0 ile başlar (K1)', () => {
    const depo = bellekDepo({ rev: 4, acik: true });
    depo.bozuk = true;
    const mod = new KayitModu({ depo });
    expect(mod.anlik()).toEqual({ rev: 0, acik: false });
  });
});
