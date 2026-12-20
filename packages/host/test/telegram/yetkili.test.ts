// K3 PIN oturumlu tam yetki: /giris, /cikis, serbest metin → GM, beyaz listesiz /calistir.
// Sahte oturum kapısı, sahte GM ve ÇALIŞTIR; ağ yok. Oturumsuz yol eskisiyle aynı kalır.
import { OfisYamlSemasi, type GmSonucu, type Olay } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { CalistirServisi } from '../../src/calistir/servis.js';
import { CalistirHatasi } from '../../src/calistir/yonetici.js';
import { saatMetni } from '../../src/telegram/durumSablonu.js';
import type { TelegramInlineKeyboardMarkup, TelegramMesaj } from '../../src/telegram/istemci.js';
import { TelegramKomutIsleyici, type UzaktanCalistirSonucu } from '../../src/telegram/komut.js';
import {
  yetkiliAyristir, yetkiliKomutlarKur, type GirisSonucu, type OturumKapisi, type YetkiliServisler,
} from '../../src/telegram/yetkili.js';

const CHAT = 1001;
const SIMDI = 1_800_000_000_000;
const SN = Math.floor(SIMDI / 1000);
const PIN = '482915';
const GOREV = '0f8e2c1a-1111-4222-8333-944455556666';

function mesaj(metin: string, ek: Partial<TelegramMesaj> & { fromId?: number; isBot?: boolean } = {}): TelegramMesaj {
  const { fromId, isBot, ...kalan } = ek;
  return {
    message_id: 70, chat: { id: CHAT, type: 'private' }, date: SN, text: metin,
    from: { id: fromId ?? CHAT, ...(isBot ? { is_bot: true } : {}) }, ...kalan,
  };
}

const veri = OfisYamlSemasi.parse({
  surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
  projeler: {
    web: { kurum: 'meanval', yol: '/sahte/web' }, api: { kurum: 'meanval', yol: '/sahte/api' },
    cok: { kurum: 'meanval', yol: '/sahte/cok' },
  },
  telegram: { etkin: true, gelenKomutlar: true, uzaktanCalistir: { web: 'dev' } },
});

function sahteOturum() {
  const o = {
    acik: false,
    sonuc: { tur: 'acildi', bitis: SIMDI + 3_600_000 } as GirisSonucu,
    girisler: [] as string[],
    dokunmalar: 0,
    cikislar: 0,
    giris: vi.fn(async (pin: string): Promise<GirisSonucu> => {
      o.girisler.push(pin);
      if (o.sonuc.tur === 'acildi') o.acik = true;
      return o.sonuc;
    }),
    cikis: () => { o.cikislar++; o.acik = false; },
    acikMi: (dokun?: boolean) => { if (o.acik && dokun !== false) o.dokunmalar++; return o.acik; },
    durum: () => ({ durum: o.acik ? 'acik' as const : 'kapali' as const, bitis: o.acik ? SIMDI + 3_600_000 : null }),
  };
  return o;
}

const DUGME: TelegramInlineKeyboardMarkup = { inline_keyboard: [[{ text: 'Onayla', callback_data: 'j1' }, { text: 'Reddet', callback_data: 'j2' }]] };

function gorevSonucu(durum: 'suruyor' | 'plan_bekliyor'): GmSonucu {
  return {
    tur: 'gorev', gorevId: GOREV, kaynak: 'router', durum, ozet: 'Siteyi güncelle', routerCagrisi: 1,
    adimlar: [{ idx: 0, calisanId: 'web-sorumlusu', projeId: 'web', saglayici: 'claude', yetenek: null, kosuId: null, sira: 1, durum: 'bekliyor' }],
  };
}

