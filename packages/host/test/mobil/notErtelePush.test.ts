// Masaüstünde ertelenen/tamamlanan/silinen saatli yapılacak: gerçek not servisi sahte röleye bağlı,
// saat ilerlemeden son push.plan eski zamanı bırakır (yeni zaman ertesi gün aynı İstanbul saati).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { b64e, kimlikUret, rastgeleBaytlar, type AnahtarCifti, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import type { MobilKopruKurulumu } from '../../src/mobil/index.js';
import { notlarServisiKur, type NotlarServisi } from '../../src/kisisel/notlar/servis.js';
import { kasaKur } from '../kisisel/notlar/kurulum.js';
import { akit, kopruTestKur, type SahteTelefon, type TestKurulumu } from './sahteRole.js';

// BASLANGIC = 2026-11-23 11:00 İstanbul; öğe 14:30 İstanbul.
const ESKI = Date.parse('2026-11-23T11:30:00Z');
const YENI = Date.parse('2026-11-24T11:30:00Z');
const SONRAKI = Date.parse('2026-11-25T11:30:00Z');

let dizin: string;
let kasa: ReturnType<typeof kasaKur>;
let notlar: NotlarServisi;
let t: TestKurulumu;
let tel: SahteTelefon;
let mac: { macEd: string; macX: string };

beforeEach(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'not-push-'));
  kasa = kasaKur(join(dizin, 'k.db'));
  let kopru: { pushYenile(): void } | null = null;
  notlar = notlarServisiKur({
    kasa: () => kasa, ayar: () => ({ etkin: true }), simdi: () => t.zaman.saat(), degisti: () => kopru?.pushYenile(),
  });
  const takvim = { etkinMi: () => false };
  t = kopruTestKur({ ek: { kisiselMk: { notlar, takvim } as unknown as MobilKopruKurulumu['kisiselMk'] } });
  kopru = t.kopru;
  const h = await t.hazirla();
  tel = h.tel;
  mac = { macEd: h.macEd, macX: h.macX };
  await t.baglan();
});

afterEach(() => {
  t.kopru.baglanti.kapat();
  t.db.kapat();
  kasa.db.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

async function gonder(yuk: TelYuk): Promise<void> {
  t.role.tmEkle(await tel.zarf(yuk, mac.macX, t.zaman.simdi));
  for (let i = 0; i < 300; i++) {
    if ((await t.yukler(tel, mac.macEd)).some((y: MacYuk) => y.tur === 'islem.sonuc' && y.islemId === yuk.islemId)) return;
    await akit(2);
  }
  throw new Error('sonuç gelmedi');
}

const planlar = () => t.role.cerceveler.flatMap((c) => (c.t === 'push.plan' ? [c.ogeler.map((o) => o.zaman)] : []));

/** `once` sayıdan sonraki ilk push.plan'ı bekler (şifreleme iş parçacığı havuzunda: gerçek süre sınırı). */
async function yeniPlan(once: number): Promise<number[]> {
  const son = Date.now() + 10_000;
  while (Date.now() < son) {
    const p = planlar();
    if (p.length > once) return p.at(-1)!;
    await akit(2);
  }
  throw new Error('push.plan gelmedi');
}

async function abone(): Promise<number[]> {
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
  const uaAcik = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const once = planlar().length;
  await gonder({
    tur: 'push.abone', islemId: kimlikUret(), endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    p256dh: b64e(uaAcik), auth: b64e(rastgeleBaytlar(16)),
  });
  return yeniPlan(once);
}

describe('masaüstü not yazımı push planını yeniler', () => {
  it('erteleme eski zamanı çıkarır, ertesi gün aynı saati ekler; aynı plan yeniden gitmez', async () => {
    const { id } = notlar.kaydet({ tur: 'yapilacak', sinif: 'ozel', baslik: 'NOT-PUSH-KANARYA', vade: '2026-11-23', vadeSaati: '14:30' });
    expect(await abone()).toContain(ESKI);
    const once = planlar().length;
    expect(notlar.ertele(id, 1, '2026-11-24').revizyon).toBe(2);
    const p = await yeniPlan(once);
    expect(p).not.toContain(ESKI);
    expect(p).toContain(YENI);
    // Başlık değişikliği planı değiştirmez: planlayıcı aynı planı bastırır.
    notlar.kaydet({ id, revizyon: 2, tur: 'yapilacak', sinif: 'ozel', baslik: 'Başka', vade: '2026-11-24', vadeSaati: '14:30' });
    // Kuyruk sıralı: sonraki gerçek değişikliğin planı geldiğinde bastırma kararı verilmiştir (süreye bağlı değil).
    notlar.ertele(id, 3, '2026-11-25');
    expect(await yeniPlan(once + 1)).toContain(SONRAKI);
    expect(planlar()).toHaveLength(once + 2);
    expect(JSON.stringify(t.role.cerceveler)).not.toContain('NOT-PUSH-KANARYA');
  });

  it('tamamlama son öğeyi plandan kaldırır', async () => {
    const { id } = notlar.kaydet({ tur: 'yapilacak', sinif: 'ozel', baslik: 'a', vade: '2026-11-23', vadeSaati: '14:30' });
    expect(await abone()).toContain(ESKI);
    const once = planlar().length;
    notlar.tamamla(id, 1, true);
    expect(await yeniPlan(once)).not.toContain(ESKI);
  });

  it('silme son öğeyi plandan kaldırır', async () => {
    const { id } = notlar.kaydet({ tur: 'yapilacak', sinif: 'ozel', baslik: 'a', vade: '2026-11-23', vadeSaati: '14:30' });
    expect(await abone()).toContain(ESKI);
    const once = planlar().length;
    expect(notlar.sil(id)).toBe(true);
    expect(await yeniPlan(once)).not.toContain(ESKI);
  });

  it('köprü canlı değilken yerel yazım yine başarılı', async () => {
    t.kopru.baglanti.kapat();
    const { id } = notlar.kaydet({ tur: 'yapilacak', sinif: 'ozel', baslik: 'a', vade: '2026-11-23', vadeSaati: '14:30' });
    expect(notlar.ertele(id, 1, '2026-11-24').revizyon).toBe(2);
    expect(notlar.liste().ogeler[0]).toMatchObject({ id, vade: '2026-11-24' });
  });
});
