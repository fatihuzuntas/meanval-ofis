import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { redact, type GorevOlusturParams, type GorevYonlendirParams, type RouterPlani } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { profilOku } from '../../src/orkestrasyon/profil.js';
import type { OrkestraSecenekleri } from '../../src/orkestrasyon/servis.js';
import { yanitOku, yanitPromptu, yonlendirmePromptu } from '../../src/orkestrasyon/yanit.js';
import { Zincir } from '../../src/orkestrasyon/zincir.js';
import { bekle, durum, geciciDizin, kayit, kur, SAHTE_SIR, SahteAdaptor, SIR_DESENI, type Kurulum, type SahteSenaryo } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const tamam = (): SahteSenaryo => ({ oturumId: 'o1', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'Tamamlandı.' }] });
const asili = { oturumId: 'o1', asili: true, olaylar: [{ type: 'started' }] } satisfies SahteSenaryo;
const mesaj = 'Önce doğrulama yap';
const kosuSayisi = () => k!.db.get('SELECT COUNT(*) AS n FROM run');
const gorevDurumu = (id: string) => k!.servis.depo.gorev(id)?.status;
const raporOku = (id: string) => readFile(join(dizin, 'veri', 'ciktilar', id, 'rapor.md'), 'utf8');

function tasiyici(id: 'claude' | 'codex', ilk: SahteSenaryo = asili): SahteAdaptor {
  return new SahteAdaptor(id, (t) => t.resumeSessionId === undefined ? ilk : tamam());
}

async function gorevBaslat(adaptor: SahteAdaptor, p: Partial<GorevOlusturParams> = {}, ek?: Partial<OrkestraSecenekleri>) {
  k = await kur(dizin, kayit(adaptor), ek);
  await k.servis.baslat();
  const { gorevId, kosuId } = await k.servis.olustur({ calisanId: adaptor.id === 'codex' ? 'kukla' : 'yazar', prompt: 'iş', ...p });
  return { gorevId, kosuId };
}