function kur(ek: { bagli?: boolean; profiller?: string[]; silinemez?: boolean } = {}) {
  const oturum = sahteOturum();
  let gm: GmSonucu = gorevSonucu('suruyor');
  const planla = vi.fn<(p: { prompt: string }) => Promise<GmSonucu>>(async () => gm);
  const profiller = vi.fn(async (projeId: string) =>
    ({ projeId, profiller: (ek.profiller ?? ['dev']).map(id => ({ id })) }) as unknown as Awaited<ReturnType<CalistirServisi['profiller']>>);
  const baslat = vi.fn<CalistirServisi['baslat']>(async () => ({}) as never);
  const kartlar = {
    planDugmeleri: vi.fn(() => DUGME), gorevIzle: vi.fn(), sifirla: vi.fn(), bekleyenleriGonder: vi.fn(async () => undefined),
  };
  const durum = { kayit: false };
  const olaylar: Olay[] = [];
  const loglar: string[] = [];
  const servisler: YetkiliServisler = { oturum: oturum as OturumKapisi, gm: { planla }, calistir: { profiller, baslat } };
  const y = yetkiliKomutlarKur({
    bag: () => (ek.bagli === false ? null : servisler), etkin: () => veri, kayitModuAcik: () => durum.kayit,
    olayYaz: (o) => { olaylar.push(o); }, kartlar, durumMetni: () => 'GENIS DURUM', log: (s) => loglar.push(s), saat: () => SIMDI,
  });
  const eskiCalistir = vi.fn(async (): Promise<UzaktanCalistirSonucu> => 'masaustu_karti');
  const yanitlar: { metin: string; dugmeler?: TelegramInlineKeyboardMarkup }[] = [];
  const silinen: number[] = [];
  const retler: string[] = [];
  const i = new TelegramKomutIsleyici({
    izinliChatId: CHAT, izinliFromId: CHAT, durumMetni: () => 'ESKI DURUM', calistir: eskiCalistir,
    yanitla: async (_c, metin, dugmeler) => { yanitlar.push({ metin, ...(dugmeler === undefined ? {} : { dugmeler }) }); },
    simdiFn: () => SIMDI, yetkili: y, mesajSil: async (_c, id) => { silinen.push(id); return ek.silinemez !== true; },
    onReddedilen: (n) => retler.push(n),
  });
  const metinler = () => yanitlar.map(r => r.metin);
  // GM yanıtı arka planda gelir; önce "iletildi" yanıtı gider.
  const gmYanitlari = () => yanitlar.filter(r => r.metin !== ILETILDI);
  return {
    i, y, oturum, planla, profiller, baslat, kartlar, durum, olaylar, loglar, eskiCalistir, yanitlar, silinen, retler, metinler,
    gmYanitlari,
    gmAyarla: (s: GmSonucu) => { gm = s; },
  };
}

const ILETILDI = 'Genel müdüre iletildi; plan hazırlanıyor.';

describe('K3 ayrıştırma', () => {
  it('giriş ailesi serbest metne düşmez; serbest metinde satır sonu serbest, görünmez karakter reddedilir', () => {
    expect(yetkiliAyristir(`/giris ${PIN}`)).toEqual({ tur: 'giris', pin: PIN });
    expect(yetkiliAyristir(`/giriş@ofis_bot ${PIN}`)).toEqual({ tur: 'giris', pin: PIN });
    // Telefon klavyesinin büyüttüğü baş harf PIN'i eski yola (silinmeyen "Geçersiz komut") düşürmez.
    for (const b of [`/Giris ${PIN}`, `/GİRİŞ ${PIN}`, `/GIRIS ${PIN}`, `/Giriş@Ofis_bot ${PIN}`]) {
      expect(yetkiliAyristir(b), b).toEqual({ tur: 'giris', pin: PIN });
    }
    expect(yetkiliAyristir('/Giris').tur).toBe('giris_bozuk');
    for (const b of ['/giris', '/giris 12', '/giris abcd', `/giris ${PIN} x`, `  /giris ${PIN}`, '/girisxyz', `/giris ${'1'.repeat(13)}`]) {
      expect(yetkiliAyristir(b).tur, b).toBe('giris_bozuk');
    }
    expect(yetkiliAyristir('satır 1\nsatır 2\tsekme')).toEqual({ tur: 'serbest', metin: 'satır 1\nsatır 2\tsekme' });
    expect(yetkiliAyristir('mer\u200Bhaba').tur).toBe('serbest_gizli');
    expect(yetkiliAyristir('/calistir web dev')).toEqual({ tur: 'calistir', projeId: 'web', profilId: 'dev' });
    expect(yetkiliAyristir('/çıkış')).toEqual({ tur: 'cikis' });
    expect(yetkiliAyristir('/calistir web; rm -rf ~').tur).toBe('yok');
    expect(yetkiliAyristir('   ').tur).toBe('yok');
  });
});

