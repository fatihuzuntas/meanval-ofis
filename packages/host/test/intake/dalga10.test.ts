// Dalga 10 (astra 1, 2, 3, 9): Unicode rakam/para maskesi son istemde, hizmet etiketi ve fiyata dahil kararı
// cihazda, eski biçimli çalışan mesajı sağlayıcı geçmişinden çıkar, bedelli hizmet satırında tür çelişkisi reddi.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INTAKE_SORU_METINLERI, type IntakeTaslagi } from '@ofis/contracts';
import { dbAc, type Db } from '../../src/db.js';
import { IntakeCikarimi } from '../../src/intake/cikarim.js';
import { TUTAR_GIZLI, hizmetTutarlariniGeriKoy, istemTaslagi } from '../../src/intake/finans.js';
import { IntakeOturumlari, SqliteIntakeOturumDeposu } from '../../src/intake/oturum.js';
import { bosTaslak } from '../../src/intake/taslak.js';
import { istemUret } from '../../src/intake/talimat.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { SIMDI, bos, cevap, sahteClaude, servis } from './yardimci.js';

let kok = '';
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'intake-d10-')); });
afterEach(() => { rmSync(kok, { recursive: true, force: true }); });

/** astra.md 1. bulgudaki ifadelerin tamamı. */
const ORNEKLER = ['４５０００ ₺', '١٥٠٠ TL', 'Ⅻ EUR', 'Bütçe kırk beş', 'Ödeme birimi €', 'Bedel 2123456789 TL'];
const SIZINTI = /[\p{N}\p{Sc}]|(?<!\p{L})(?:kırk|beş|tl|eur|ｔｌ)(?!\p{L})/iu;

/** İstemdeki kullanıcı/çalışan metni: "Önceki konuşma" başlığından sona kadar. */
function konusmaBolumu(istem: string): string {
  const i = istem.indexOf('Önceki konuşma');
  expect(i).toBeGreaterThan(-1);
  return istem.slice(i);
}

function taslakJson(istem: string): Record<string, { deger?: unknown; durum: string }> {
  const satir = istem.split('\n\n').find((p) => p.startsWith('Taslağın şimdiki hâli (JSON):\n'));
  return JSON.parse(String(satir).slice('Taslağın şimdiki hâli (JSON):\n'.length)) as Record<string, { deger?: unknown; durum: string }>;
}

describe('astra 1: Unicode rakam, para sembolü ve finans sözcüğü son istemde sızmaz', () => {
  it.each(ORNEKLER)('"%s" geçmişte, son mesajda ve taslak metninde maskelenir', (ifade) => {
    const taslak = bosTaslak() as IntakeTaslagi & Record<string, unknown>;
    (taslak as unknown as Record<string, unknown>)['aciklama'] = { deger: ifade, kaynak: 'kullanici', durum: 'dolu' };
    const istem = istemUret(taslak, [{ rol: 'kullanici', metin: ifade }], ifade, SIMDI);
    const konusma = konusmaBolumu(istem);
    expect(konusma).toContain(TUTAR_GIZLI);
    expect(konusma).not.toMatch(SIZINTI);
    const aciklama = String(taslakJson(istem)['aciklama']?.deger);
    expect(aciklama).toContain(TUTAR_GIZLI);
    expect(aciklama).not.toMatch(SIZINTI);
  });

  it('finans bağlamı olmayan telefon korunur, aynı cümlede para varsa korunmaz', () => {
    const istem = istemUret(bosTaslak(), [], 'telefon 0212 345 67 89 olsun', SIMDI);
    expect(konusmaBolumu(istem)).toContain('0212 345 67 89');
    const finansli = istemUret(bosTaslak(), [], 'telefon 0212 345 67 89, ücret de belli', SIMDI);
    expect(konusmaBolumu(finansli)).not.toMatch(/\p{N}/u);
  });
});