describe('gorev.yonlendir', () => {
  it('sert yolda Codex koşusu iptal edilir ve yanıt aynı oturumda yeni koşuyla tamamlanır', async () => {
    const codex = tasiyici('codex');
    const s = await gorevBaslat(codex);
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    const y = await k!.servis.yonlendir({ ...s, mesaj });
    expect(y).toMatchObject({ gorevId: s.gorevId, oncekiKosuId: s.kosuId, yol: 'yeni_kosu' });
    expect(y.kosuId).not.toBe(s.kosuId);
    expect(durum(k!.db, s.kosuId)).toBe('iptal');
    expect(await yanitOku(k!.servis.kosularDizini, y.kosuId)).toBe(mesaj);
    await bekle(() => gorevDurumu(s.gorevId) === 'bitti');
    expect(k!.servis.depo.kosu(y.kosuId)).toMatchObject({ attempt: 2, session_id: 'o1' });
    expect(codex.tanimlar[1]).toMatchObject({ prompt: yanitPromptu(mesaj, 'codex'), resumeSessionId: 'o1' });
    expect(await raporOku(s.gorevId)).toContain(`### Kullanıcının yanıtı\n\n> ${mesaj}`);
  });

  it('eşzamanlı iki istekte tek devam koşusu oluşturur', async () => {
    const s = await gorevBaslat(tasiyici('codex'));
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    const [birinci, ikinci] = await Promise.allSettled([
      k!.servis.yonlendir({ ...s, mesaj }), k!.servis.yonlendir({ ...s, mesaj: 'İkinci istek' }),
    ]);
    expect(birinci).toMatchObject({ status: 'fulfilled', value: { yol: 'yeni_kosu' } });
    expect(ikinci).toMatchObject({ status: 'rejected', reason: { kod: 'devam_edilemez' } });
    expect(kosuSayisi()).toEqual({ n: 2 });
  });

  it('oturum açılmadan koşuyu kesmez', async () => {
    const s = await gorevBaslat(tasiyici('codex', { asili: true, olaylar: [{ type: 'started' }] }));
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    await expect(k!.servis.yonlendir({ ...s, mesaj })).rejects.toMatchObject({
      kod: 'devam_edilemez', message: expect.stringContaining('henüz oturum açmadı'),
    });
    expect(durum(k!.db, s.kosuId)).toBe('calisiyor');
    expect(kosuSayisi()).toEqual({ n: 1 });
  });

  it('ofisDur kapısı kesmeden önce çalışır ve yineDeCalistir ile geçilir', async () => {
    const s = await gorevBaslat(tasiyici('claude'));
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    const simdi = Date.now();
    k!.db.run(
      `INSERT INTO account_state(account_id, health, windows_json, observed_at, source) VALUES ('claude-ana', 'hazir', ?, ?, 'kosu')`,
      JSON.stringify({ seven_day: { kullanim: 0.95, sifirlanma: simdi + 86_400_000, durum: 'allowed_warning', ts: simdi } }), simdi,
    );
    await expect(k!.servis.yonlendir({ ...s, mesaj })).rejects.toMatchObject({ kod: 'ofis_dur' });
    expect(durum(k!.db, s.kosuId)).toBe('calisiyor');
    const y = await k!.servis.yonlendir({ ...s, mesaj, yineDeCalistir: true });
    expect(y).toMatchObject({ yol: 'yeni_kosu', oncekiKosuId: s.kosuId });
    expect(durum(k!.db, s.kosuId)).toBe('iptal');
  });

  it.each([
    { ad: 'kayıt başka istemcide external olursa', hazirla: (kosuId: string) => {
      k!.db.run(`UPDATE run SET status = 'external' WHERE id = ?`, kosuId);
    }, kod: 'devam_edilemez', metin: 'Koşu durumu değişti' },
    { ad: 'kapanan koşunun maliyeti kota sınırını aşarsa', hazirla: () => {
      const simdi = Date.now();
      k!.db.run(
        `INSERT INTO account_state(account_id, health, windows_json, observed_at, source) VALUES ('claude-ana', 'hazir', ?, ?, 'kosu')`,
        JSON.stringify({ seven_day: { kullanim: 0.95, sifirlanma: simdi + 86_400_000, durum: 'allowed_warning', ts: simdi } }), simdi,
      );
    }, kod: 'ofis_dur', metin: '' },
  ])('sert kesmeden sonra $ad devam açılmaz', async ({ hazirla, kod, metin }) => {
    const s = await gorevBaslat(tasiyici('claude'));
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    const calisan = k!.servis['calisan'](s.kosuId)!;
    const durdur = calisan.durdur.bind(calisan);
    vi.spyOn(calisan, 'durdur').mockImplementation(async (neden) => {
      await durdur(neden);
      hazirla(s.kosuId);
    });
    await expect(k!.servis.yonlendir({ ...s, mesaj })).rejects.toMatchObject({ kod, message: expect.stringContaining(metin) });
    expect(kosuSayisi()).toEqual({ n: 1 });
  });

  it('koşu bitmişse aynı göreve yanıt verir', async () => {
    const codex = tasiyici('codex', tamam());
    const s = await gorevBaslat(codex);
    await bekle(() => gorevDurumu(s.gorevId) === 'bitti');
    const y = await k!.servis.yonlendir({ ...s, mesaj });
    expect(y).toMatchObject({ yol: 'yeni_kosu', oncekiKosuId: s.kosuId });
    expect(durum(k!.db, s.kosuId)).toBe('bitti');
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');
    expect(codex.tanimlar[1]?.prompt).toBe(yanitPromptu(mesaj, 'codex'));
  });

  it('ön kapı beklerken koşu doğal bitiş yaparsa kesmeden yanıt koşusu açar', async () => {
    const codex = tasiyici('codex', tamam());
    const bitir = Promise.withResolvers<void>();
    const iptal = vi.fn();
    const baslat = codex.baslat.bind(codex);
    vi.spyOn(codex, 'baslat').mockImplementation((tanim, yay) => {
      const tutamac = baslat(tanim, yay);
      if (tanim.resumeSessionId !== undefined) return tutamac;
      return { ...tutamac, iptal: async () => { iptal(); bitir.resolve(); await tutamac.iptal(); },
        bitti: tutamac.bitti.then(async (sonuc) => { await bitir.promise; return sonuc; }) };
    });
    const s = await gorevBaslat(codex, { yetenek: 'dokuman' }, {
      yetenekOnKosulu: async (_id, profil) => {
        if (profil.model === 'gpt-6.2-sol') {
          bitir.resolve();
          await bekle(() => durum(k!.db, codex.tanimlar[0]!.runId) === 'bitti');
        }
        return { izin: true, probeId: 'sahte-probe', durum: 'hazir', gerekce: 'hazır', elleDevam: null };
      },
    });
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    const y = await k!.servis.yonlendir({ ...s, mesaj, model: 'gpt-6.2-sol' });
    expect(y).toMatchObject({ yol: 'yeni_kosu', oncekiKosuId: s.kosuId });
    expect(durum(k!.db, s.kosuId)).toBe('bitti');
    expect(iptal).not.toHaveBeenCalled();
  });

  it('bayat koşuyu, finans görevini ve slash komutunu reddeder', async () => {
    const s = await gorevBaslat(tasiyici('claude', { ...asili, yumusak: true }));
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    await expect(k!.servis.yonlendir({ ...s, kosuId: 'bayat', mesaj })).rejects.toMatchObject({ kod: 'devam_edilemez', message: 'Koşu değişti' });
    await expect(k!.servis.yonlendir({ ...s, mesaj: '/compact' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    const uzunKomut = `/compact ${SAHTE_SIR}${'a'.repeat(500)}`;
    expect(redact(uzunKomut).length).toBeLessThan(500);
    await expect(k!.servis.yonlendir({ ...s, mesaj: uzunKomut })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    k!.servis.depo.gorevEkle('finans-gorevi', 'iş', 'yazar', Date.now(), 'finans');
    await expect(k!.servis.yonlendir({ gorevId: 'finans-gorevi', mesaj })).rejects.toMatchObject({ kod: 'devam_edilemez' });
    expect(durum(k!.db, s.kosuId)).toBe('calisiyor');
  });

  it('yumuşak yolda aynı koşuya redakte yönlendirme gider ve rapora ara mesaj olarak yazılır', async () => {
    const claude = tasiyici('claude', { ...asili, yumusak: true });
    const s = await gorevBaslat(claude);
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    const metin = `${mesaj} ${SAHTE_SIR}`;
    const redakte = redact(metin);
    const y = await k!.servis.yonlendir({ ...s, mesaj: metin });
    expect(y).toEqual({ gorevId: s.gorevId, kosuId: s.kosuId, oncekiKosuId: null, durum: 'calisiyor', yol: 'canli' });
    expect(kosuSayisi()).toEqual({ n: 1 });
    expect(claude.kesmeler).toEqual([yonlendirmePromptu(redakte)]);
    expect(claude.kesmeler[0]).not.toMatch(SIR_DESENI);
    k!.servis.iptal({ gorevId: s.gorevId });
    await bekle(() => durum(k!.db, s.kosuId) === 'iptal');
    expect(await raporOku(s.gorevId)).toContain(`### Kullanıcının ara mesajı\n\n> ${redakte}`);
  });

  it.each([
    { ad: 'adaptör yumuşak kesmeyi reddederse', yumusak: false, p: {}, istek: {}, kayitModu: false, kesme: 1 },
    { ad: 'model seçilirse', yumusak: true, p: {}, istek: { model: 'opus' }, kayitModu: false, kesme: 0 },
    { ad: 'özel görevde', yumusak: true, p: { sensitivity: 'ozel' }, istek: {}, kayitModu: false, kesme: 0 },
    { ad: 'kayıt modunda', yumusak: true, p: {}, istek: {}, kayitModu: true, kesme: 0 },
  ] satisfies Array<{
    ad: string; yumusak: boolean; p: Partial<GorevOlusturParams>; istek: Partial<GorevYonlendirParams>; kayitModu: boolean; kesme: number;
  }>)('$ad sert yolu kullanır', async ({ yumusak, p, istek, kayitModu, kesme }) => {
    const claude = tasiyici('claude', { ...asili, yumusak });
    const s = await gorevBaslat(claude, p);
    if (kayitModu) await k!.servis.ekler.baslat(() => true);
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    const y = await k!.servis.yonlendir({ ...s, mesaj, ...istek });
    expect(y).toMatchObject({ yol: 'yeni_kosu', oncekiKosuId: s.kosuId });
    expect(durum(k!.db, s.kosuId)).toBe('iptal');
    expect(claude.kesmeler).toHaveLength(kesme);
    if (istek.model) expect(await profilOku(k!.servis.kosularDizini, y.kosuId)).toMatchObject({ model: istek.model });
  });

  it('yeni modele yetenek kapısı izin vermezse çalışan koşu kesilmez', async () => {
    const claude = tasiyici('claude', { ...asili, yumusak: true });
    const s = await gorevBaslat(claude, { yetenek: 'dokuman' }, {
      yetenekOnKosulu: async (_id, profil) => profil.model === 'fable'
        ? { izin: true, probeId: 'sahte-probe', durum: 'hazir', gerekce: 'hazır', elleDevam: null }
        : { izin: false, durum: 'baglanti_gerekli', gerekce: 'yoklama yok', elleDevam: null },
    });
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    await expect(k!.servis.yonlendir({ ...s, mesaj, model: 'opus' })).rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
    expect(durum(k!.db, s.kosuId)).toBe('calisiyor');
    expect(kosuSayisi()).toEqual({ n: 1 });
    expect(claude.kesmeler).toHaveLength(0);
  });

  it('zincirin ara adımı sert yolda yeniden çalışır, ardından zincir ilerler', async () => {
    const codex = tasiyici('codex');
    const claude = new SahteAdaptor('claude', tamam);
    k = await kur(dizin, kayit(codex, claude), {
      yetenekOnKosulu: async () => ({ izin: true, probeId: 'sahte-probe', durum: 'hazir', gerekce: 'hazır', elleDevam: null }),
    });
    await k.servis.baslat();
    const { db, servis, yazici } = k;
    const zincir = new Zincir({ servis, db, olayYaz: (o) => yazici.yaz(o) });
    const plan: RouterPlani = { ozet: 'İki adım', adimlar: [
      { birim: 'kukla', gorev: 'İlk adım', yetenek: 'dokuman', profilId: 'codex' },
      { birim: 'yazar', gorev: 'İkinci adım', yetenek: 'dokuman', profilId: 'claude' },
    ] };
    const { gorevId } = await zincir.olustur({ prompt: 'iş', plan, kaynak: 'router', onayBekle: false, routerCagrisi: 1 });
    await bekle(() => servis.depo.gorevSonKosusu(gorevId)?.status === 'calisiyor');
    const kosuId = servis.depo.gorevSonKosusu(gorevId)!.id;
    const y = await servis.yonlendir({ gorevId, kosuId, mesaj });
    expect(y).toMatchObject({ yol: 'yeni_kosu', oncekiKosuId: kosuId });
    expect(durum(db, kosuId)).toBe('iptal');
    await bekle(() => gorevDurumu(gorevId) === 'bitti');
    expect(zincir.ozet(gorevId, 1).adimlar.map((a) => a.durum)).toEqual(['bitti', 'bitti']);
    expect(codex.tanimlar).toHaveLength(2);
    expect(claude.tanimlar[0]?.prompt).toContain('Tamamlandı.');
  });
});