describe('K3 /giris', () => {
  it('doğru/yanlış/kilitli/pin_yok yanıtları; PIN her durumda silinir ve hiçbir yanıtta/logda yok', async () => {
    const t = kur();
    const kilit = SIMDI + 15 * 60_000;
    const durumlar: [GirisSonucu, string][] = [
      [{ tur: 'yanlis', kalan: 3 }, 'PIN yanlış. Kalan deneme: 3.'],
      [{ tur: 'kilitli', kilitBitis: kilit }, `Çok fazla yanlış deneme; ${saatMetni(kilit)}'e kadar kilitli.`],
      [{ tur: 'pin_yok' }, 'PIN belirlenmemiş. Masaüstünde Bağlantılar ekranından belirle.'],
      [{ tur: 'acildi', bitis: SIMDI + 1 }, 'Oturum açıldı. Boşta 12 saat, en çok 24 saat açık kalır. /cikis ile kapat.'],
    ];
    for (const [n, [sonuc, beklenen]] of durumlar.entries()) {
      t.oturum.sonuc = sonuc;
      expect(await t.i.isle({ ...mesaj(`/giris ${PIN}`), message_id: 80 + n }, n, false)).toMatchObject({ yurutuldu: true, tur: 'giris' });
      expect(t.metinler().at(-1)).toBe(beklenen);
    }
    expect(t.silinen).toEqual([80, 81, 82, 83]);
    expect(t.oturum.girisler).toEqual([PIN, PIN, PIN, PIN]);
    expect(t.kartlar.sifirla).toHaveBeenCalledTimes(1);
    expect(t.kartlar.bekleyenleriGonder).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([t.yanitlar, t.loglar, t.retler, t.olaylar])).not.toContain(PIN);
    // Kilit masaüstünde iz bırakır.
    expect(t.olaylar).toEqual([expect.objectContaining({ type: 'telegram.komut', komut: 'giris', durum: 'kilitlendi', kilitBitis: kilit })]);
  });

  it('PIN mesajı silinemezse yanıt kullanıcıyı uyarır (hız sınırında da)', async () => {
    const t = kur({ silinemez: true });
    await t.i.isle(mesaj(`/giris ${PIN}`), 1, false);
    expect(t.metinler()).toEqual([
      'Oturum açıldı. Boşta 12 saat, en çok 24 saat açık kalır. /cikis ile kapat.\n'
        + 'PIN mesajı silinemedi; sohbetten elle sil, gerekirse PIN’i masaüstünden değiştir.',
    ]);
    await t.i.isle(mesaj('/giris 12'), 2, false);
    expect(t.metinler().at(-1)).toContain('PIN mesajı silinemedi');
  });

  it('bozuk biçim ve süresi dolmuş /giris silinir ama oturum denenmez', async () => {
    const t = kur();
    await t.i.isle({ ...mesaj('/giris 12'), message_id: 1 }, 1, false);
    await t.i.isle({ ...mesaj(`/giris ${PIN} ek`), message_id: 2 }, 2, false);
    await t.i.isle({ ...mesaj(`/giris ${PIN}`, { date: SN - 500 }), message_id: 3 }, 3, false);
    expect(t.silinen).toEqual([1, 2, 3]);
    expect(t.oturum.giris).not.toHaveBeenCalled();
    expect(t.metinler()).toEqual(['Geçersiz giriş. Biçim: /giris <PIN> (4-12 rakam).', 'Geçersiz giriş. Biçim: /giris <PIN> (4-12 rakam).',
      'Komutun süresi doldu; yürütülmedi.']);
    expect(JSON.stringify(t.yanitlar)).not.toContain(PIN);
  });

  it('yanlış chat/from, grup, bot ve iletilmiş /giris ne silinir ne yanıtlanır ne oturum açar', async () => {
    const t = kur();
    const kotu: TelegramMesaj[] = [
      { ...mesaj(`/giris ${PIN}`), chat: { id: 999, type: 'private' } },
      mesaj(`/giris ${PIN}`, { fromId: 555 }),
      { ...mesaj(`/giris ${PIN}`), chat: { id: CHAT, type: 'group' } },
      mesaj(`/giris ${PIN}`, { isBot: true }),
      mesaj(`/giris ${PIN}`, { forward_origin: { type: 'user' } }),
      mesaj(`/giris ${PIN}`, { via_bot: { id: 1 } }),
      mesaj(`/giris ${PIN}`, { sender_chat: { id: 2 } }),
    ];
    for (const m of kotu) expect((await t.i.isle(m, 1, false)).yurutuldu).toBe(false);
    expect(t.silinen).toEqual([]);
    expect(t.yanitlar).toEqual([]);
    expect(t.oturum.giris).not.toHaveBeenCalled();
    expect(t.oturum.acik).toBe(false);
  });

  it('hız sınırı /giris için de geçerli; uyanış boşaltmasındaki /giris oturum açmaz', async () => {
    const t = kur();
    t.oturum.sonuc = { tur: 'yanlis', kalan: 4 };
    for (let n = 0; n < 7; n++) await t.i.isle({ ...mesaj(`/giris ${PIN}`), message_id: n }, n, false);
    expect(t.silinen).toHaveLength(7);
    expect(t.oturum.giris).toHaveBeenCalledTimes(5);
    expect(t.retler.filter(r => r === 'hiz_siniri')).toHaveLength(2);

    const u = kur();
    expect((await u.i.isle(mesaj(`/giris ${PIN}`), 1, true)).neden).toBe('kapaliyken_geldi');
    expect(u.silinen).toEqual([70]);
    expect(u.oturum.giris).not.toHaveBeenCalled();
    expect(u.oturum.acik).toBe(false);
  });

  it('servisler bağlanmadan önce yanıt "Ofis henüz hazır değil."', async () => {
    const t = kur({ bagli: false });
    await t.i.isle(mesaj(`/giris ${PIN}`), 1, false);
    expect(t.metinler()).toEqual(['Ofis henüz hazır değil.']);
  });
});

