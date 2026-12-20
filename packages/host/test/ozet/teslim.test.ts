import { FinansServisi } from '../../src/finans/zamanlayici.js';

import { afterEach, expect, it, vi } from 'vitest';
import { finansSnapshotDeposuOlustur } from '../../src/finans/depo.js';
import { aliciOzeti } from '../../src/outbox/politika.js';
import { gunlukOzetKuyrugaAl } from '../../src/ozet/kuyruk.js';
import { bildirimDongusuBaslat } from '../../src/ozet/yasamDongusu.js';
import { TIK_MS } from '../../src/zamanlayici/tik.js';
import { BASLANGIC, GERCEK_AD, SOHBET, kur, telegramBasari } from '../outbox/kurulum.js';

let ortam: ReturnType<typeof kur> | undefined;
afterEach(() => { ortam?.kapat(); ortam = undefined; });

function yerelVeriYaz({ db }: ReturnType<typeof kur>): void {
  db.run(`INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t1', ?, 'kullanici', ?, ?, 'bitti')`,
    BASLANGIC - 1, 'RAPOR_KANARYA https://rapor.test', 'HEDEF_KANARYA');
  for (const idx of [0, 1]) db.run(`
    INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, input_report, status)
    VALUES (?, 't1', ?, 'calisan', 'proje-kuzey', 'GOVDE_KANARYA', 'DIFF_KANARYA', 'bitti')
  `, `s${idx}`, idx);
  db.run(`INSERT INTO proc(id, project_id, profile_id, log_path, status, started_at)
    VALUES ('p1', 'proje-kuzey', 'p1', '/LOG_KANARYA', 'saglikli', ?)`, BASLANGIC - 1);
  finansSnapshotDeposuOlustur(db).basariliKaydet({
    as_of: '2026-11-22T05:59:00Z', business_date: '2026-11-22', services: [], payments: [{
      id: 'pay1', customer_id: 'm1', customer_name: 'MUSTERI_KANARYA', label: 'ODEME_KANARYA',
      due_date: '2026-11-25', status: 'bekliyor', amount: 100, currency: 'TRY',
    }],
  }, BASLANGIC - 1);
}

it('09:00 tıkında yalnız yerel anlıktan özet gönderir ve uyanışta kaçan günleri birleştirir', async () => {
  vi.useFakeTimers();
  const istekler: unknown[] = [];
  const fetchFn = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    istekler.push(JSON.parse(String(init?.body)) as unknown);
    return telegramBasari(istekler.length);
  });
  const o = ortam = kur({ fetchFn });
  const { durum, depo, politika, calisan, yazici, db } = o;
  durum.simdi = BASLANGIC - TIK_MS;
  o.onayla();
  yerelVeriYaz(o);
  const hata = vi.fn();
  const uyanista = vi.fn();
  const durdur = bildirimDongusuBaslat({ depo, politika, yazici, calisan, hata, uyanista, saat: () => durum.simdi });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(uyanista).toHaveBeenCalledTimes(1);
    durum.simdi = BASLANGIC;
    await vi.advanceTimersByTimeAsync(TIK_MS);
    expect(istekler).toEqual([{ chat_id: SOHBET, text: `Günlük özet · 2026-11-22\n\n${GERCEK_AD}\nBiten iş: 1 · Bekleyen iş: 0\nÇalışan uygulama: 1 · Vade: 1\n• proje-kuzey · Aktif · Sorumlu` }]);
    expect(JSON.stringify(istekler)).not.toMatch(/KANARYA|https:|Gizli Müşteri Projesi/);

    durum.simdi += 3 * 86_400_000;
    await vi.advanceTimersByTimeAsync(TIK_MS);
    expect(uyanista).toHaveBeenCalledTimes(2);
    expect(istekler).toHaveLength(2);
    expect(istekler[1]).toMatchObject({ text: expect.stringContaining('Telafi özeti · 2026-11-23 – 2026-11-25') });
    await vi.advanceTimersByTimeAsync(TIK_MS);
    expect(istekler).toHaveLength(2);
    expect(db.all('SELECT ref_id FROM notification_outbox ORDER BY ref_id')).toEqual([{ ref_id: '2026-11-22' }, { ref_id: '2026-11-25' }]);
    expect(hata).not.toHaveBeenCalled();
  } finally {
    await durdur();
    vi.useRealTimers();
  }
});

