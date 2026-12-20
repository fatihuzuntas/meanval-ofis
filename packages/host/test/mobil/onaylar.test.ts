import { afterEach, describe, expect, it } from 'vitest';
import { kimlikUret, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import { TelegramOturumu } from '../../src/telegram/oturum.js';
import { akit, kopruTestKur, PIN, SahteTelefon, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu;
afterEach(() => { t.kopru.baglanti.kapat(); t.db.kapat(); });

type Sonuc = Extract<MacYuk, { tur: 'islem.sonuc' }>;
type Liste = Extract<MacYuk, { tur: 'onay.liste' }>;

async function gonderBekle(tel: SahteTelefon, macX: string, macEd: string, yuk: TelYuk): Promise<Sonuc> {
  t.role.tmEkle(await tel.zarf(yuk, macX, t.zaman.simdi));
  for (let i = 0; i < 300; i++) {
    const s = (await t.yukler(tel, macEd)).find((y): y is Sonuc => y.tur === 'islem.sonuc' && y.islemId === yuk.islemId);
    if (s !== undefined) return s;
    await akit(2);
  }
  throw new Error('sonuç gelmedi');
}

async function sonListe(tel: SahteTelefon, macEd: string, kartSayisi: number): Promise<Liste> {
  for (let i = 0; i < 300; i++) {
    const l = (await t.yukler(tel, macEd)).filter((y): y is Liste => y.tur === 'onay.liste').at(-1);
    if (l !== undefined && l.kartlar.length === kartSayisi) return l;
    await akit(2);
  }
  throw new Error('onay listesi gelmedi');
}

function onayEkle(id: string): void {
  t.db.run(`INSERT INTO approval(id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at)
    VALUES (?, 'kosu-1', NULL, 'dis_eylem', 'git.push', 'main dalına push', '{}', 'bekliyor', 1)`, id);
}

describe('mobil PIN oturumu', () => {
  it('yanlış PIN sayacı Telegram oturumuyla ortak: 5 yanlışta kilit ve Mac bildirimi', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    await t.baglan();
    const telegram = new TelegramOturumu({ db: t.db, pinOzetiOku: () => t.sirlar.degerler.get('ofis.telegram.pin') ?? null, saat: t.zaman.saat });
    for (const kalan of [4, 3]) {
      const s = await gonderBekle(tel, macX, macEd, { tur: 'oturum.ac', islemId: kimlikUret(), pin: '0000' });
      expect(s).toMatchObject({ durum: 'ret', kod: 'pin_yanlis', oturum: { durum: 'kapali' } });
      expect((await t.yukler(tel, macEd)).filter((y) => y.tur === 'oturum.durum').at(-1)).toMatchObject({ kalanDeneme: kalan });
    }
    expect(await telegram.giris('0000')).toEqual({ tur: 'yanlis', kalan: 2 });
    expect(await telegram.giris('0000')).toEqual({ tur: 'yanlis', kalan: 1 });
    const kilit = await gonderBekle(tel, macX, macEd, { tur: 'oturum.ac', islemId: kimlikUret(), pin: '0000' });
    expect(kilit).toMatchObject({ durum: 'ret', kod: 'pin_kilitli', oturum: { durum: 'kilitli' } });
    expect(await telegram.giris(PIN)).toMatchObject({ tur: 'kilitli' });
    expect(t.tg.pinKilidi.denetle).toHaveBeenCalled();
    const yine = await gonderBekle(tel, macX, macEd, { tur: 'oturum.ac', islemId: kimlikUret(), pin: PIN });
    expect(yine.kod).toBe('pin_kilitli');
    // PIN hiçbir röle çerçevesinde düz metin değil.
    expect(t.role.hamlar.join('\n')).not.toContain(`"pin"`);
  });

  it('onay PIN oturumu istemez; jeton tek kullanımlık; Reddet kalkanı çözer', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    onayEkle('onay-1');
    await t.baglan();
    const ilk = await sonListe(tel, macEd, 1);
    const kart = ilk.kartlar[0];
    expect(kart).toMatchObject({ tur: 'kalkan', hedefId: 'onay-1', etki: 'yuksek', baslik: 'Kalkan onayı bekliyor (git.push)' });
    const jeton = kart?.jetonReddet ?? '';
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton, karar: 'onayla' }))
      .toMatchObject({ durum: 'ret', kod: 'jeton_gecersiz' });
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton, karar: 'reddet' }))
      .toMatchObject({ durum: 'tamam' });
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton, karar: 'reddet' }))
      .toMatchObject({ durum: 'ret', kod: 'jeton_gecersiz' });
    expect(t.kalkan.onayCoz).toHaveBeenCalledTimes(1);
    expect(t.kalkan.onayCoz).toHaveBeenCalledWith('onay-1', false);
  });

  it('calistir.iste PIN oturumu istemez, süreç başlatmaz: tek kullanımlık jetonlu kart açar, başlatma yalnız kart onayıyla', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    await t.baglan();
    // PIN oturumu hiç açılmadan: istek ve kart onayı yürür.
    expect(await gonderBekle(tel, macX, macEd, { tur: 'calistir.iste', islemId: kimlikUret(), projeId: 'yok' }))
      .toMatchObject({ kod: 'proje_yok' });
    expect(await gonderBekle(tel, macX, macEd, { tur: 'calistir.iste', islemId: kimlikUret(), projeId: 'kanarya', profilId: 'yok' }))
      .toMatchObject({ durum: 'ret', kod: 'calistir_hatasi' });
    // İstek tek başına hiçbir şey başlatmaz.
    const istek = kimlikUret();
    expect(await gonderBekle(tel, macX, macEd, { tur: 'calistir.iste', islemId: istek, projeId: 'kanarya' }))
      .toMatchObject({ durum: 'tamam', mesaj: 'Onay bekliyor' });
    const ikinci = kimlikUret();
    await gonderBekle(tel, macX, macEd, { tur: 'calistir.iste', islemId: ikinci, projeId: 'kanarya' });
    expect(t.calistir.baslat).not.toHaveBeenCalled();
    const liste = await sonListe(tel, macEd, 2);
    const kart = liste.kartlar.find((k) => k.tur === 'calistir' && k.hedefId === istek);
    expect(kart).toMatchObject({ etki: 'yuksek', baslik: 'ÇALIŞTIR: Kanarya', ayrinti: 'Profil: dev' });
    if (kart?.jetonOnayla === undefined) throw new Error('jeton yok');
    // Kartın jetonuyla onay → masaüstüyle aynı yoldan başlar; aynı jeton ikinci kez yürümez.
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: kart.jetonOnayla, karar: 'onayla' }))
      .toMatchObject({ durum: 'tamam', mesaj: 'Başlatıldı' });
    expect(t.calistir.baslat).toHaveBeenCalledTimes(1);
    expect(t.calistir.baslat).toHaveBeenCalledWith('kanarya', 'dev');
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: kart.jetonOnayla, karar: 'onayla' }))
      .toMatchObject({ durum: 'ret', kod: 'jeton_gecersiz' });
    // Diğer kart Reddet ile kapanır, başlatmaz; süresi dolan istek kartı düşer.
    const diger = (await sonListe(tel, macEd, 1)).kartlar[0];
    expect(diger?.hedefId).toBe(ikinci);
    if (diger === undefined) throw new Error('kart yok');
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: diger.jetonReddet, karar: 'reddet' }))
      .toMatchObject({ durum: 'tamam', mesaj: 'Reddedildi' });
    expect(t.calistir.baslat).toHaveBeenCalledTimes(1);
    await sonListe(tel, macEd, 0);
  });

  it('oturumsuzken ÇALIŞTIR ve kalkan kartları karara açık', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    onayEkle('onay-1');
    await t.baglan();
    const istek = kimlikUret();
    expect(await gonderBekle(tel, macX, macEd, { tur: 'calistir.iste', islemId: istek, projeId: 'kanarya' }))
      .toMatchObject({ durum: 'tamam', mesaj: 'Onay bekliyor' });
    const liste = await sonListe(tel, macEd, 2);
    const kalkan = liste.kartlar.find((k) => k.tur === 'kalkan');
    const calistir = liste.kartlar.find((k) => k.tur === 'calistir' && k.hedefId === istek);
    if (kalkan?.jetonOnayla === undefined || calistir?.jetonOnayla === undefined) throw new Error('jeton yok');
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: 'x'.repeat(20), karar: 'onayla' }))
      .toMatchObject({ durum: 'ret', kod: 'jeton_gecersiz' });
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: kalkan.jetonReddet, karar: 'reddet' }))
      .toMatchObject({ durum: 'tamam' });
    expect(t.kalkan.onayCoz).toHaveBeenCalledTimes(1);
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: calistir.jetonOnayla, karar: 'onayla' }))
      .toMatchObject({ durum: 'tamam', mesaj: 'Başlatıldı' });
    expect(t.calistir.baslat).toHaveBeenCalledWith('kanarya', 'dev');
  });

  it('kayıt modunda yalnız ÇALIŞTIR kartı görünür, gerçek proje adı taşımaz; diğer kartların kararı kapalı', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    await t.baglan();
    onayEkle('onay-1');
    await gonderBekle(tel, macX, macEd, { tur: 'oturum.ac', islemId: kimlikUret(), pin: PIN });
    const kalkanJeton = (await sonListe(tel, macEd, 1)).kartlar[0]?.jetonReddet;
    if (kalkanJeton === undefined) throw new Error('jeton yok');
    t.mod.ayarla(true);
    const projeId = (await t.yukler(tel, macEd)).filter((y) => y.tur === 'proje.liste').at(-1);
    const sunulan = projeId?.tur === 'proje.liste' ? projeId.projeler[0]?.id : undefined;
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: kalkanJeton, karar: 'reddet' }))
      .toMatchObject({ kod: 'kayit_modu' });
    const istek = kimlikUret();
    await gonderBekle(tel, macX, macEd, { tur: 'calistir.iste', islemId: istek, projeId: sunulan ?? 'kanarya' });
    const liste = await sonListe(tel, macEd, 1);
    expect(liste.kartlar[0]).toMatchObject({ tur: 'calistir', hedefId: istek });
    expect(JSON.stringify(liste)).not.toContain('Kanarya');
    const jeton = liste.kartlar[0]?.jetonOnayla;
    if (jeton === undefined) throw new Error('jeton yok');
    expect(await gonderBekle(tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton, karar: 'onayla' }))
      .toMatchObject({ durum: 'tamam' });
    expect(t.calistir.baslat).toHaveBeenCalledWith('kanarya', 'dev');
  });

  it('calistir onayı çevrimdışı yürümez; istek 10 dk sonra düşer', async () => {
    t = kopruTestKur();
    const { macEd, macX, tel } = await t.hazirla();
    await t.baglan();
    await gonderBekle(tel, macX, macEd, { tur: 'oturum.ac', islemId: kimlikUret(), pin: PIN });
    const istek = kimlikUret();
    await gonderBekle(tel, macX, macEd, { tur: 'calistir.iste', islemId: istek, projeId: 'kanarya' });
    const jeton = (await sonListe(tel, macEd, 1)).kartlar[0]?.jetonOnayla;
    if (jeton === undefined) throw new Error('jeton yok');
    // Kuyruğa çevrimdışı düşen onay (köprü canlı olmadan önce üretilmiş).
    const onay: TelYuk = { tur: 'onay.karar', islemId: kimlikUret(), jeton, karar: 'onayla' };
    const zarf = await tel.zarf(onay, macX, t.zaman.simdi - 1);
    t.zaman.simdi += 1000;
    t.role.kapat(1006);
    await akit(5);
    t.role.tmEkle(zarf, false);
    await t.zaman.ilerle(1000);
    for (let i = 0; i < 300 && t.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    await t.kopru.bekle();
    for (let i = 0; i < 300 && t.role.kuyrukTm.length > 0; i++) await akit(2);
    await t.kopru.bekle();
    const s = (await t.yukler(tel, macEd)).filter((y): y is Sonuc => y.tur === 'islem.sonuc' && y.islemId === onay.islemId);
    expect(s[0]).toMatchObject({ durum: 'ret', kod: 'cevrimdisi_onay_yok' });
    expect(t.calistir.baslat).not.toHaveBeenCalled();
    t.zaman.simdi += 11 * 60_000;
    await gonderBekle(tel, macX, macEd, { tur: 'oturum.ac', islemId: kimlikUret(), pin: PIN });
    await sonListe(tel, macEd, 0);
  });
});
