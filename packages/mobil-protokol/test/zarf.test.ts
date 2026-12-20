import { describe, expect, it } from 'vitest';
import {
  b64d, b64e, baytBirlestir, BellekTekrarDeposu, ed25519Imzala, kanonik, utf8, zarfBasligi, birlesimAnahtari, kimlikUret, ProtokolHatasi, tekrarKaydet, ucAnahtariUret,
  zarfAc, zarfBitisi, zarfImzaDogrula, zarfOlustur, ZarfSemasi, type MacYuk, type TelYuk, type UcAnahtari, type Zarf,
} from '../src/index.js';

const SIMDI = 1_800_000_000_000;
type Uc = { x: UcAnahtari; e: UcAnahtari };
const ucUret = async (): Promise<Uc> => ({ x: await ucAnahtariUret('X25519'), e: await ucAnahtariUret('Ed25519') });
const [mac, tel, yabanci] = await Promise.all([ucUret(), ucUret(), ucUret()]);
const CIHAZ = kimlikUret();

const isYuku = (): TelYuk => ({ tur: 'is.gonder', islemId: kimlikUret(), metin: '  README düzelt  ', projeId: 'selvi', kaynak: 'elle' });

async function telZarfi(ek: Partial<Parameters<typeof zarfOlustur>[0]> = {}): Promise<Zarf> {
  return zarfOlustur({
    yon: 'tm', gonderen: CIHAZ, alici: 'mac', sira: 1, zaman: SIMDI, bitis: SIMDI + 3_600_000,
    birlesim: null, canli: false, yuk: isYuku(), gonderenEd: tel.e.gizli, aliciX: mac.x.acik, ...ek,
  });
}

const macAc = (zarf: unknown, ek: Partial<Parameters<typeof zarfAc>[1]> = {}) =>
  zarfAc(zarf, { aliciXGizli: mac.x.gizli, aliciXAcik: mac.x.acik, gonderenEdAcik: tel.e.acik, simdi: SIMDI, ...ek });

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'yok';
  } catch (e) {
    return e instanceof ProtokolHatasi ? e.kod : `baska: ${String(e)}`;
  }
}

describe('zarf gidiş-dönüş', () => {
  it('tel→mac zarfı oluşturur, röle imzayı doğrular, Mac açar', async () => {
    const zarf = await telZarfi();
    expect(ZarfSemasi.safeParse(zarf).success).toBe(true);
    expect(await zarfImzaDogrula(zarf, tel.e.acik)).toBe(true);
    expect(await zarfImzaDogrula(zarf, yabanci.e.acik)).toBe(false);
    const acik = await macAc(zarf);
    expect(acik.yuk).toMatchObject({ tur: 'is.gonder', metin: 'README düzelt' });
    expect(acik.baslik.id).toBe(zarf.id);
    expect(acik.tekrar).toBeNull();
    // Şifreli metin yükü açık metin olarak taşımaz.
    expect(new TextDecoder().decode(b64d(zarf.sifreli))).not.toContain('README');
  });

  it('mac→tel durum zarfı birleştirme anahtarıyla', async () => {
    const birlesim = await birlesimAnahtari(mac.x.gizli, tel.x.acik, 'bugun');
    expect(birlesim).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await birlesimAnahtari(mac.x.gizli, tel.x.acik, 'bugun')).toBe(birlesim);
    // Ortak sır iki taraftan aynı; başka cihaz ya da başka ham anahtar farklı.
    expect(await birlesimAnahtari(tel.x.gizli, mac.x.acik, 'bugun')).toBe(birlesim);
    expect(await birlesimAnahtari(mac.x.gizli, yabanci.x.acik, 'bugun')).not.toBe(birlesim);
    expect(await birlesimAnahtari(mac.x.gizli, tel.x.acik, 'proje')).not.toBe(birlesim);
    const yuk: MacYuk = { tur: 'kayit.modu', modRev: 3, acik: false };
    const zarf = await zarfOlustur({
      yon: 'mt', gonderen: 'mac', alici: CIHAZ, sira: 7, zaman: SIMDI, bitis: SIMDI + 60_000,
      birlesim, canli: false, yuk, gonderenEd: mac.e.gizli, aliciX: tel.x.acik,
    });
    const acik = await zarfAc(zarf, { aliciXGizli: tel.x.gizli, aliciXAcik: tel.x.acik, gonderenEdAcik: mac.e.acik, simdi: SIMDI });
    expect(acik.yuk).toEqual(yuk);
  });
});