it('kuyrukta bekleyen adın sızmasını önler, gönderim hazırlığında değişen revizyonu yeniden işler', async () => {
  const istekler: string[] = [];
  const fetchFn = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    istekler.push(String(init?.body));
    return telegramBasari();
  });
  let coz!: () => void;
  const bekle = new Promise<void>((resolve) => { coz = resolve; });
  const o = ortam = kur({ fetchFn, telegramHedefi: (asli) => async () => { await bekle; return asli(); } });
  yerelVeriYaz(o);
  o.onayla();
  const id = gunlukOzetKuyrugaAl(o.depo, o.politika, o.yazici, BASLANGIC)!;
  expect(o.depo.al(id)?.payload_json).toBe('{"ilkGun":"2026-11-22","sonGun":"2026-11-22"}');

  const ilk = o.calisan.tik();
  o.mod.ayarla(true);
  coz();
  await ilk;
  expect(fetchFn).not.toHaveBeenCalled();
  expect(o.depo.al(id)).toMatchObject({ status: 'bekliyor', attempts: 0 });
  o.durum.simdi += TIK_MS;
  await o.calisan.tik();
  expect(istekler).toHaveLength(1);
  expect(istekler[0]).toContain('Kurum A');
  expect(istekler[0]).toContain('Proje A');
  expect(istekler[0]).not.toMatch(/Kuzey Teknoloji|proje-kuzey|KANARYA/);
  expect(o.depo.al(id)?.status).toBe('gonderildi');
});

it('bölünmüş özet ikinci kurumda takılırsa ilk kurumu yinelemeden güncel modla sürer', async () => {
  const istekler: string[] = [];
  const fetchFn = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    istekler.push(String(init?.body));
    if (istekler.length === 2) return Response.json({ ok: false, error_code: 429 }, { status: 429 });
    return telegramBasari(istekler.length);
  });
  const o = ortam = kur({ fetchFn });
  o.ayar.kurumlar.a = { ad: 'Alfa Teknoloji', takmaAd: 'Kurum Alfa' };
  o.ayar.kurumlar.b = { ad: 'Beta Teknoloji', takmaAd: 'Kurum Beta' };
  for (const kurum of ['a', 'b']) {
    for (let i = 0; i < 24; i++) {
      const id = `${kurum}-${i}`;
      o.ayar.projeler ??= {};
      o.ayar.projeler[id] = { kurum, ad: `${kurum} ${i} ${'U'.repeat(72)}`, durum: 'aktif' };
      o.db.run(`INSERT INTO proc(id, project_id, profile_id, log_path, status, started_at)
        VALUES (?, ?, 'p', '/LOG_KANARYA', 'saglikli', ?)`, id, id, BASLANGIC - 1);
    }
  }
  o.onayla();
  const id = gunlukOzetKuyrugaAl(o.depo, o.politika, o.yazici, BASLANGIC)!;
  await o.calisan.tik();
  expect(o.depo.al(id)).toMatchObject({ channel_ref: '1', parca_imleci: 'a', status: 'bekliyor', last_error: 'telegram_429' });
  expect(istekler[0]).toContain('Alfa Teknoloji');
  expect(istekler[1]).toContain('Beta Teknoloji');

  o.mod.ayarla(true);
  o.durum.simdi += TIK_MS;
  await o.calisan.tik();
  expect(istekler).toHaveLength(3);
  expect(istekler[2]).toContain('Kurum Beta');
  expect(istekler[2]).not.toMatch(/Alfa|Beta Teknoloji|LOG_KANARYA/);
  expect(o.depo.al(id)).toMatchObject({ channel_ref: '3', parca_imleci: null, status: 'gonderildi' });
  expect(o.db.get('SELECT COUNT(*) AS n FROM notification_outbox')).toMatchObject({ n: 1 });
});

