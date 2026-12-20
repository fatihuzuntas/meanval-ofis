import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IntakeDurumuSemasi, IntakeOnizlemeSemasi, intakeDurumSunumu, intakeOnizlemeSunumu } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Adaptor } from '../../src/adapters/ortak/sozlesme.js';
import { KayitModu, SozlukYokHatasi } from '../../src/cikis/kayitModu.js';
import { IpcHatasi } from '../../src/ipc/sunucu.js';
import { IntakeCikarimi } from '../../src/intake/cikarim.js';
import { IntakeOturumlari } from '../../src/intake/oturum.js';
import { intakeIsleyicileri } from '../../src/intake/rpc.js';
import { SIMDI, bos, cevap, servis } from './yardimci.js';

let cwd = '';
beforeEach(() => { cwd = mkdtempSync(join(tmpdir(), 'intake-rpc-')); });
afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

const MODEL_CEVABI = cevap(bos({
  guncellemeler: [
    { alan: 'musteriAd', deger: 'Ahmet Yılmaz', durum: 'dolu', kanit: 'Ahmet Yılmaz' },
    { alan: 'firma', deger: 'Yılmaz Ltd', durum: 'dolu', kanit: 'Yılmaz Ltd' },
    { alan: 'email', deger: 'ahmet@yilmaz.com.tr', durum: 'dolu', kanit: 'ahmet@yilmaz.com.tr' },
    { alan: 'telefon', deger: '0532 111 22 33', durum: 'dolu', kanit: '0532 111 22 33' },
  ],
  sorular: [{ alan: 'baslik', soru: 'Ahmet Yılmaz için işin başlığı ne olsun?' }],
  ozet: 'Ahmet Yılmaz (Yılmaz Ltd, ahmet@yilmaz.com.tr, 0532 111 22 33)',
}));
const MESAJ = 'Ahmet Yılmaz, Yılmaz Ltd, ahmet@yilmaz.com.tr, 0532 111 22 33 için site';

function kur(mod: KayitModu, ...siralar: (readonly unknown[])[]) {
  const s = servis(cwd, ...siralar);
  return { ...s, isle: intakeIsleyicileri({ oturumlar: s.oturumlar, kayitModu: mod }) };
}

