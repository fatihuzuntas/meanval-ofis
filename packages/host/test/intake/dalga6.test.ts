// Dalga 6: kayıt modunda CRM onayı kapalı ve bekleyen listesi sınırlı (F3), önizleme satırları insan dilinde,
// intake sonuçları kayıt modunda yapı bilen sunumdan geçer (kurum sorusu ve satırlar "Meanval" taşımaz).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IntakeDurumuSemasi, IntakeOnizlemeSemasi, SONUC_SOZLESMELERI, type Metod,
} from '@ofis/contracts';
import { cikisaHazirla, SUZGEC_HATASI } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { m1aIntakeMetotlariKaydet, intakeIsleyicileri } from '../../src/intake/rpc.js';
import { govdeAl, makbuzUret, makbuzYanit, onay, secim, taslakAc, testKur } from './m1aYardimci.js';
import { servis } from './yardimci.js';

let kok = '';
const temizlik: (() => void)[] = [];
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'intake-d6-')); });
afterEach(() => {
  for (const fn of temizlik.splice(0).reverse()) fn();
  rmSync(kok, { recursive: true, force: true });
});

const GUN = 86_400_000;
const SIMDI = Date.parse('2026-11-22T22:30:00Z');
const SOZLUK = { Meanval: 'Kurum 1', meanval: 'Kurum 1' };

