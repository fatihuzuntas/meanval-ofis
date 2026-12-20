// Meanval Cep uçtan uca (1-4): eşleme, canlı iş, uyku kuyruğu, ACK'siz kopma. Gerçek röle + gerçek köprü,
// yalnız loopback; Mac sahte GM ile görev açar (model çağrısı yok).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalIsVerSonucu } from '@ofis/contracts';
import { kimlikUret, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import { OLAY_OBEK_MS } from '../../src/mobil/isler.js';
import { IS_TERMINALE_GONDER } from '../../src/mobil/terminalYonlendirme.js';
import type { TerminalIsKapisi } from '../../src/terminal/isGirisi.js';
import type { TerminalMobilKaynagi } from '../../src/terminal/mobilDurum.js';
import { bekle, eslestir, hamIstek, hataKodu, oturumAc, ucOrtamKur, type UcOrtam } from './uctanUcaOrtam.js';

let o: UcOrtam | null = null;
afterEach(async () => {
  IS_TERMINALE_GONDER.acik = false;
  await o?.kapat();
  o = null;
});

const isYuku = (metin: string): Extract<TelYuk, { tur: 'is.gonder' }> => ({ tur: 'is.gonder', islemId: kimlikUret(), metin, kaynak: 'elle' });
const asamalar = (gelen: readonly MacYuk[], gorevId: string): string[] =>
  gelen.flatMap((y) => (y.tur === 'is.durum' && y.gorevId === gorevId ? [y.asama] : []));

describe('Meanval Cep uçtan uca', () => {
  it('(1) QR ile eşleme: SAS iki uçta aynı, onaysız bağlanamaz, QR tek kullanımlık', async () => {
    o = await ucOrtamKur();
    await o.macAc();
    const tel = await o.telefon();
    const b = await o.k.rpc('mobil.eslemeBaslat') as { eslemeId: string; qrMetni: string };
    // QR: röle kökü + parça; röle kodu görmez.
    expect(b.qrMetni.startsWith(`${o.kok}/#e=`)).toBe(true);
    const { yanit, sas } = await tel.katil(b.qrMetni);
    expect(yanit.durum).toBe(202);
    expect(tel.qr).toMatchObject({ r: o.kok, e: b.eslemeId, s: o.macAnahtari });
    // Onaydan önce telefon WS'ye giremez.
    await expect(tel.wsBaglan()).rejects.toMatchObject({ kod: 4401 });
    expect(await tel.eslemeDurumu(b.eslemeId)).toBe('bekliyor');
    await bekle(async () => (await o!.k.rpc('mobil.eslemeDurum', { eslemeId: b.eslemeId }) as { durum: string }).durum === 'sas', 'SAS');
    const masaustu = await o.k.rpc('mobil.eslemeDurum', { eslemeId: b.eslemeId }) as { durum: string; sas: string };
    expect(masaustu.sas).toMatch(/^[0-9]{6}$/);
    expect(masaustu.sas).toBe(sas);
    await expect(o.k.rpc('mobil.eslemeOnayla', { eslemeId: b.eslemeId, sas: sas === '000000' ? '000001' : '000000' }))
      .rejects.toMatchObject({ kod: 'sas_uyusmuyor' });
    await o.k.rpc('mobil.eslemeOnayla', { eslemeId: b.eslemeId, sas });
    await bekle(async () => (await tel.eslemeDurumu(b.eslemeId)) === 'etkin', 'telefon etkin');
    expect(o.k.kopru.depo.etkinCihaz()).toMatchObject({ id: tel.id, edPub: tel.ed.acik, xPub: tel.x.acik });
    // Aynı QR ikinci cihazla kullanılamaz.
    const ikinci = await o.telefon();
    const tekrar = await ikinci.katil(b.qrMetni);
    expect(tekrar.yanit.durum).toBeGreaterThanOrEqual(400);
    expect(hataKodu(tekrar.yanit)).toBe('esleme_kullanildi');
    // Eşlenen telefon bağlanır; Mac çevrimiçi görünür.
    await tel.wsBaglan();
    const hazir = tel.cerceveler.find((c) => c.t === 'hazir');
    expect(hazir).toMatchObject({ karsi: { cevrimici: true } });
    const durum = await o.k.rpc('mobil.durum') as { kopru: string; cihaz: { kimlikKisa: string; durum: string } };
    expect(durum).toMatchObject({ kopru: 'canli', cihaz: { kimlikKisa: tel.id.slice(0, 8), durum: 'etkin' } });
  });

  it('(2) Mac bağlıyken is.gonder anında Mac\'e ulaşır; olaylar ve sonuç telefona canlı akar', async () => {
    o = await ucOrtamKur();
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    await oturumAc(o, tel);
    // Oturum açılışının sonuçları rölede bekler: çekilir (sondaki mt sayımı yalnız bu işi ölçsün).
    await bekle(async () => { await tel.cek(); return o!.say("SELECT count(*) AS n FROM zarf WHERE yon = 'mt' AND alici = ?", tel.id) === 0; }, 'oturum sonuçları');
    await tel.wsBaglan();
    const yuk = isYuku('KANARYA-IS-7311 README düzelt');
    // Saat ilerlemeden (zamanlayıcı yok) GM'e ulaşır.
    const saatOnce = o.k.zaman.simdi;
    await tel.wsZarf(yuk);
    await bekle(() => o!.k.gm.planla.mock.calls.length === 1, 'GM çağrısı');
    expect(o.k.zaman.simdi).toBe(saatOnce);
    expect(o.k.gm.planla.mock.calls[0]?.[0]).toMatchObject({ prompt: 'KANARYA-IS-7311 README düzelt' });
    await bekle(() => tel.sonuclar(yuk.islemId).length === 1, 'islem.sonuc');
    expect(tel.sonuclar(yuk.islemId)[0]).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
    // Görev çalışıyor: olaylar öbeklenip canlı `is.olay` olarak gelir.
    const k = o.k;
    k.db.run("UPDATE task SET status = 'suruyor' WHERE id = 'gorev-1'");
    k.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 'gorev-1', 0, 'gelistirici', '', 'calisiyor')");
    k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
      VALUES ('r1', 's1', 1, 'claude', 'h', '/yok', 'x', 'calisiyor')`);
    k.yayinci.yay({ type: 'gorev.basladi', ts: k.zaman.simdi, gorevId: 'gorev-1', calisanId: 'gelistirici' });
    k.yayinci.yay({ type: 'tool_use', ts: k.zaman.simdi, runId: 'r1', provider: 'claude', accountId: 'h', seq: 1, phase: 'start', kind: 'command', ad: 'Bash', ozet: '' });
    await k.zaman.ilerle(OLAY_OBEK_MS);
    await k.kopru.bekle();
    await bekle(() => tel.turler().includes('is.olay'), 'is.olay');
    expect(tel.gelenler.find((y) => y.tur === 'is.olay')).toMatchObject({
      gorevId: 'gorev-1', olaylar: [{ tur: 'gorev.basladi', ozet: 'gelistirici' }, { tur: 'tool_use', ozet: 'Bash' }],
    });
    // Canlı zarf rölede saklanmaz.
    const canli = tel.zarflar.find((z) => z.canli);
    expect(canli).toBeDefined();
    expect(o.say('SELECT count(*) AS n FROM zarf WHERE id = ?', canli!.id)).toBe(0);
    // Bitiş: is.durum bitti + is.sonuc.
    k.db.run("UPDATE task SET status = 'bitti' WHERE id = 'gorev-1'");
    k.db.run("UPDATE run SET status = 'bitti' WHERE id = 'r1'");
    k.yayinci.yay({ type: 'gorev.bitti', ts: k.zaman.simdi, gorevId: 'gorev-1', calisanId: 'gelistirici' });
    await k.zaman.ilerle(OLAY_OBEK_MS);
    await k.kopru.bekle();
    await bekle(() => tel.turler().includes('is.sonuc'), 'is.sonuc');
    expect(tel.gelenler.find((y) => y.tur === 'is.sonuc')).toMatchObject({ gorevId: 'gorev-1', durum: 'bitti', islemId: yuk.islemId });
    expect(asamalar(tel.gelenler, 'gorev-1')).toEqual(['alindi', 'calisiyor', 'bitti']);
    // Telefon başlığı açtı (kanarya gerçekten taşındı) ama röle düz metni görmedi.
    expect(tel.gelenler.some((y) => y.tur === 'is.durum' && y.baslik?.includes('KANARYA-IS-7311') === true)).toBe(true);
    await tel.yerles();
    // Telefonun `teslim` çerçevesi yanıtsız (ateşle-unut): röle onu soketten okuyup silene kadar beklenir.
    await bekle(() => o!.say("SELECT count(*) AS n FROM zarf WHERE yon = 'mt' AND alici = ?", tel.id) === 0, 'mt teslim');
    expect(o.kanaryaBul(['KANARYA-IS-7311'])).toEqual([]);
  });

  it('(3) Mac uykudayken işler kuyrukta bekler; uyanınca sırayla teslim, ACK, tekrar teslim yok', async () => {
    o = await ucOrtamKur();
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    await oturumAc(o, tel);
    await o.macKapat();
    const yukler = [isYuku('birinci iş'), isYuku('ikinci iş'), isYuku('üçüncü iş')];
    for (const y of yukler) await tel.gonder(y);
    const durum = await tel.istek('/v1/durum');
    expect(durum.govde).toMatchObject({ macCevrimici: false, bekleyenTm: 3 });
    expect(o.k.gm.planla).not.toHaveBeenCalled();
    expect(o.say("SELECT count(*) AS n FROM zarf WHERE yon = 'tm'")).toBe(3);
    // Mac uyanır: kuyruk geliş sırasıyla işlenir, her zarf ACK'lenir.
    await o.macAc();
    expect(o.k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['birinci iş', 'ikinci iş', 'üçüncü iş']);
    await bekle(() => o!.say("SELECT count(*) AS n FROM zarf WHERE yon = 'tm'") === 0, 'tm kuyruğu boş');
    expect((await tel.istek('/v1/durum')).govde).toMatchObject({ macCevrimici: true, bekleyenTm: 0 });
    // Telefon HTTP ile sonuçları çeker.
    await bekle(async () => { await tel.cek(); return yukler.every((y) => tel.sonuclar(y.islemId).length === 1); }, 'sonuçlar');
    expect(yukler.map((y) => tel.sonuclar(y.islemId)[0]?.gorevId)).toEqual(['gorev-1', 'gorev-2', 'gorev-3']);
    expect(yukler.every((y) => tel.sonuclar(y.islemId)[0]?.durum === 'tamam')).toBe(true);
    // Yeniden uyku/uyanış: hiçbir iş yeniden teslim edilmez (ne yeni görev ne `zaten`).
    await o.macKapat();
    await o.macAc();
    await tel.cek();
    expect(o.k.gm.planla).toHaveBeenCalledTimes(3);
    expect(yukler.map((y) => tel.sonuclar(y.islemId).length)).toEqual([1, 1, 1]);
    expect(o.k.db.get("SELECT count(*) AS n FROM mobil_gelen WHERE tur = 'is.gonder'")).toEqual({ n: 3 });
  });

  it('(4) Mac işi kaydedip ACK göndermeden koparsa telefonun yeniden gönderimi aynı görevde kalır', async () => {
    o = await ucOrtamKur();
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    await oturumAc(o, tel);
    await tel.wsBaglan();
    const yuk = isYuku('çift olmamalı');
    // Ağ çıkışı kesik: Mac zarfı alır, kalıcı yazar, GM'e verir; teslim ve sonuç ağa çıkamaz.
    o.ag.kesik = true;
    const ilk = await tel.gonder(yuk);
    await bekle(() => o!.k.gm.planla.mock.calls.length === 1, 'GM çağrısı');
    await o.k.kopru.bekle();
    expect(o.ag.yutulan.some((m) => m.includes('"t":"teslim"') && m.includes(ilk.id))).toBe(true);
    expect(o.k.db.get('SELECT durum, gorev_id AS g FROM mobil_gelen WHERE islem_id = ?', yuk.islemId)).toEqual({ durum: 'tamam', g: 'gorev-1' });
    const once = o.macKapanislari();
    o.ag.kopar();
    await bekle(() => o!.macKapanislari() > once, 'röle kopmayı gördü');
    o.ag.kesik = false;
    // Röle zarfı hâlâ tutuyor; telefon sonuç görmedi ve aynı islemId ile yeni zarf gönderir.
    expect(o.say('SELECT count(*) AS n FROM zarf WHERE id = ?', ilk.id)).toBe(1);
    expect(tel.sonuclar(yuk.islemId)).toEqual([]);
    const ikinci = await tel.gonder(yuk);
    expect(ikinci.id).not.toBe(ilk.id);
    // Köprü geri çekilme sonrası yeniden bağlanır, kuyruğu boşaltır.
    await o.k.zaman.ilerle(1000);
    await bekle(() => o!.k.kopru.baglanti.durum === 'canli', 'yeniden canlı');
    await o.k.kopru.bekle();
    await bekle(() => tel.sonuclar(yuk.islemId).length >= 3, 'sonuçlar');
    const sonuclar = tel.sonuclar(yuk.islemId);
    expect(sonuclar.map((s) => s.durum).sort()).toEqual(['tamam', 'zaten', 'zaten']);
    expect(new Set(sonuclar.map((s) => s.gorevId))).toEqual(new Set(['gorev-1']));
    expect(o.k.gm.planla).toHaveBeenCalledTimes(1);
    expect(o.k.db.get('SELECT count(*) AS n FROM mobil_is')).toEqual({ n: 1 });
    await bekle(() => o!.say("SELECT count(*) AS n FROM zarf WHERE yon = 'tm'") === 0, 'tm kuyruğu boş');
  });

  it('(5) röle yeniden başlar: iki yöndeki bekleyen zarflar korunur ve teslim edilir', async () => {
    o = await ucOrtamKur();
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    await oturumAc(o, tel);
    // Telefon çevrimdışıyken Mac uyanır: altı anlık görünüm (kayıt, bugün, proje, onay, ortam, oturum) ve oturum
    // açılışının sonucu rölede telefonu bekler. Hepsi beklenir; aksi halde sayım son zarfla yarışır.
    await o.macKapat();
    await o.macAc();
    await bekle(() => o!.say('SELECT count(*) AS n FROM zarf WHERE alici = ?', tel.id) >= 7, 'mt kuyruğu');
    // Geç gelen anlık (ör. masa/kota) sayımla yarışmasın: sayı 300 ms değişmeyene dek bekle.
    const mtOnce = await durulmusSayi(() => o!.say('SELECT count(*) AS n FROM zarf WHERE alici = ?', tel.id));
    await o.macKapat();
    const yuk = isYuku('yeniden başlatmadan sonra');
    await tel.gonder(yuk);
    await o.roleYenidenBaslat();
    expect(o.say("SELECT count(*) AS n FROM zarf WHERE yon = 'tm'")).toBe(1);
    expect(o.say('SELECT count(*) AS n FROM zarf WHERE alici = ?', tel.id)).toBe(mtOnce);
    expect((await tel.istek('/v1/durum')).govde).toMatchObject({ macCevrimici: false, bekleyenTm: 1, bekleyenMt: mtOnce });
    // Telefon bekleyenleri çeker ve açar.
    expect(await tel.cek()).toBe(mtOnce);
    expect(tel.turler()).toEqual(expect.arrayContaining(['kayit.modu', 'bugun.paket', 'proje.liste', 'onay.liste', 'ortam.ozet', 'oturum.durum']));
    expect(tel.reddedilen).toEqual([]);
    // Mac uyanınca kuyruktaki iş işlenir.
    await o.macAc();
    expect(o.k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['yeniden başlatmadan sonra']);
    await bekle(() => o!.say("SELECT count(*) AS n FROM zarf WHERE yon = 'tm'") === 0, 'tm kuyruğu boş');
    // Mac bağlıyken röle yeniden başlar: köprü geri çekilmeyle yeniden bağlanır, yeni iş yine anında gelir.
    await o.roleYenidenBaslat();
    await bekle(() => o!.k.kopru.baglanti.durum === 'bekliyor', 'köprü bekliyor');
    await o.k.zaman.ilerle(1000);
    await bekle(() => o!.k.kopru.baglanti.durum === 'canli', 'köprü yeniden canlı');
    await tel.gonder(isYuku('yeniden bağlandıktan sonra'));
    await bekle(() => o!.k.gm.planla.mock.calls.length === 2, 'ikinci görev');
  });

  it('(6) cihaz iptali: bekleyenler silinir, bağlantı 4403, sonraki zarf ve bağlantılar reddedilir', async () => {
    o = await ucOrtamKur();
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    await tel.wsBaglan();
    await o.macKapat();
    await tel.gonder(isYuku('iptalden önce bekleyen'));
    expect(o.say('SELECT count(*) AS n FROM zarf WHERE gonderen = ?', tel.id)).toBe(1);
    // Mac çevrimdışıyken masaüstünden tek tık iptal: yerelde hemen, ama röle doğrulamadığından başarı denmez;
    // Mac bağlanınca ilk iş röleye bildirilir.
    await expect(o.k.rpc('mobil.cihazIptal')).rejects.toMatchObject({ kod: 'role_bagli_degil' });
    expect(o.k.kopru.depo.etkinCihaz()).toBeNull();
    await o.macAc();
    await bekle(() => tel.kapanislar.includes(4403), 'telefon 4403');
    expect(o.k.gm.planla).not.toHaveBeenCalled();
    expect(o.say('SELECT count(*) AS n FROM zarf WHERE gonderen = ? OR alici = ?', tel.id, tel.id)).toBe(0);
    expect(o.k.db.get('SELECT count(*) AS n FROM mobil_giden')).toEqual({ n: 0 });
    // Kayıp telefon: HTTP ve WS reddedilir.
    expect(hataKodu(await tel.zarfGonder(await tel.zarf(isYuku('iptalden sonra'))))).toBe('cihaz_iptal');
    expect(hataKodu(await tel.istek('/v1/zarflar?en=10'))).toBe('cihaz_iptal');
    await expect(tel.wsBaglan()).rejects.toMatchObject({ kod: 4403 });
    expect(o.k.gm.planla).not.toHaveBeenCalled();
  });
});

describe('Meanval Cep uçtan uca — tekrar', () => {
  it('(7) tekrar oynatılan HTTP isteği ve zarf reddedilir; aynı sıra farklı kimlik Mac\'te `tekrar`', async () => {
    o = await ucOrtamKur();
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    await oturumAc(o, tel);
    const yuk = isYuku('bir kez');
    const z = await tel.zarf(yuk);
    const ilk = await tel.zarfGonder(z);
    expect(ilk.durum).toBe(202);
    await bekle(() => o!.k.gm.planla.mock.calls.length === 1, 'GM çağrısı');
    // (a) Birebir yinelenen imzalı HTTP isteği: röle `tekrar`.
    const yineleme = await hamIstek(o.kok, ilk.gonderilen);
    expect(hataKodu(yineleme)).toBe('tekrar');
    // (b) Aynı zarf yeni imzayla: röle kabul eder ama yeniden iletmez.
    const ikinci = await tel.zarfGonder(z);
    expect(ikinci).toMatchObject({ durum: 202, govde: { alindi: z.id } });
    // (c) Aynı (gonderen, sira) farklı kimlik: Mac açmadan reddeder, teslim eder.
    const sahte = await tel.zarf(isYuku('sıra tekrarı'), z.sira);
    expect((await tel.zarfGonder(sahte)).durum).toBe(202);
    await bekle(() => o!.k.log.mock.calls.some((c) => String(c[0]).includes('zarf reddedildi (tekrar)')), 'Mac tekrar reddi');
    await bekle(() => o!.say("SELECT count(*) AS n FROM zarf WHERE yon = 'tm'") === 0, 'tm kuyruğu boş');
    expect(o.k.gm.planla).toHaveBeenCalledTimes(1);
    // (d) Mac'ten telefona: telefon aynı mt zarfını ikinci kez işlemez; mt zarfı telefondan röleye sokulamaz.
    await tel.cek();
    expect(tel.sonuclar(yuk.islemId)).toHaveLength(1);
    const mt = tel.zarflar.find((z) => z.birlesim === null);
    expect(mt).toBeDefined();
    const sayi = tel.gelenler.length;
    expect(await tel.al(mt!)).toBe('ayni');
    expect(tel.gelenler).toHaveLength(sayi);
    expect(hataKodu(await tel.zarfGonder(mt!))).toBe('yetkisiz');
    expect(tel.reddedilen).toEqual([]);
  });
});

describe('Meanval Cep uçtan uca — görünüm tazelemesi', () => {
  it('(8) proje listesi ve ortam özeti tikte yalnız değişince, elle eşitlemede ve mod değişince her zaman gider', async () => {
    const paneller = [{ panelId: 'panel-a', uygulamalar: [{ uuid: 'u1', ad: 'site', durum: 'running', saglik: 'saglikli' }] }];
    o = await ucOrtamKur({ ek: { m5: { ortamlar: { coolifyDurumu: () => paneller } } } });
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    const k = o.k;
    // Tik sonrası röle her zarfı kalıcı yazar (giden kutusu boşalır), telefon çeker; yeni gelenlerin türleri döner.
    const yeni = async (is: () => Promise<unknown>): Promise<string[]> => {
      const once = tel.gelenler.length;
      await is();
      await k.kopru.bekle();
      await bekle(() => k.db.get<{ n: number }>('SELECT count(*) AS n FROM mobil_giden')?.n === 0, 'giden boş');
      await tel.cek();
      return tel.gelenler.slice(once).map((y) => y.tur).filter((t) => t === 'proje.liste' || t === 'ortam.ozet');
    };
    const tik = (): Promise<unknown> => k.kopru.tik({ simdi: k.zaman.simdi, acilis: false, uykudanDondu: false });
    await yeni(tik);
    // Değişiklik yok: iki tikte bu iki türden zarf yok.
    expect(await yeni(tik)).toEqual([]);
    expect(await yeni(tik)).toEqual([]);
    // Sahte proje durumu değişir: yalnız proje listesi.
    const yaml = k.yaml;
    k.yamlYaz({ ...yaml, projeler: { kanarya: { ...yaml.projeler!.kanarya!, durum: 'beklemede' } } });
    expect(await yeni(tik)).toEqual(['proje.liste']);
    expect(tel.gelenler.at(-1)).toMatchObject({ projeler: [{ id: 'kanarya', durum: 'beklemede' }] });
    // Sahte uygulama sağlığı değişir: yalnız ortam özeti.
    paneller[0]!.uygulamalar[0]!.saglik = 'sagliksiz';
    expect(await yeni(tik)).toEqual(['ortam.ozet']);
    expect(tel.gelenler.at(-1)).toMatchObject({ uygulamalar: [{ id: 'u1', ad: 'site', saglik: 'hata' }] });
    expect(await yeni(tik)).toEqual([]);
    // Elle eşitleme değişiklik olmasa da ikisini de gönderir.
    const islemId = kimlikUret();
    expect((await yeni(async () => {
      await tel.gonder({ tur: 'esitle.iste', islemId, neler: ['proje', 'ortam'] });
      await bekle(() => k.db.get<{ durum: string }>('SELECT durum FROM mobil_gelen WHERE islem_id = ?', islemId)?.durum === 'tamam', 'eşitleme');
    })).sort()).toEqual(['ortam.ozet', 'proje.liste']);
    // Kayıt modu değişir: maskeli görünüm telefona ulaşır (iz modRev'i de kapsar).
    k.mod.ayarla(true);
    expect((await yeni(tik)).sort()).toEqual(['ortam.ozet', 'proje.liste']);
    const proje = tel.gelenler.findLast((y) => y.tur === 'proje.liste');
    const ortam = tel.gelenler.findLast((y) => y.tur === 'ortam.ozet');
    expect(proje).toMatchObject({ modRev: k.mod.rev, projeler: [{ ad: 'Proje A' }] });
    expect(JSON.stringify(proje)).not.toContain('Kanarya');
    expect(JSON.stringify(proje)).not.toContain('Meanval');
    expect(ortam).toMatchObject({ modRev: k.mod.rev, uygulamalar: [{ ad: 'uygulama 1', saglik: 'hata' }] });
    expect(JSON.stringify(ortam)).not.toContain('site');
  });
});

it('uçtan uca terminal bayrağı, PIN ve SDK/PTY yönlendirmesi', async () => {
  const termId = '11111111-1111-4111-8111-111111111111';
  const isVer = vi.fn(async (): Promise<TerminalIsVerSonucu> => ({
    termId, sessionId: termId, yeni: true, hedef: { tur: 'proje', projeId: 'kanarya', ad: 'Kanarya' },
  }));
  const mesaj = vi.fn(async () => ({ termId, yeni: false }));
  const durdur = vi.fn(async () => ({ ok: true }));
  const terminal: TerminalMobilKaynagi & TerminalIsKapisi = {
    isVer, mesaj, durdur, kayitli: (id) => id === termId, sonradanAcildi: () => false,
    oturumlar: () => [], dinle: () => () => undefined, acilistaKesilen: 0, adres: () => undefined,
  };
  o = await ucOrtamKur({ ek: { terminal } });
  const k = o.k;
  const calisan = { oda: 'oda', rol: 'Çalışan', hesap: 'hesap' };
  k.yamlYaz({ ...k.yaml, calisanlar: [
    { ...calisan, id: 'codex', saglayici: 'codex' }, { ...calisan, id: 'agy', saglayici: 'agy' },
    { ...calisan, id: 'finans', saglayici: 'claude', mcpProfili: 'finans' },
  ] });
  await o.macAc();
  const tel = await o.telefon();
  await eslestir(o, tel);
  const gonder = async (yuk: TelYuk) => {
    await tel.gonder(yuk);
    await bekle(async () => { await tel.cek(); return tel.sonuclar(yuk.islemId).length === 1; }, 'islem.sonuc');
    return tel.sonuclar(yuk.islemId)[0];
  };
  expect(await gonder(isYuku('eski Cep işi'))).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
  expect(isVer).not.toHaveBeenCalled();

  IS_TERMINALE_GONDER.acik = true;
  const yanit = { tur: 'is.yanitla', islemId: kimlikUret(), gorevId: termId, metin: 'Devam et' } as const;
  // Mac PIN oturumu açılmadan terminale gider.
  expect(await gonder({ ...isYuku('PTY işi'), projeId: 'kanarya' })).toMatchObject({ durum: 'tamam', gorevId: termId });
  expect(isVer).toHaveBeenCalledExactlyOnceWith({ soru: 'PTY işi', projeId: 'kanarya' });
  expect(k.gm.planla).toHaveBeenCalledTimes(1);
  expect(k.db.get('SELECT count(*) AS n FROM task')).toEqual({ n: 1 });
  expect(k.db.get('SELECT count(*) AS n FROM mobil_is')).toEqual({ n: 1 });
  expect(await gonder({ ...yanit, islemId: kimlikUret() })).toMatchObject({ durum: 'tamam', gorevId: termId });
  expect(mesaj).toHaveBeenCalledExactlyOnceWith(termId, 'Devam et', undefined);
  expect(await gonder({ tur: 'is.durdur', islemId: kimlikUret(), gorevId: termId })).toMatchObject({ durum: 'tamam', gorevId: termId });
  expect(durdur).toHaveBeenCalledExactlyOnceWith(termId, undefined, undefined);
  for (const calisanId of ['codex', 'agy', 'finans']) {
    expect(await gonder({ ...isYuku('SDK işi'), calisanId })).toMatchObject({ durum: 'tamam' });
    expect(k.gm.planla.mock.lastCall?.[0]).toMatchObject({ calisanId });
  }
  expect(k.gm.planla).toHaveBeenCalledTimes(4);
});

/** Sayı art arda 300 ms boyunca aynı kalınca döner (en çok 5 sn). */
async function durulmusSayi(oku: () => number): Promise<number> {
  let son = oku();
  let ayni = Date.now();
  const bitis = Date.now() + 5000;
  while (Date.now() < bitis) {
    await new Promise((r) => setTimeout(r, 50));
    const n = oku();
    if (n !== son) { son = n; ayni = Date.now(); } else if (Date.now() - ayni >= 300) return n;
  }
  return son;
}
