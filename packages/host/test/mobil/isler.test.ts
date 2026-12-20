import { afterEach, describe, expect, it } from 'vitest';
import {
  b64e, kimlikUret, pkcs8Disa, rastgeleBaytlar, ucAnahtariUret, type AnahtarCifti, type MacYuk, type TelYuk,
} from '@ofis/mobil-protokol';
import type { OfisYaml } from '@ofis/contracts';
import { takvimEtkinMi } from '../../src/baslat/bosta.js';
import { BellekSirYazici, KeychainSirYazici, sirAdiIzinliMi, type SecuritySpawn } from '../../src/baglanti/sirYazici.js';
import { macAnahtarDeposuKur, MAC_ED_SIRRI, MAC_X_SIRRI } from '../../src/mobil/anahtarlar.js';
import { OLAY_OBEK_MS } from '../../src/mobil/isler.js';
import { olayOzeti } from '../../src/mobil/olayObegi.js';
import { akit, kopruTestKur, ROLE_URL, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
afterEach(() => { t?.kopru.baglanti.kapat(); t?.db.kapat(); t = null; });

describe('iş ilerlemesi', () => {
  it('uzak izin yanıtını telefon özetinde gösterir, kayıt modunda gizler', () => {
    const olay = {
      id: 1, ts: 1, runId: 'r1', provider: 'claude', accountId: 'h', seq: 1,
      type: 'permission_resolved', reqId: 'onay', izin: false,
    } as const;
    const uzak = { ...olay, uzak: true } as const;
    expect(olayOzeti(uzak, false)).toBe("claude.ai'de cevaplandı");
    expect(olayOzeti(uzak, true)).toBe('');
    expect(olayOzeti(olay, false)).toBe('');
  });

  it('olaylar öbeklenip canlı `is.olay`, aşama değişimi `is.durum`, bitiş `is.sonuc` + nötr push', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
    const p256dh = b64e(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
    k.db.run('UPDATE mobil_cihaz SET push_endpoint = ?, push_p256dh = ?, push_auth = ? WHERE id = ?',
      'https://fcm.googleapis.com/fcm/send/x', p256dh, b64e(rastgeleBaytlar(16)), tel.id);
    await k.baglan();
    await k.oturumAc(tel, macX);
    await k.kopru.tik({ simdi: k.zaman.simdi, acilis: false, uykudanDondu: false });
    const yuk: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'Kanarya sürümünü yayınla', kaynak: 'soru' };
    k.role.tmEkle(await tel.zarf(yuk, macX, k.zaman.simdi));
    for (let i = 0; i < 300 && k.gm.planla.mock.calls.length === 0; i++) await akit(2);
    await k.kopru.bekle();
    k.db.run("UPDATE task SET status = 'suruyor' WHERE id = 'gorev-1'");
    k.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 'gorev-1', 0, 'gelistirici', '', 'calisiyor')");
    k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
      VALUES ('r1', 's1', 1, 'claude', 'h', '/yok', 'x', 'calisiyor')`);
    k.yayinci.yay({ type: 'gorev.basladi', ts: k.zaman.simdi, gorevId: 'gorev-1', calisanId: 'gelistirici' });
    k.yayinci.yay({ type: 'tool_use', ts: k.zaman.simdi, runId: 'r1', provider: 'claude', accountId: 'h', seq: 1, phase: 'start', kind: 'command', ad: 'Bash', ozet: '' });
    k.yayinci.yay({ type: 'text', ts: k.zaman.simdi, runId: 'r1', provider: 'claude', accountId: 'h', seq: 2, text: 'gizli düşünce' });
    k.yayinci.yay({ type: 'bilgi', ts: k.zaman.simdi, runId: 'r1', provider: 'claude', accountId: 'h', seq: 3, tur: 'sikistirma', metin: 'Bağlam özetlendi (elle)', onceToken: 703, sonraToken: 764 });
    k.yayinci.yay({ type: 'bilgi', ts: k.zaman.simdi, runId: 'r1', provider: 'claude', accountId: 'h', seq: 4, tur: 'mcp', metin: 'MCP bağlanamadı: coolify (failed)' });
    k.yayinci.yay({ type: 'bilgi', ts: k.zaman.simdi, runId: 'r1', provider: 'claude', accountId: 'h', seq: 5, tur: 'yapilacaklar', metin: 'Yapılacaklar güncellendi', yapilacaklar: [{ metin: 'gizli', durum: 'suruyor' }] });
    k.yayinci.yay({ type: 'gorev.basladi', ts: k.zaman.simdi, gorevId: 'baska-gorev', calisanId: 'x' });
    await k.zaman.ilerle(OLAY_OBEK_MS);
    await k.kopru.bekle();
    const yukler = (): Promise<MacYuk[]> => k.yukler(tel, macEd);
    const olay = (await yukler()).find((y) => y.tur === 'is.olay');
    expect(olay).toMatchObject({ gorevId: 'gorev-1', olaylar: [{ tur: 'gorev.basladi', ozet: 'gelistirici' }, { tur: 'tool_use', ozet: 'Bash' }] });
    expect(k.role.gelenMt.find((z) => z.canli)).toMatchObject({ canli: true, birlesim: null });
    expect((await yukler()).filter((y) => y.tur === 'is.durum').map((y) => (y as { asama: string }).asama)).toEqual(['alindi', 'calisiyor']);
    k.db.run("UPDATE task SET status = 'bitti' WHERE id = 'gorev-1'");
    k.db.run("UPDATE run SET status = 'bitti' WHERE id = 'r1'");
    k.yayinci.yay({ type: 'gorev.bitti', ts: k.zaman.simdi, gorevId: 'gorev-1', calisanId: 'gelistirici' });
    await k.zaman.ilerle(OLAY_OBEK_MS);
    await k.kopru.bekle();
    for (let i = 0; i < 100 && !k.role.turler().includes('push.simdi'); i++) await akit(2);
    expect((await yukler()).find((y) => y.tur === 'is.sonuc')).toMatchObject({ gorevId: 'gorev-1', durum: 'bitti', islemId: yuk.islemId });
    expect(k.role.cerceveler.find((c) => c.t === 'push.simdi')).toMatchObject({ cihazId: tel.id, oge: { aciliyet: 'normal', ertele: null } });
    expect(k.db.get("SELECT bitti_bildirildi FROM mobil_is WHERE gorev_id = 'gorev-1'")).toEqual({ bitti_bildirildi: 1 });
    // Yeniden bağlanınca bitiş ikinci kez bildirilmez.
    const sonucSayisi = (await yukler()).filter((y) => y.tur === 'is.sonuc').length;
    k.role.kapat(1006);
    await k.zaman.ilerle(1000);
    for (let i = 0; i < 300 && k.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    await k.kopru.bekle();
    expect((await yukler()).filter((y) => y.tur === 'is.sonuc')).toHaveLength(sonucSayisi);
  });

  it('`is.iptal` başlamamış işi iptal eder; başlamış iş `baslamis`', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    const hedef = kimlikUret();
    const iptal: TelYuk = { tur: 'is.iptal', islemId: kimlikUret(), hedefIslemId: hedef };
    k.role.tmEkle(await tel.zarf(iptal, macX, k.zaman.simdi));
    const gonder: TelYuk = { tur: 'is.gonder', islemId: hedef, metin: 'iptal edilecek', kaynak: 'elle' };
    k.role.tmEkle(await tel.zarf(gonder, macX, k.zaman.simdi));
    const basla: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'başlayan', kaynak: 'elle' };
    k.role.tmEkle(await tel.zarf(basla, macX, k.zaman.simdi));
    for (let i = 0; i < 300 && k.gm.planla.mock.calls.length === 0; i++) await akit(2);
    await k.kopru.bekle();
    const geç: TelYuk = { tur: 'is.iptal', islemId: kimlikUret(), hedefIslemId: basla.islemId };
    k.role.tmEkle(await tel.zarf(geç, macX, k.zaman.simdi));
    for (let i = 0; i < 300 && k.role.kuyrukTm.length > 0; i++) await akit(2);
    await k.kopru.bekle();
    const sonuc = (id: string) => k.yukler(tel, macEd).then((l) => l.filter((y) => y.tur === 'islem.sonuc' && y.islemId === id));
    expect(await sonuc(iptal.islemId)).toMatchObject([{ durum: 'tamam' }]);
    // Yinelenen ret başarı (`zaten`) olarak değil kendi durumuyla döner.
    expect(await sonuc(hedef)).toMatchObject([{ durum: 'ret', mesaj: 'İptal edildi' }, { durum: 'ret', mesaj: 'İptal edildi' }]);
    expect(await sonuc(geç.islemId)).toMatchObject([{ durum: 'ret', kod: 'baslamis' }]);
    expect(k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['başlayan']);
  });

  it('Mac uykudayken gönderilip iptal edilen iş uyanışta GM\'e verilmez (iptal hedeften önce)', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    k.role.kapat(1006);
    await akit(5);
    k.zaman.simdi += 60_000;
    // Kuyrukta önce iş, SONRA iptali (gerçek sıra): öncelik iptali hedeften önce işler.
    const gonder: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'vazgeçilecek', kaynak: 'elle' };
    const kalan: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'kalan', kaynak: 'elle' };
    const iptal: TelYuk = { tur: 'is.iptal', islemId: kimlikUret(), hedefIslemId: gonder.islemId };
    for (const y of [gonder, kalan, iptal]) k.role.tmEkle(await tel.zarf(y, macX, k.zaman.simdi), false);
    k.zaman.simdi += 60_000;
    await k.zaman.ilerle(1000);
    for (let i = 0; i < 300 && k.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    await k.kopru.bekle();
    for (let i = 0; i < 300 && k.role.kuyrukTm.length > 0; i++) await akit(2);
    await k.kopru.bekle();
    const sonuc = (id: string) => k.yukler(tel, macEd).then((l) => l.filter((y) => y.tur === 'islem.sonuc' && y.islemId === id));
    expect(await sonuc(iptal.islemId)).toMatchObject([{ durum: 'tamam' }]);
    expect((await sonuc(gonder.islemId))[0]).toMatchObject({ durum: 'ret', mesaj: 'İptal edildi' });
    expect(k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['kalan']);
  });
});

describe('boşta kapanma ve anahtar deposu', () => {
  it('mobil.etkin iken host boşta kapanmaz', () => {
    const temel = { surum: 4, ofis: { ad: 'T' }, kurumlar: {} } as unknown as OfisYaml;
    expect(takvimEtkinMi(temel)).toBe(false);
    expect(takvimEtkinMi({ ...temel, mobil: { etkin: true, roleUrl: ROLE_URL } })).toBe(true);
    expect(takvimEtkinMi({ ...temel, mobil: { etkin: false, roleUrl: ROLE_URL } })).toBe(false);
  });

  it('Mac anahtarları PKCS8 b64url olarak izinli Keychain adlarına yazılır, ikinci hazırlıkta değişmez', async () => {
    const sirlar = new BellekSirYazici();
    const depo = macAnahtarDeposuKur({ sirOku: (ad) => sirlar.degerler.get(ad) ?? null, sirYazici: () => sirlar });
    expect(await depo.oku()).toBeNull();
    const a = await depo.hazirla();
    expect([...sirlar.degerler.keys()].sort()).toEqual([MAC_ED_SIRRI, MAC_X_SIRRI]);
    const ikinci = macAnahtarDeposuKur({ sirOku: (ad) => sirlar.degerler.get(ad) ?? null, sirYazici: () => sirlar });
    expect((await ikinci.hazirla()).ed.acik).toBe(a.ed.acik);
    expect(sirAdiIzinliMi('ofis.mobil.mac.x25519')).toBe(true);
    expect(sirAdiIzinliMi('ofis.mobil.mac.baska')).toBe(false);
    // Keychain yazıcısının değer deseni PKCS8 b64url'yi kabul eder (security -i satırı).
    const pkcs8 = await pkcs8Disa((await ucAnahtariUret('Ed25519', true)).gizli);
    const satirlar: string[] = [];
    const spawn = ((_k: string, argv: readonly string[], sec?: { input?: string }) => {
      if (sec?.input !== undefined) satirlar.push(sec.input);
      return { status: 0, stdout: argv.includes('-w') && argv[0] === 'find-generic-password' ? `${pkcs8}\n` : '', stderr: '', pid: 1, output: [], signal: null };
    }) as unknown as SecuritySpawn;
    new KeychainSirYazici({ gelistirme: true, spawn }).yaz(MAC_ED_SIRRI, pkcs8);
    expect(satirlar[0]).toContain('-s ofis.dev.mobil.mac.ed25519');
  });
});