function m1aKur() {
  const fetchFn = vi.fn<typeof fetch>(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
  const f = testKur(kok, fetchFn);
  const { db, kayit } = f.ac();
  temizlik.push(() => db.kapat());
  const sunucu = new IpcSunucusu({ soketYolu: join(kok, 'x.sock'), token: 'cd'.repeat(32), hostVersion: 'test' });
  const kayitlar = vi.spyOn(sunucu, 'metotKaydet');
  m1aIntakeMetotlariKaydet(sunucu, kayit);
  const baglam = {
    baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
    kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
  };
  const isle = (ad: Metod) => (p: unknown) => {
    const c = kayitlar.mock.calls.find(([a]) => a === ad);
    if (!c) throw new Error(`Kayıt yok: ${ad}`);
    return Promise.resolve(c[1](p, baglam));
  };
  return { db, kayit, sunucu, fetchFn, isle };
}

describe('F3: kayıt modunda CRM onayı kapalı', () => {
  it('intake.kaydet kayit_modu ile reddedilir ve CRM çağrılmaz; Reddet serbest; normal modda onay yazar', async () => {
    const { kayit, sunucu, fetchFn, isle } = m1aKur();
    const id = await taslakAc(kayit);
    const kart = onay(await kayit.onayHazirla(secim(id)));
    sunucu.kayitModu.ayarla(true);
    await expect(isle('intake.kaydet')(kart)).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(isle('intake.onayReddet')(kart)).resolves.toMatchObject({ asama: 'taslak' });

    sunucu.kayitModu.ayarla(false);
    const yeni = onay(await kayit.onayHazirla(secim(id)));
    await expect(isle('intake.kaydet')(yeni)).resolves.toMatchObject({ asama: 'kaydedildi' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('bekleyenler: 7 günden eski onay kartı listelenmez, liste en çok 20; eski belirsiz yazım yine görünür', async () => {
    const { db, kayit } = m1aKur();
    const id = await taslakAc(kayit);
    await kayit.onayHazirla(secim(id));
    db.run('UPDATE intake_session SET updated_at = ? WHERE id = ?', SIMDI - 8 * GUN, id);
    expect(kayit.bekleyenler()).toEqual([]);
    db.run('UPDATE intake_session SET updated_at = ? WHERE id = ?', SIMDI - 6 * GUN, id);
    expect(kayit.bekleyenler().map(o => o.oturumId)).toEqual([id]);

    const kolonlar = db.all<{ name: string }>('PRAGMA table_info(intake_session)')
      .map(k => k.name).filter(k => k !== 'id' && k !== 'mutation_key');
    for (let i = 0; i < 25; i++) {
      db.run(`INSERT INTO intake_session (id, ${kolonlar.join(', ')}) SELECT ?, ${kolonlar.join(', ')} FROM intake_session WHERE id = ?`,
        `kopya-${i}`, id);
    }
    db.run("UPDATE intake_session SET pending_receipt = 1, updated_at = ? WHERE id = 'kopya-0'", SIMDI - 30 * GUN);
    const liste = kayit.bekleyenler();
    expect(liste).toHaveLength(20);
    expect(liste[0]).toMatchObject({ oturumId: 'kopya-0', tekrar: true });
  });
});

describe('önizleme satırları insan dilinde', () => {
  it('normal modda ham alan anahtarı ve durum kodu yok', async () => {
    const { oturumlar } = servis(kok);
    const isle = intakeIsleyicileri({ oturumlar, kayitModu: new KayitModu() });
    const { oturumId } = IntakeDurumuSemasi.parse(await isle['intake.baslat']({}));
    await isle['intake.yanitla']({ oturumId, alanlar: {
      musteriAd: 'Ayşe Yılmaz', mevcutMusteri: false, fiyat: { tutarKurus: 1_500_000, paraBirimi: 'TRY' },
      sayfalar: ['Ana sayfa', 'İletişim'], domain: { alanAdi: 'ornek.test', registrar: null, sahibi: null, bitis: null },
    }, isaretler: { ornekler: 'sonra' } });
    const p = IntakeOnizlemeSemasi.parse(await isle['intake.onizle']({ oturumId }));
    expect(p.satirlar).toContain('Müşteri kimliği: Bilinmiyor');
    expect(p.satirlar).toContain('Müşteri adı: Ayşe Yılmaz (siz yazdınız)');
    expect(p.satirlar).toContain('Mevcut müşteri mi: Hayır (siz yazdınız)');
    expect(p.satirlar).toContain('Kurum: Meanval (çıkarım)');
    expect(p.satirlar).toContain('Sayfalar: Ana sayfa, İletişim (siz yazdınız)');
    expect(p.satirlar).toContain('Örnekler: Sonra');
    const metin = p.satirlar.join('\n');
    expect(metin).not.toMatch(/customerId|musteriAd|bilinmiyor|\[kullanici\]|\[cikarim\]|secim|alanAdi|"/);
  });
});

describe('kayıt modu: yapı bilen intake sunumu', () => {
  const acikMod = () => new KayitModu({ baslangicAcik: true, takmaAdlar: () => SOZLUK });

  function cikis(ad: 'intake.baslat' | 'intake.onizle', mod: KayitModu, sonuc: unknown) {
    const sunum = SONUC_SOZLESMELERI[ad]?.sunum;
    return cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result: sonuc }, baslangic: mod.anlik(), sunum }, mod);
  }

  it('kurum sorusu ve önizleme satırları kayıt görünümünde "Meanval" taşımaz; çıkış şemayı korur', async () => {
    const mod = acikMod();
    const { oturumlar } = servis(kok);
    const isle = intakeIsleyicileri({ oturumlar, kayitModu: mod });
    const { oturumId } = IntakeDurumuSemasi.parse(await isle['intake.baslat']({}));
    // "Diğer" kurum, kurum kimliği yok → kurum sorusu hem sorunlarda hem sorularda.
    const d = await isle['intake.yanitla']({ oturumId, alanlar: {
      musteriAd: 'Ayşe Yılmaz', email: 'ayse@ornek.test', kurum: { secim: 'diger' },
    } });
    expect(IntakeDurumuSemasi.parse(d).sorular.map(s => s.alan)).toContain('kurum');
    expect(JSON.stringify(d)).not.toMatch(/meanval|Ayşe|ayse@/i);
    const p = await isle['intake.onizle']({ oturumId });
    expect(JSON.stringify(p)).not.toMatch(/meanval|Ayşe|ayse@/i);
    expect(IntakeOnizlemeSemasi.parse(p).satirlar).toContain('E-posta: Gizli');

    for (const [ad, sonuc, sema] of [['intake.baslat', d, IntakeDurumuSemasi], ['intake.onizle', p, IntakeOnizlemeSemasi]] as const) {
      const y = cikis(ad, mod, sonuc);
      expect(y).toMatchObject({ ok: true });
      expect((y as { result: unknown }).result).toEqual(sema.parse(sonuc));
    }
  });

  it('kayıt modunda kurulmamış (normal) gövde çıkıştan geçmez: fail-closed', async () => {
    const { oturumlar } = servis(kok);
    const isle = intakeIsleyicileri({ oturumlar, kayitModu: new KayitModu() });
    const { oturumId } = IntakeDurumuSemasi.parse(await isle['intake.baslat']({}));
    const d = await isle['intake.yanitla']({ oturumId, alanlar: { email: 'sizinti@ornek.test' } });
    const p = await isle['intake.onizle']({ oturumId });
    for (const [ad, sonuc] of [['intake.baslat', d], ['intake.onizle', p]] as const) {
      const y = cikis(ad, acikMod(), sonuc);
      expect(y).toMatchObject({ ok: false, hata: SUZGEC_HATASI });
      expect(JSON.stringify(y)).not.toContain('sizinti@');
    }
  });
});