describe('intake RPC', () => {
  it('kayıt modu kapalıyken gerçek adlar görünür', async () => {
    const { isle } = kur(new KayitModu(), MODEL_CEVABI);
    const d = JSON.stringify(await isle['intake.baslat']?.({ mesaj: MESAJ }));
    expect(d).toContain('Ahmet Yılmaz');
    expect(d).toContain('ahmet@yilmaz.com.tr');
  });

  it('kayıt modunda müşteri adı yanıtlarda takma ad; iletişim gizli', async () => {
    const mod = new KayitModu({ takmaAdlar: () => ({ 'Gizli Kişi': 'Takma 1' }), baslangicAcik: true });
    const { isle } = kur(mod, MODEL_CEVABI, cevap(bos({ ozet: 'Ahmet Yılmaz için devam' })));
    const baslat = await isle['intake.baslat']?.({ mesaj: MESAJ });
    const metin = JSON.stringify(baslat);
    for (const sizinti of ['Ahmet', 'Yılmaz', 'ahmet@yilmaz.com.tr', '0532 111 22 33']) expect(metin).not.toContain(sizinti);
    expect(metin).toContain('Müşteri 1');
    expect(metin).toContain('Firma 1');
    const oturumId = (baslat as { oturumId: string }).oturumId;

    const yanit = JSON.stringify(await isle['intake.yanitla']?.({ oturumId, mesaj: 'devam' }));
    expect(yanit).not.toContain('Yılmaz');
    const onizle = JSON.stringify(await isle['intake.onizle']?.({ oturumId }));
    expect(onizle).not.toMatch(/Ahmet|Yılmaz|yilmaz\.com|0532/);
    expect(onizle).toContain('E-posta: Gizli');
  });

  it('istek sırasında kayıt modu açılırsa yanıt yine gizlenir; sözlük yoksa fail-closed', async () => {
    const mod = new KayitModu({ takmaAdlar: () => ({}) });
    const { isle, query } = kur(mod, MODEL_CEVABI);
    query.mockImplementationOnce(() => { mod.ayarla(true); throw new Error('sahte'); });
    // İlk çağrı hata verir (form'a düşer); mod açıldı → yanıt maskeli.
    const d = JSON.stringify(await isle['intake.baslat']?.({ mesaj: MESAJ }));
    expect(d).not.toContain('0532 111 22 33');
    expect(d).not.toContain('ahmet@yilmaz.com.tr');

    const sozluksuz = new KayitModu({ baslangicAcik: true });
    const k2 = kur(sozluksuz, MODEL_CEVABI);
    await expect(k2.isle['intake.baslat']?.({ mesaj: MESAJ })).rejects.toBeInstanceOf(SozlukYokHatasi);
  });

  it('intake.kaydet M1\'de; geçersiz parametre reddedilir; bilinmeyen oturum IpcHatasi', async () => {
    const { isle } = kur(new KayitModu());
    await expect(isle['intake.kaydet']?.({ oturumId: 'x', hash: 'h' })).rejects.toMatchObject({ kod: 'm1de' });
    await expect(isle['intake.baslat']?.({ mesaj: '' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(isle['intake.yanitla']?.({ oturumId: 'x' })).rejects.toBeInstanceOf(IpcHatasi);
    await expect(isle['intake.yanitla']?.({ oturumId: 'yok', mesaj: 'a' })).rejects.toMatchObject({ kod: 'oturum_yok' });
    await expect(isle['intake.onizle']?.({ oturumId: 'yok' })).rejects.toMatchObject({ kod: 'oturum_yok' });
  });
});

function agac(kok: string): string[] {
  return readdirSync(kok, { recursive: true }).map((a) => `${String(a)}:${statSync(join(kok, String(a))).size}`).sort();
}

describe('sohbet yazma yapmaz', () => {
  it('sahte adaptör: araçsız, kalkansız, boş dizin; çalışma dizini ve intake kaynakları temiz', async () => {
    const tanimlar: unknown[] = [];
    const adaptor = {
      id: 'claude',
      baslat: vi.fn((t: unknown) => {
        tanimlar.push(t);
        return { bitti: Promise.resolve({ durum: 'tamam', rapor: JSON.stringify(bos({ ozet: 'ok' })), cikisKodu: 0, reddedilenler: [] }) };
      }),
    } as unknown as Adaptor;
    const cikarim = new IntakeCikarimi({ adaptor, hesapId: 'h', calisanId: 'c', cwd, simdi: () => SIMDI });
    const oturumlar = new IntakeOturumlari({ cikarim, simdi: () => SIMDI });
    const isle = intakeIsleyicileri({ oturumlar, kayitModu: new KayitModu() });

    const once = agac(cwd);
    const d = await isle['intake.baslat']?.({ mesaj: 'Ali için site, 1.000 TL' }) as { oturumId: string };
    await isle['intake.yanitla']?.({ oturumId: d.oturumId, mesaj: 'devam' });
    await isle['intake.yanitla']?.({ oturumId: d.oturumId, alanlar: { baslik: 'Site' } });
    await isle['intake.onizle']?.({ oturumId: d.oturumId });
    await expect(isle['intake.kaydet']?.({ oturumId: d.oturumId, hash: 'x' })).rejects.toBeDefined();

    expect(agac(cwd)).toEqual(once);
    expect(tanimlar).toHaveLength(2);
    for (const t of tanimlar) {
      expect(t).toMatchObject({ erisim: 'aracsiz', kalkan: false, ekDizinler: [], cwd, tavan: { maxTurns: 1 } });
    }
  });

  it('intake kaynakları fs/ağ/süreç/sqlite içe aktarmaz (statik kanıt)', () => {
    const kok = join(import.meta.dirname, '../../src/intake');
    const yasakli = /from\s+'node:(fs|fs\/promises|net|http|https|http2|dgram|tls|dns|child_process|sqlite|worker_threads)'|from\s+'(fs|net|http|https)'|\bfetch\s*\(|process\.env|executeJavaScript/;
    for (const dosya of readdirSync(kok)) {
      const metin = readFileSync(join(kok, dosya), 'utf8');
      expect(metin, dosya).not.toMatch(yasakli);
      expect(metin.split('\n').length, dosya).toBeLessThanOrEqual(400);
    }
  });
});

describe('D3 kayıt modu', () => {
  const acikMod = () => new KayitModu({ baslangicAcik: true, takmaAdlar: () => ({}) });

  it('taslaktaki alan boş olsa bile model özeti ve sorusu kanarya e-postayı taşımaz', async () => {
    const adres = 'kayit-kanaryasi@ornek.test';
    const { isle } = kur(acikMod(), cevap(bos({
      ozet: `İletişim için ${adres}`, sorular: [{ alan: 'baslik', soru: `${adres} için hangi başlık?` }],
    })));
    const g = IntakeDurumuSemasi.parse(await isle['intake.baslat']({ mesaj: adres }));
    expect(g.taslak.email.deger).toBeNull();
    expect(g.ozet).toBe('');
    expect(g.sorular).toEqual([{ alan: 'baslik', soru: 'İşin başlığı ne olsun?' }]);
    expect(JSON.stringify(g)).not.toContain(adres);
  });

  it('e-posta ve telefon tipli şemadan geçer, “fiyat” adlı kişi anahtarı ve finans gövdesi korunur', async () => {
    const { isle } = kur(acikMod());
    const { oturumId } = IntakeDurumuSemasi.parse(await isle['intake.baslat']({}));
    const form = {
      musteriAd: 'fiyat', email: 'gercek@example.test', telefon: '0532 111 22 33',
      fiyat: { tutarKurus: 123456, paraBirimi: 'TRY' },
      odemePlani: [{ key: 'gizli-taksit', tutarKurus: 112233, vade: null, paraBirimi: 'TRY', aciklama: 'Gizli ödeme' }],
    };
    const d = IntakeDurumuSemasi.parse(await isle['intake.yanitla']({ oturumId, alanlar: form }));
    const p = IntakeOnizlemeSemasi.parse(await isle['intake.onizle']({ oturumId }));
    for (const g of [d, p]) {
      expect(g.taslak.musteriAd.deger).toBe('Müşteri 1');
      expect(g.taslak.fiyat.deger).toBeNull();
      expect(g.taslak.email.deger).toBeNull();
      expect(g.taslak.telefon.deger).toBeNull();
      expect(g.taslak.odemePlani.deger).toBeNull();
      expect(JSON.stringify(g)).not.toMatch(/gercek@example\.test|0532|123456|1\.234,56|112233|gizli-taksit|Gizli ödeme/);
    }
  });

  it('domain, klasör, repo ve Coolify adları taslak ve satırlarda gizlenir', async () => {
    const { isle } = kur(acikMod());
    const { oturumId } = IntakeDurumuSemasi.parse(await isle['intake.baslat']({}));
    const d = IntakeDurumuSemasi.parse(await isle['intake.yanitla']({ oturumId, alanlar: {
      firma: 'Yıldız Yapı',
      domain: { alanAdi: 'yyapi.com.tr', registrar: 'gercek-firma', sahibi: 'gercek-sahip', bitis: null },
      proje: { projeAdi: 'gercek-proje', yerelKlasor: '/tmp/yerel-kanarya', repo: 'hesap/uzak-kanarya', durum: 'aktif' },
      coolifyHedefi: { panelId: 'panel-kanarya', applicationUuid: 'uygulama-kanarya', hedefNotu: 'gizli-not' },
    } }));
    const p = IntakeOnizlemeSemasi.parse(await isle['intake.onizle']({ oturumId }));
    for (const cikis of [d, p]) {
      expect(JSON.stringify(cikis)).not.toMatch(/Yıldız Yapı|yyapi\.com|gercek-|kanarya|gizli-not/);
    }
    expect(p.satirlar).toContain('Alan adı: Gizli');
    expect(p.satirlar).toContain('Proje: Gizli');
    expect(p.satirlar).toContain('Coolify hedefi: Gizli');
  });
});

it('para birimi kanıtsızsa model soru üretmese de kullanıcıya para birimi sorulur', async () => {
  const { isle } = kur(new KayitModu(), cevap(bos({
    guncellemeler: [{ alan: 'fiyat', durum: 'dolu', deger: { tutarKurus: 50000, paraBirimi: 'USD' }, kanit: '500 TL' }],
  })));
  const g = IntakeDurumuSemasi.parse(await isle['intake.baslat']({ mesaj: 'Fiyat 500 TL' }));
  expect(g.sorular).toContainEqual({ alan: 'fiyat', soru: 'Fiyat ve para birimi nedir?' });
});

// Canlı tur 3 küçük gözlem: kayıt modunda dolu alanlar "— Bilinmiyor" görünüyor, "Başlangıç ve ödeme planı eksik"
// uyarısı yanlış çıkıyordu. Dolu ama gizli alan `durum: 'dolu', deger: null, gizli: true` taşır.
it('dolu ama gizli alan dolu ve gizli işaretlenir; boş alan bilinmiyor kalır; sunum kabul eder', async () => {
  const { isle } = kur(new KayitModu({ baslangicAcik: true, takmaAdlar: () => ({}) }));
  const { oturumId } = IntakeDurumuSemasi.parse(await isle['intake.baslat']({}));
  const d = IntakeDurumuSemasi.parse(await isle['intake.yanitla']({ oturumId, alanlar: {
    musteriAd: 'Kanarya Müşteri', baslangic: '2027-01-15',
    odemePlani: [{ key: 'pesin', tutarKurus: 500000, vade: '2027-01-15', paraBirimi: 'TRY', aciklama: 'Kanarya taksit' }],
  } }));
  const p = IntakeOnizlemeSemasi.parse(await isle['intake.onizle']({ oturumId }));
  for (const g of [d, p]) {
    expect(g.taslak.baslangic).toEqual({ deger: null, kaynak: 'kullanici', durum: 'dolu', gizli: true });
    expect(g.taslak.odemePlani).toEqual({ deger: null, kaynak: 'kullanici', durum: 'dolu', gizli: true });
    expect(g.taslak.musteriAd).toEqual({ deger: 'Müşteri 1', kaynak: 'kullanici', durum: 'dolu' });
    expect(g.taslak.fiyat).toEqual({ deger: null, kaynak: 'cikarim', durum: 'bilinmiyor' });
    expect(JSON.stringify(g)).not.toMatch(/Kanarya|2027-01-15|500000/);
  }
  expect(p.satirlar).toContain('Başlangıç: Gizli');
  expect(intakeDurumSunumu(d)).toEqual(d);
  expect(intakeOnizlemeSunumu(p)).toEqual(p);
});