it('09.00 kontrolü vade üreticisinin aday ve iptallerini kuyruğa uygular, açılışta teslim eder', async () => {
  vi.useFakeTimers();
  const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () => telegramBasari());
  const macGonder = vi.fn(async () => ({ durum: 'teslim' as const, kanalRef: 'mac' }));
  const o = ortam = kur({ fetchFn, mac: () => ({ aliciHash: aliciOzeti('mac', 'yerel'), gonder: macGonder }) });
  o.onayla(['payment_due'], 'mac');
  const simdi = () => o.durum.simdi;
  const eskiAnahtar = 'vade:payment:odeme-1:2026-11-28:7:telegram';
  const eski = o.depo.ekle({
    dedupeKey: eskiAnahtar, channel: 'telegram', topic: 'payment_due',
    refId: 'odeme-1', sensitivity: 'is', policyRevision: o.onayla(['payment_due']),
    payload: { kalanGun: 6 },
  }, BASLANGIC)!;
  const finansServisi = new FinansServisi({ db: o.db, saat: simdi });
  finansSnapshotDeposuOlustur(o.db).basariliKaydet({
    as_of: '2026-11-22T06:00:00.000Z', services: [],
    payments: [{ id: 'odeme-1', customer_id: 'musteri-1', customer_name: 'Sentetik',
      label: 'Taksit', due_date: '2026-11-29', status: 'bekliyor', currency: 'TRY', amount: 100 }],
  }, BASLANGIC);
  const hata = vi.fn();
  const durdur = bildirimDongusuBaslat({
    depo: o.depo, politika: o.politika, yazici: o.yazici, calisan: o.calisan, saat: simdi, finansServisi, hata,
  });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(o.depo.al(eski)?.status).toBe('iptal');
    expect(o.db.get("SELECT status FROM notification_outbox WHERE dedupe_key = 'vade:payment:odeme-1:2026-11-29:7:mac'"))
      .toEqual({ status: 'gonderildi' });
    expect(macGonder).toHaveBeenCalledTimes(1);
    expect(fetchFn).not.toHaveBeenCalled();
    o.durum.simdi += TIK_MS;
    await vi.advanceTimersByTimeAsync(TIK_MS);
    expect(macGonder).toHaveBeenCalledTimes(1);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(hata).not.toHaveBeenCalled();
  } finally {
    await durdur();
    vi.useRealTimers();
  }
});

it('16 · Showcase kesintisinde bayat finans sayılmaz, bekleyen ödeme korunur ve kasa vadesi üretilir', async () => {
  const mesajlar: string[] = [];
  const o = ortam = kur({ fetchFn: async (_url, init) => {
    mesajlar.push(String(init?.body));
    return mesajlar.at(-1)?.includes('Telafi özeti') ? telegramBasari() : Response.json({}, { status: 503 });
  } });
  o.onayla();
  o.onayla(['bill_due', 'payment_due'], 'mac');
  yerelVeriYaz(o);
  const baslangic = o.durum.simdi;
  finansSnapshotDeposuOlustur(o.db).hataKaydet({
    zamanMs: baslangic, kod: 'servis_kullanilamiyor', mesaj: 'HTTP 503',
  }, true, baslangic);
  const bekleyen = o.depo.ekle({
    dedupeKey: 'vade:payment:pay1:2026-11-25:7:mac', channel: 'mac', topic: 'payment_due',
    refId: 'pay1', sensitivity: 'is', policyRevision: o.politika.izin('mac', 'payment_due')!.revizyon,
    payload: { kalanGun: 3 },
  }, baslangic)!;
  o.durum.simdi += 3 * 86_400_000;
  const saat = () => o.durum.simdi;
  const finansServisi = new FinansServisi({ db: o.db, saat });
  const kasaKaynak = { faturalar: () => [{
    id: 'ark-fatura', orgId: 'ark', etiket: 'Sentetik fatura', kind: 'sunucu' as const, cycle: 'aylik' as const,
    nextDue: '2026-11-25', autoPay: false, active: true, tutarKurus: 100, paraBirimi: 'TRY' as const,
  }] };
  vi.useFakeTimers();
  const durdur = bildirimDongusuBaslat({ ...o, saat, finansServisi, kasaKaynak, hata: vi.fn() });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(o.depo.al(bekleyen)?.status).toBe('bekliyor');
    expect(o.db.get("SELECT topic FROM notification_outbox WHERE ref_id = 'ark-fatura'")).toEqual({ topic: 'bill_due' });
    const ozet = mesajlar.find(m => m.includes('Telafi özeti'));
    expect(ozet).toContain('Vade: 0');
  } finally {
    await durdur();
  }
});
