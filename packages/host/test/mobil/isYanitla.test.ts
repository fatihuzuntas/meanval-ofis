// Telefondan bitmiş işe yanıt (`is.yanitla`): yalnız telefon işi; orkestra `yanitla` çağrılır, iş yeniden açılır,
// kapı reddi `surdurulemez` + sabit metinle döner.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64e, kimlikUret, rastgeleBaytlar, type AnahtarCifti, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import type { GorevYanitlaParams } from '@ofis/contracts';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { IS_SORUSU_GONDER, OLAY_OBEK_MS } from '../../src/mobil/isler.js';
import { akit, kopruTestKur, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
const SORU = { sorular: [{ soru: 'Hangi yol?', baslik: 'Yön', coklu: false, secenekler: [{ etiket: 'Mevcut projeye ekle' }, { etiket: 'Ayrı uygulama' }] }] };
afterEach(() => { t?.kopru.baglanti.kapat(); t?.db.kapat(); t = null; IS_SORUSU_GONDER.acik = true; });

describe('is.yanitla', () => {
  it('bitmiş telefon işi yeniden açılır; kapı reddi ve yabancı görev reddedilir', async () => {
    const yanitla = vi.fn(async (p: GorevYanitlaParams) => {
      if (p.mesaj === 'sürmez') throw new IpcHatasi('devam_edilemez', 'Bu görevin konuşması sürdürülemez; yeni iş olarak gönder');
      k.db.run("UPDATE task SET status = 'suruyor' WHERE id = ?", p.gorevId);
      return { gorevId: p.gorevId, kosuId: 'r2', oncekiKosuId: 'r1', durum: 'kuyrukta' as const };
    });
    const k = kopruTestKur({ ek: { orkestra: { yanitla } } });
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    const isle = async (y: TelYuk): Promise<void> => {
      k.role.tmEkle(await tel.zarf(y, macX, k.zaman.simdi));
      for (let i = 0; i < 300 && k.role.kuyrukTm.length > 0; i++) await akit(2);
      await k.kopru.bekle();
    };
    const sonuc = async (islemId: string) => (await k.yukler(tel, macEd))
      .filter((y): y is Extract<MacYuk, { tur: 'islem.sonuc' }> => y.tur === 'islem.sonuc' && y.islemId === islemId);

    const gonder: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'Kayıt akışı ekle', kaynak: 'elle' };
    await isle(gonder);
    k.db.run("UPDATE task SET status = 'bitti' WHERE id = 'gorev-1'");
    k.db.run("UPDATE mobil_is SET son_asama = 'bitti', bitti_bildirildi = 1 WHERE gorev_id = 'gorev-1'");

    const yanit: TelYuk = { tur: 'is.yanitla', islemId: kimlikUret(), gorevId: 'gorev-1', metin: '1. seçenekle devam et' };
    await isle(yanit);
    expect(yanitla).toHaveBeenCalledWith({ gorevId: 'gorev-1', mesaj: '1. seçenekle devam et' });
    expect(await sonuc(yanit.islemId)).toMatchObject([{ durum: 'tamam', gorevId: 'gorev-1' }]);
    expect(k.db.get("SELECT son_asama, bitti_bildirildi FROM mobil_is WHERE gorev_id = 'gorev-1'"))
      .toEqual({ son_asama: 'planlandi', bitti_bildirildi: 0 });
    // Telefon aynı iş kartını (ilk işlem kimliği) yeniden açık görür.
    expect((await k.yukler(tel, macEd)).filter((y) => y.tur === 'is.durum').at(-1))
      .toMatchObject({ islemId: gonder.islemId, gorevId: 'gorev-1', asama: 'planlandi' });

    const surmez: TelYuk = { tur: 'is.yanitla', islemId: kimlikUret(), gorevId: 'gorev-1', metin: 'sürmez' };
    await isle(surmez);
    expect(await sonuc(surmez.islemId)).toMatchObject([
      { durum: 'ret', kod: 'surdurulemez', mesaj: 'Bu görevin konuşması sürdürülemez; yeni iş olarak gönder' },
    ]);

    // Masaüstünden verilmiş (mobil_is bağsız) görev telefondan yanıtlanamaz.
    k.db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('masa', 0, 'kullanici', 'x', 'gm', 'bitti')");
    const yabanci: TelYuk = { tur: 'is.yanitla', islemId: kimlikUret(), gorevId: 'masa', metin: 'devam' };
    await isle(yabanci);
    expect(await sonuc(yabanci.islemId)).toMatchObject([{ durum: 'ret', kod: 'gorev_yok' }]);

    // Bayat yanıt: zarf yazıldıktan sonra görev (masaüstünden) yeniden çalıştı → orkestraya gitmez.
    k.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 'gorev-1', 0, 'g', '', 'bitti')");
    k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at)
      VALUES ('r9', 's1', 1, 'claude', 'h', '/yok', 'x', 'bitti', ?)`, k.zaman.simdi + 60_000);
    const bayat: TelYuk = { tur: 'is.yanitla', islemId: kimlikUret(), gorevId: 'gorev-1', metin: 'eski cevap' };
    await isle(bayat);
    expect(await sonuc(bayat.islemId)).toMatchObject([{ durum: 'ret', kod: 'surdurulemez', mesaj: expect.stringContaining('yeniden çalıştı') }]);
    expect(yanitla).toHaveBeenCalledTimes(2);
  });

  it('masaüstünden yeniden açılan telefon işi ikinci bitişte yeniden is.sonuc ve yeni anahtarlı push alır', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
    const p256dh = b64e(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
    k.db.run('UPDATE mobil_cihaz SET push_endpoint = ?, push_p256dh = ?, push_auth = ? WHERE id = ?',
      'https://fcm.googleapis.com/fcm/send/x', p256dh, b64e(rastgeleBaytlar(16)), tel.id);
    await k.baglan();
    const gonder: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'Kayıt akışı ekle', kaynak: 'elle' };
    k.role.tmEkle(await tel.zarf(gonder, macX, k.zaman.simdi));
    for (let i = 0; i < 300 && k.gm.planla.mock.calls.length === 0; i++) await akit(2);
    await k.kopru.bekle();
    const pushlar = () => k.role.cerceveler.filter((c) => c.t === 'push.simdi') as { oge: { pushId: string } }[];
    const tur = async (gorevDurumu: string, kosu: { id: string; deneme: number; durum: string }, olayTuru: string, push: number) => {
      k.db.run('UPDATE task SET status = ? WHERE id = ?', gorevDurumu, 'gorev-1');
      k.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at)
        VALUES (?, 's1', ?, 'claude', 'h', '/yok', 'x', ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status`,
      kosu.id, kosu.deneme, kosu.durum, k.zaman.simdi);
      k.yayinci.yay({ type: olayTuru, ts: k.zaman.simdi, gorevId: 'gorev-1', calisanId: 'g' } as never);
      await k.zaman.ilerle(OLAY_OBEK_MS);
      await k.kopru.bekle();
      for (let i = 0; i < 100 && pushlar().length < push; i++) await akit(2);
    };
    k.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 'gorev-1', 0, 'g', '', 'bitti')");
    await tur('bitti', { id: 'r1', deneme: 1, durum: 'bitti' }, 'gorev.bitti', 1);
    expect(k.db.get("SELECT bitti_bildirildi FROM mobil_is WHERE gorev_id = 'gorev-1'")).toEqual({ bitti_bildirildi: 1 });
    // Masaüstü yanıtı: telefon köprüsünden geçmeden görev yeniden sürer.
    await tur('suruyor', { id: 'r2', deneme: 2, durum: 'calisiyor' }, 'gorev.basladi', 1);
    expect(k.db.get("SELECT son_asama, bitti_bildirildi FROM mobil_is WHERE gorev_id = 'gorev-1'")).toEqual({ son_asama: 'calisiyor', bitti_bildirildi: 0 });
    IS_SORUSU_GONDER.acik = true; // Cep yayınlandıktan sonraki davranış (bayrak kapalıyken soru gitmez)
    k.db.run("INSERT INTO event(run_id, seq, ts, type, payload) VALUES ('r2', 1, 1, 'done', ?)", JSON.stringify({ type: 'done', rapor: 'Hangi yol?', soru: SORU }));
    await tur('bitti', { id: 'r2', deneme: 2, durum: 'bitti' }, 'gorev.bitti', 2);
    const sonuclar = (await k.yukler(tel, macEd)).filter((y) => y.tur === 'is.sonuc');
    expect(sonuclar).toHaveLength(2);
    // İkinci turun son done olayı seçenekli soru taşıyordu: telefona gider.
    expect(sonuclar[1]).toMatchObject({ soru: SORU });
    expect(sonuclar[0]).not.toHaveProperty('soru');
    expect(pushlar()).toHaveLength(2);
    expect(pushlar()[0]?.oge.pushId).not.toBe(pushlar()[1]?.oge.pushId);
  });
});

describe('sonSoru', () => {
  it('kayıt modunda soru gönderilmez', async () => {
    const k = kopruTestKur();
    t = k;
    const { sonSoru } = await import('../../src/mobil/isler.js');
    k.db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('g', 0, 'kullanici', 'x', 'gm', 'bitti')");
    k.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s', 'g', 0, 'c', '', 'bitti')");
    k.db.run("INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status) VALUES ('r', 's', 1, 'claude', 'h', '/', 'x', 'bitti')");
    k.db.run("INSERT INTO event(run_id, seq, ts, type, payload) VALUES ('r', 1, 1, 'done', ?)", JSON.stringify({ rapor: 'x', soru: SORU }));
    expect(sonSoru(k.db, 'g')).toEqual(SORU);
    k.db.run("INSERT INTO event(run_id, seq, ts, type, payload) VALUES ('r', 2, 2, 'done', ?)", JSON.stringify({ rapor: 'cevaplandı' }));
    expect(sonSoru(k.db, 'g')).toBeUndefined();
  });
});