describe('K3 oturumlu komutlar', () => {
  it('oturumsuz serbest metin yanıtsız ve GM çağrılmaz; boşta süresi dolan oturumda da', async () => {
    const t = kur();
    expect(await t.i.isle(mesaj('Siteyi güncelle'), 1, false)).toEqual({ yurutuldu: false });
    t.oturum.acik = true;
    await t.i.isle(mesaj(`/giris ${PIN}`), 2, false);
    t.oturum.acik = false; // boşta 12 saat doldu
    expect(await t.i.isle(mesaj('Siteyi güncelle'), 3, false)).toEqual({ yurutuldu: false });
    expect(t.planla).not.toHaveBeenCalled();
    expect(t.metinler()).toEqual(['Oturum açıldı. Boşta 12 saat, en çok 24 saat açık kalır. /cikis ile kapat.']);
  });

  it('oturumlu serbest metin gm.planla({ prompt }) çağırır; dört GmSonucu yanıtı ve plan düğmeleri', async () => {
    const t = kur();
    t.oturum.acik = true;
    await t.i.isle(mesaj('  Siteyi güncelle\nve yayınla  '), 1, false);
    await t.i.arkaIslerBitti();
    expect(t.planla).toHaveBeenCalledExactlyOnceWith({ prompt: 'Siteyi güncelle\nve yayınla' });
    expect(t.metinler()[0]).toBe(ILETILDI);
    expect(t.gmYanitlari()[0]?.metin).toBe('Görev 0f8e2c1a oluşturuldu.\nSiteyi güncelle\nAdım: 1 (web-sorumlusu)');
    expect(t.kartlar.gorevIzle).toHaveBeenCalledWith(GOREV);
    expect(t.oturum.dokunmalar).toBeGreaterThan(0);

    t.gmAyarla(gorevSonucu('plan_bekliyor'));
    await t.i.isle(mesaj('Plan isteyen iş'), 2, false);
    await t.i.arkaIslerBitti();
    expect(t.gmYanitlari()[1]).toEqual({ metin: expect.stringContaining('Plan onayı bekliyor.'), dugmeler: DUGME });
    t.gmAyarla({ tur: 'kullanici', neden: 'gecersiz_plan', hatalar: ['Plan geçersiz.'], routerCagrisi: 2 });
    await t.i.isle(mesaj('üç'), 3, false);
    await t.i.arkaIslerBitti();
    t.gmAyarla({ tur: 'gm_kapali', neden: 'limitli', routerCagrisi: 0 });
    await t.i.isle(mesaj('dört'), 4, false);
    await t.i.arkaIslerBitti();
    t.gmAyarla({ tur: 'desteklenmiyor', yetenek: 'odeme', gerekce: 'Ödeme yapılmaz.', elleDevam: null, routerCagrisi: 0 });
    await t.i.isle(mesaj('beş'), 5, false);
    await t.i.arkaIslerBitti();
    expect(t.gmYanitlari().slice(2).map(r => r.metin)).toEqual([
      'Plan oluşturulamadı.\nPlan geçersiz.', 'Genel müdürün hesabı limitte.', 'Bu iş desteklenmiyor: Ödeme yapılmaz.',
    ]);
    expect(t.planla).toHaveBeenCalledTimes(5);
    // Kişi başı hız sınırı (5/60 sn) serbest metne de uygulanır; oturumda pencere başına bir uyarı.
    expect((await t.i.isle(mesaj('altı'), 6, false)).neden).toBe('hiz_siniri');
    expect((await t.i.isle(mesaj('yedi'), 7, false)).neden).toBe('hiz_siniri');
    expect(t.metinler().filter(m => m === 'Çok hızlı; biraz sonra yeniden gönder.')).toHaveLength(1);
    const g = kur();
    g.oturum.acik = true;
    await g.i.isle(mesaj('gizli\u200Bkarakter'), 1, false);
    expect(g.metinler()).toEqual(['Mesajda görünmez karakter var; yeniden yaz.']);
    expect(g.planla).not.toHaveBeenCalled();
  });

  it('oturumlu /calistir: profilli, eşlemeli, tek profilli, çok profilli, bilinmeyen proje, constructor, hata', async () => {
    const t = kur();
    t.oturum.acik = true;
    await t.i.isle(mesaj('/calistir web dev'), 1, false);
    await t.i.isle(mesaj('/çalıştır web'), 2, false);
    await t.i.isle(mesaj('/calistir api'), 3, false);
    expect(t.baslat.mock.calls).toEqual([['web', 'dev'], ['web', 'dev'], ['api', 'dev']]);
    expect(t.eskiCalistir).not.toHaveBeenCalled();
    expect(t.olaylar[0]).toMatchObject({ type: 'telegram.komut', komut: 'calistir', projeId: 'web', profilId: 'dev', durum: 'baslatildi' });

    const c = kur({ profiller: ['dev', 'build'] });
    c.oturum.acik = true;
    await c.i.isle(mesaj('/calistir cok'), 1, false);
    await c.i.isle(mesaj('/calistir yok'), 2, false);
    await c.i.isle(mesaj('/calistir constructor'), 3, false);
    c.baslat.mockRejectedValueOnce(new CalistirHatasi('zaten_calisiyor', 'x'));
    await c.i.isle(mesaj('/calistir cok dev'), 4, false);
    expect(c.metinler()).toEqual([
      'Profil seç: /calistir <proje> <profil>\nProfiller: dev, build', 'Bilinmeyen proje.', 'Bilinmeyen proje.', 'Zaten çalışıyor.',
    ]);
    expect(c.baslat).toHaveBeenCalledTimes(1);
  });

  it('oturumsuz /calistir eski yoldan gider; profilli /calistir geçersiz; /durum eski şablon', async () => {
    const t = kur();
    await t.i.isle(mesaj('/calistir web'), 1, false);
    await t.i.isle(mesaj('/calistir web dev'), 2, false);
    await t.i.isle(mesaj('/durum'), 3, false);
    expect(t.eskiCalistir).toHaveBeenCalledExactlyOnceWith('web');
    expect(t.baslat).not.toHaveBeenCalled();
    expect(t.metinler()).toEqual([
      'Masaüstü onayı gerekiyor; kart masaüstünde açıldı.',
      'Geçersiz komut. Yalnız /durum ve /çalıştır <proje> (argümansız).', 'ESKI DURUM',
    ]);
    t.oturum.acik = true;
    await t.i.isle(mesaj('/durum'), 4, false);
    expect(t.metinler().at(-1)).toBe('GENIS DURUM');
    // Oturumlu /durum bekleyen (ve jetonu ölmüş) kartları yeniden gönderir.
    expect(t.kartlar.bekleyenleriGonder).toHaveBeenCalledTimes(1);
  });

  it('GM planlaması dinleyiciyi bekletmez: plan sürerken /cikis işlenir', async () => {
    const t = kur();
    t.oturum.acik = true;
    let bitir: (s: GmSonucu) => void = () => undefined;
    t.planla.mockImplementationOnce(() => new Promise<GmSonucu>((r) => { bitir = r; }));
    expect(await t.i.isle(mesaj('Uzun iş'), 1, false)).toEqual({ yurutuldu: true, tur: 'gorev' });
    expect(await t.i.isle(mesaj('/cikis'), 2, false)).toMatchObject({ yurutuldu: true, tur: 'cikis' });
    expect(t.metinler()).toEqual([ILETILDI, 'Oturum kapatıldı.']);
    bitir(gorevSonucu('suruyor'));
    await t.i.arkaIslerBitti();
    expect(t.metinler().at(-1)).toContain('oluşturuldu.');
  });

  it('/cikis oturumu kapatır ve kart jetonlarını sıfırlar; uyanıştaki serbest metin yürütülmez', async () => {
    const t = kur();
    t.oturum.acik = true;
    expect((await t.i.isle(mesaj('iş'), 1, true)).neden).toBe('kapaliyken_geldi');
    expect(t.planla).not.toHaveBeenCalled();
    expect(await t.i.isle(mesaj('/çıkış'), 2, false)).toMatchObject({ yurutuldu: true, tur: 'cikis' });
    expect(t.oturum.cikislar).toBe(1);
    expect(t.kartlar.sifirla).toHaveBeenCalledTimes(1);
    expect(t.metinler().at(-1)).toBe('Oturum kapatıldı.');
    expect((await t.i.isle(mesaj('/calistir web dev', { forward_from: { id: 1 } }), 3, false)).neden).toBe('iletilmis');
  });

  it('kayıt modunda yanıtlar ad/özet taşımaz ve düğme yok', async () => {
    const t = kur({ profiller: ['dev', 'build'] });
    t.oturum.acik = true;
    t.durum.kayit = true;
    t.gmAyarla(gorevSonucu('plan_bekliyor'));
    await t.i.isle(mesaj('iş'), 1, false);
    await t.i.isle(mesaj('/calistir web dev'), 2, false);
    await t.i.isle(mesaj('/calistir cok'), 3, false);
    t.gmAyarla({ tur: 'kullanici', neden: 'birim_yok', hatalar: ['Birim web-sorumlusu yok.'], routerCagrisi: 1 });
    await t.i.isle(mesaj('iki'), 4, false);
    await t.i.arkaIslerBitti();
    // GM yanıtları arka planda geldiği için sıra değil içerik sınanır.
    expect(t.gmYanitlari()).toHaveLength(4);
    expect(t.gmYanitlari()).toEqual(expect.arrayContaining([
      { metin: 'Başlatıldı.' }, { metin: 'Profil seç: /calistir <proje> <profil>' },
      { metin: 'Görev oluşturuldu.' }, { metin: 'Plan oluşturulamadı.' },
    ]));
    expect(t.kartlar.planDugmeleri).not.toHaveBeenCalled();
  });
});