const hizmet = (key: string, ek: object = {}) => ({
  key, type: 'hosting' as const, label: 'Hosting', provider: null, periodStart: null, periodEnd: null,
  tutarKurus: null as number | null, paraBirimi: null as string | null, ...ek,
});

describe('astra 2: hizmet etiketi ve fiyata dahil kararı isteme girmez', () => {
  it('istem taslağında hizmet yalnız seçilmiş alanlardan kurulur, fiyata dahil yalnız durum', () => {
    const taslak = structuredClone(bosTaslak()) as unknown as Record<string, unknown>;
    taslak['yenilenenHizmetler'] = { kaynak: 'kullanici', durum: 'dolu', deger: [
      hizmet('h1', { label: 'Hosting – dövizle peşin', provider: 'Peşin Döviz AŞ', tutarKurus: 120_000, paraBirimi: 'USD' }),
    ] };
    taslak['hizmetFiyataDahil'] = { deger: false, kaynak: 'kullanici', durum: 'dolu' };
    const istem = istemUret(taslak as unknown as IntakeTaslagi, [], 'iletişim sonra', SIMDI);
    expect(istem).not.toMatch(/dövizle|peşin|USD|120/iu);
    const j = taslakJson(istem);
    expect(j['hizmetFiyataDahil']).toEqual({ durum: 'dolu' });
    expect(istemTaslagi(taslak as unknown as IntakeTaslagi)['yenilenenHizmetler']).toEqual({
      kaynak: 'kullanici', durum: 'dolu', deger: [{ key: 'h1', type: 'hosting', periodStart: null, periodEnd: null }],
    });
  });

  it('formdan girilen etiket sonraki turun istemine (taslak ya da çalışan sorusu) girmez', async () => {
    const { query, oturumlar } = servis(kok, cevap(bos()));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: {
      yenilenenHizmetler: [hizmet('h1', { label: 'Hosting – dövizle peşin', tutarKurus: -5, paraBirimi: 'USD' })],
      hizmetFiyataDahil: false,
    } });
    await oturumlar.yanitla({ oturumId, mesaj: 'e-posta sonra gelecek' });
    const istem = String(query.mock.calls[0]?.[0].prompt);
    expect(istem).not.toMatch(/dövizle|peşin|USD/iu);
    expect(taslakJson(istem)['hizmetFiyataDahil']).toEqual({ durum: 'dolu' });
  });
});

describe('astra 3: güvenli işaretsiz eski çalışan mesajı sağlayıcı geçmişinden çıkar', () => {
  let db: Db;
  beforeEach(() => { db = dbAc(join(kok, 'ofis.db')); migrationUygula(db); });
  afterEach(() => { db.kapat(); });

  it('eski biçimde saklanmış oturum yükseltildiğinde ayrıntılı finans sorusu isteme girmez', async () => {
    const eskiSoru = 'Fiyat TRY ama bazı taksitler USD. Hangi para birimi geçerli? (Ben çevirmem.)';
    const meta = {
      id: 'eski-1', siraNo: 1, olusturuldu: SIMDI, guncellendi: SIMDI, mod: 'model', ozet: '', sorular: [],
      mesajlar: [{ rol: 'kullanici', metin: 'web sitesi işi' }, { rol: 'calisan', metin: eskiSoru }],
    };
    db.run(`INSERT INTO intake_session (id, status, draft_json, missing_json, created_at, updated_at, session_json)
      VALUES ('eski-1', 'taslak', ?, '[]', ?, ?, ?)`, JSON.stringify(bosTaslak()), SIMDI, SIMDI, JSON.stringify(meta));
    const { query, adaptor } = sahteClaude(cevap(bos({ sorular: [{ alan: 'email', soru: INTAKE_SORU_METINLERI.email }] })), cevap(bos()));
    const cikarim = new IntakeCikarimi({ adaptor, hesapId: 'hesap-1', calisanId: 'intake', cwd: kok, simdi: () => SIMDI });
    const oturumlar = new IntakeOturumlari({ cikarim, depo: new SqliteIntakeOturumDeposu(db), simdi: () => SIMDI });

    await oturumlar.yanitla({ oturumId: 'eski-1', mesaj: 'iletişim e-postası sonra gelecek' });
    const ilk = String(query.mock.calls[0]?.[0].prompt);
    expect(ilk).not.toMatch(/USD|TRY|taksit/u);
    expect(ilk).toContain('web sitesi işi');

    // Yeni üretilen (sabit metinli) çalışan soruları sonraki turda geçmişte kalır.
    await oturumlar.yanitla({ oturumId: 'eski-1', mesaj: 'telefon da sonra' });
    const ikinci = String(query.mock.calls[1]?.[0].prompt);
    expect(ikinci).toContain('[Çalışan]');
    expect(ikinci).not.toMatch(/USD|TRY|taksit/u);
    expect(Object.values(INTAKE_SORU_METINLERI).some((s) => ikinci.includes(s))).toBe(true);
  });
});