describe('zarf redleri', () => {
  it('bozuk imza', async () => {
    const zarf = await telZarfi();
    const imza = b64d(zarf.imza);
    imza[0] = (imza[0] ?? 0) ^ 1;
    expect(await hataKodu(macAc({ ...zarf, imza: b64e(imza) }))).toBe('imza_gecersiz');
  });

  it('başlık değişirse (AAD/imza) reddedilir', async () => {
    const zarf = await telZarfi();
    expect(await hataKodu(macAc({ ...zarf, sira: 2 }))).toBe('imza_gecersiz');
  });

  it('nonce ya da AAD değişirse imza yeniden atılsa bile çözülmez', async () => {
    const zarf = await telZarfi();
    const nonce = b64d(zarf.nonce);
    nonce[0] = (nonce[0] ?? 0) ^ 1;
    const bozuk = { ...zarf, nonce: b64e(nonce) };
    expect(await hataKodu(macAc(bozuk))).toBe('imza_gecersiz');
    const yeniden = async (z: Zarf): Promise<Zarf> => {
      const mesaj = baytBirlestir(utf8(kanonik(zarfBasligi(z))), new Uint8Array([0]), b64d(z.sifreli));
      return { ...z, imza: b64e(await ed25519Imzala(tel.e.gizli, mesaj)) };
    };
    expect(await hataKodu(macAc(await yeniden(bozuk)))).toBe('cozulemedi');
    expect(await hataKodu(macAc(await yeniden({ ...zarf, sira: 9 })))).toBe('cozulemedi');
    // Saldırganın kendi imzası: gönderen anahtarı yabancı olduğundan imza denetimi düşer.
    const sahte = await zarfOlustur({
      yon: 'tm', gonderen: CIHAZ, alici: 'mac', sira: 1, zaman: SIMDI, bitis: SIMDI + 1000,
      birlesim: null, canli: false, yuk: isYuku(), gonderenEd: yabanci.e.gizli, aliciX: mac.x.acik,
    });
    expect(await hataKodu(macAc(sahte))).toBe('imza_gecersiz');
  });

  it('yanlış alıcı anahtarı çözemez', async () => {
    const zarf = await telZarfi();
    expect(await hataKodu(macAc(zarf, { aliciXGizli: yabanci.x.gizli, aliciXAcik: yabanci.x.acik }))).toBe('cozulemedi');
    expect(await hataKodu(macAc(zarf, { aliciXAcik: yabanci.x.acik }))).toBe('cozulemedi');
  });

  it('zaman dışı ve TTL aşımı', async () => {
    const zarf = await telZarfi();
    expect(await hataKodu(macAc(zarf, { simdi: SIMDI + 3_600_000 }))).toBe('zaman_disi');
    expect(await hataKodu(macAc(zarf, { simdi: SIMDI - 400_000 }))).toBe('zaman_disi');
    const uzun = await telZarfi({ bitis: SIMDI + 8 * 86_400_000 });
    expect(await hataKodu(macAc(uzun))).toBe('ttl_asimi');
  });

  it('başlık sınıf taşımaz; anlık yük zarf geçerliyken bile 10 dk sonra işlemKimliğiyle reddedilir', async () => {
    const islemId = kimlikUret();
    const zarf = await telZarfi({ bitis: zarfBitisi('tm', SIMDI), yuk: { tur: 'oturum.kapat', islemId } });
    expect(Object.keys(zarfBasligi(zarf))).not.toContain('sinif');
    expect((await macAc(zarf, { simdi: SIMDI + 9 * 60_000 })).yuk.tur).toBe('oturum.kapat');
    const hata = await macAc(zarf, { simdi: SIMDI + 10 * 60_000 }).catch((e: unknown) => e);
    expect(hata).toBeInstanceOf(ProtokolHatasi);
    expect(hata).toMatchObject({ kod: 'zaman_disi', islemId });
    // is yükü yapılandırılmış sınırla.
    const is = await telZarfi({ bitis: zarfBitisi('tm', SIMDI) });
    expect(await hataKodu(macAc(is, { simdi: SIMDI + 25 * 3_600_000, ttlSiniri: { is: 24 * 3_600_000 } }))).toBe('zaman_disi');
    expect((await macAc(is, { simdi: SIMDI + 25 * 3_600_000 })).yuk.tur).toBe('is.gonder');
  });

  it('tüm tel yük türleri aynı başlık biçimi ve aynı bitişle', async () => {
    const yukler: TelYuk[] = [
      isYuku(),
      { tur: 'oturum.kapat', islemId: kimlikUret() },
      { tur: 'not.tamamla', islemId: kimlikUret(), notId: 'n1', revizyon: 1 },
      { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['bugun'] },
    ];
    const basliklar = await Promise.all(yukler.map(async (yuk) => {
      const b = zarfBasligi(await telZarfi({ yuk, bitis: zarfBitisi('tm', SIMDI) }));
      return { yon: b.yon, gonderen: b.gonderen, alici: b.alici, sira: b.sira, zaman: b.zaman, bitis: b.bitis, birlesim: b.birlesim, canli: b.canli };
    }));
    expect(Object.keys(zarfBasligi(await telZarfi())).sort()).toEqual(
      ['alici', 'birlesim', 'bitis', 'canli', 'epk', 'gonderen', 'id', 'nonce', 'sira', 'v', 'yon', 'zaman'],
    );
    for (const b of basliklar) expect(b).toEqual(basliklar[0]);
  });

  it('yön tutarsızlığı, canlı/birleşim kuralları şemada reddedilir', async () => {
    expect(await hataKodu(telZarfi({ alici: CIHAZ }))).toBe('gecersiz_sema');
    expect(await hataKodu(telZarfi({ gonderen: 'mac' }))).toBe('gecersiz_sema');
    expect(await hataKodu(telZarfi({ canli: true }))).toBe('gecersiz_sema');
    expect(await hataKodu(telZarfi({ birlesim: 'abcdefgh' }))).toBe('gecersiz_sema');
    const zarf = await telZarfi();
    expect(ZarfSemasi.safeParse({ ...zarf, yon: 'mt' }).success).toBe(false);
    expect(ZarfSemasi.safeParse({ ...zarf, fazla: 1 }).success).toBe(false);
  });

  it('yük şeması: yön uyuşmazlığı', async () => {
    const macYuku: MacYuk = { tur: 'kayit.modu', modRev: 0, acik: true };
    expect(await hataKodu(telZarfi({ yuk: macYuku }))).toBe('gecersiz_yuk');
  });

  it('boyut sınırı', async () => {
    const zarf = await telZarfi();
    expect(await hataKodu(macAc(zarf, { enBuyuk: 200 }))).toBe('cok_buyuk');
  });
});

describe('tekrar koruması', () => {
  it('aynı id ayni, aynı (gonderen,sira) farklı id tekrar', async () => {
    const depo = new BellekTekrarDeposu();
    const zarf = await telZarfi({ sira: 5 });
    const ilk = await macAc(zarf, { tekrarDeposu: depo });
    expect(ilk.tekrar).toBe('yeni');
    await tekrarKaydet(depo, ilk.baslik);
    expect((await macAc(zarf, { tekrarDeposu: depo })).tekrar).toBe('ayni');
    const ikinci = await telZarfi({ sira: 5 });
    expect(await hataKodu(macAc(ikinci, { tekrarDeposu: depo }))).toBe('tekrar');
    // Sıra boşluğu ve sırasızlık serbest.
    expect((await macAc(await telZarfi({ sira: 3 }), { tekrarDeposu: depo })).tekrar).toBe('yeni');
  });

  it('bitis + 1 gün sonra temizlenir', () => {
    const depo = new BellekTekrarDeposu();
    depo.kaydet('a'.repeat(22), CIHAZ, 1, 100);
    depo.temizle(100);
    expect(depo.gorulduMu('a'.repeat(22))).toBe(true);
    depo.temizle(101);
    expect(depo.gorulduMu('a'.repeat(22))).toBe(false);
    expect(depo.siraVarMi(CIHAZ, 1)).toBeNull();
  });
});