describe('astra 9: bedelli hizmet satırında tür çelişkisi ve belirsiz eşleşme', () => {
  const onceki = (...satirlar: ReturnType<typeof hizmet>[]) => {
    const t = structuredClone(bosTaslak()) as unknown as Record<string, unknown>;
    t['yenilenenHizmetler'] = { kaynak: 'kullanici', durum: 'dolu', deger: satirlar };
    return t as unknown as IntakeTaslagi;
  };
  const guncelle = (deger: unknown[]) => [{ alan: 'yenilenenHizmetler', durum: 'dolu' as const, kanit: 'x', deger }];

  it('anahtar eşleşse de tür çelişirse güncelleme reddedilir, bedel taşınmaz', () => {
    const r = hizmetTutarlariniGeriKoy(onceki(hizmet('yillik', { tutarKurus: 120_000, paraBirimi: 'TRY' })),
      guncelle([{ ...hizmet('yillik'), type: 'bakim', label: 'Bakım' }]));
    expect(r.guncellemeler).toEqual([]);
    expect(r.reddedilenler).toEqual([{ alan: 'yenilenenHizmetler', neden: 'hizmet_turu_celisti' }]);
  });

  it('anahtar ve tür eşleşirse yerel etiket korunur (model etiketi görmez)', () => {
    const r = hizmetTutarlariniGeriKoy(onceki(hizmet('yillik', { label: 'Hosting yıllık', tutarKurus: 120_000, paraBirimi: 'TRY' })),
      guncelle([hizmet('yillik', { label: 'Bakım', provider: 'Sağlayıcı' })]));
    expect(r.reddedilenler).toEqual([]);
    expect(r.guncellemeler[0]?.deger).toEqual([
      hizmet('yillik', { label: 'Hosting yıllık', provider: 'Sağlayıcı', tutarKurus: 120_000, paraBirimi: 'TRY' }),
    ]);
  });

  it('tür + etiket birden çok bedelli satıra uyuyorsa eşleşme yapılmaz, mevcut liste korunur', () => {
    const r = hizmetTutarlariniGeriKoy(
      onceki(hizmet('a', { tutarKurus: 100, paraBirimi: 'TRY' }), hizmet('b', { tutarKurus: 200, paraBirimi: 'TRY' })),
      guncelle([hizmet('c'), hizmet('d')]));
    expect(r.guncellemeler).toEqual([]);
    expect(r.reddedilenler).toEqual([{ alan: 'yenilenenHizmetler', neden: 'hizmet_tutari_eslesmedi' }]);
  });

  it('model satırının anahtarı başka (bedelsiz) mevcut satırınsa etiketle bedel çekilmez', () => {
    const r = hizmetTutarlariniGeriKoy(
      onceki(hizmet('a'), hizmet('b', { tutarKurus: 200, paraBirimi: 'TRY' })),
      guncelle([hizmet('a')]));
    expect(r.guncellemeler).toEqual([]);
    expect(r.reddedilenler).toEqual([{ alan: 'yenilenenHizmetler', neden: 'hizmet_tutari_eslesmedi' }]);
  });
});
