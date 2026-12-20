import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { IpcSunucusu, PROTOKOL_SURUMU } from '../../src/ipc/sunucu.js';
import { OUTBOX_LEASE_MS, type OutboxGirdisi } from '../../src/outbox/depo.js';
import { aliciOzeti } from '../../src/outbox/politika.js';
import { outboxMetotlariKaydet } from '../../src/outbox/rpc.js';
import { grupluVadeyiKuyrugaAl } from '../../src/vade/teslimGrubu.js';
import { idIle, Istemci } from '../yardimci/istemci.js';
import { BASLANGIC, BOT, kur, telegramBasari } from './kurulum.js';

function vade(policyRevision: string): OutboxGirdisi {
  return { dedupeKey: 'vade:payment:p1:2026-11-29:7:telegram', topic: 'payment_due', policyRevision,
    channel: 'telegram', sensitivity: 'is', payload: { vadeTarihi: '2026-11-29' } };
}

function grupluVadeEkle(k: ReturnType<typeof kur>) {
  const girdi = vade(k.onayla());
  grupluVadeyiKuyrugaAl(k.depo, k.yazici, girdi, 'grup-1', BASLANGIC);
  grupluVadeyiKuyrugaAl(k.depo, k.yazici, {
    ...girdi, topic: 'service_expiring', dedupeKey: 'vade:customer_service:s1:2026-11-22:0:telegram',
    payload: { vadeTarihi: '2026-11-22' },
  }, 'grup-1', BASLANGIC);
}

let ortam: ReturnType<typeof kur> | undefined;
afterEach(() => { ortam?.kapat(); ortam = undefined; });

it('Telegram isteği sürerken aynı grubun iki satırı da kiralıdır', async () => {
  const yanit = Promise.withResolvers<Response>();
  const fetchFn = vi.fn<typeof fetch>(() => yanit.promise);
  const k = ortam = kur({ fetchFn });
  grupluVadeEkle(k);
  const tik = k.calisan.tik();
  try {
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledOnce());
    expect(k.depo.kirala(BASLANGIC)).toBeUndefined();
    expect(k.db.all('SELECT lease_until FROM notification_outbox')).toEqual([
      { lease_until: BASLANGIC + OUTBOX_LEASE_MS }, { lease_until: BASLANGIC + OUTBOX_LEASE_MS },
    ]);
  } finally {
    yanit.resolve(telegramBasari());
    await tik;
  }
});

it('Telegram 429 sonrasında aynı grup tek istekte tekrar denenir', async () => {
  const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    ok: false, error_code: 429, parameters: { retry_after: 2 },
  }, { status: 429 })).mockResolvedValueOnce(telegramBasari());
  const k = ortam = kur({ fetchFn });
  grupluVadeEkle(k);
  await k.calisan.tik();
  expect(fetchFn).toHaveBeenCalledOnce();
  expect(k.db.all('SELECT status, attempts, last_error FROM notification_outbox')).toEqual([
    { status: 'bekliyor', attempts: 1, last_error: 'telegram_429' },
    { status: 'bekliyor', attempts: 1, last_error: 'telegram_429' },
  ]);
  k.durum.simdi += 6_000;
  await k.calisan.tik();
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(fetchFn.mock.calls[1]?.[1]?.body).toBe(fetchFn.mock.calls[0]?.[1]?.body);
  expect(k.db.all('SELECT status, channel_ref FROM notification_outbox')).toEqual([
    { status: 'gonderildi', channel_ref: '10' }, { status: 'gonderildi', channel_ref: '10' },
  ]);
});

it('geciken vade gün sayısı gönderim zamanında hesaplanır', async () => {
  const fetchFn = vi.fn<typeof globalThis.fetch>(async () => telegramBasari());
  const { calisan, depo, durum, onayla } = ortam = kur({ fetchFn });
  depo.ekle(vade(onayla()), BASLANGIC);
  durum.simdi += 3 * 86_400_000;
  await calisan.tik();
  expect(String(fetchFn.mock.calls[0]?.[1]?.body)).toContain('4 gün kaldı');
});

it('aynı olay ve vade penceresini kanal başına tek kayda indirir; kaynakla birlikte geri alır', () => {
  const { db, yazici, depo, onayla } = ortam = kur({ fetchFn: vi.fn() });
  const revision = onayla();
  const kaynak = yazici.onayYaz({ type: 'finance.updated', ts: BASLANGIC });
  const girdi = { ...vade(revision), sourceEventId: kaynak.id };
  expect(depo.olaylaEkle(yazici, girdi, BASLANGIC)).not.toBeNull();
  expect(depo.olaylaEkle(yazici, girdi, BASLANGIC)).toBeNull();
  expect(depo.olaylaEkle(yazici, { ...girdi, channel: 'mac' }, BASLANGIC)).not.toBeNull();
  expect(db.get('SELECT COUNT(*) AS n FROM event WHERE type = ?', 'notification.queued')).toMatchObject({ n: 2 });
  expect(db.get('SELECT COUNT(*) AS n FROM notification_outbox WHERE source_event_id = ?', kaynak.id)).toMatchObject({ n: 2 });

  expect(() => db.tx(() => {
    const kaynakId = db.run('INSERT INTO event(ts, type, payload) VALUES (?, ?, ?)', BASLANGIC, 'finance.updated', '{}').lastInsertRowid;
    depo.ekle({ ...girdi, sourceEventId: kaynakId, dedupeKey: 'geri-al' }, BASLANGIC);
    throw new Error('Kesinti');
  })).toThrow('Kesinti');
  expect(db.get('SELECT id FROM notification_outbox WHERE dedupe_key = ?', 'geri-al')).toBeUndefined();
  expect(db.get('SELECT COUNT(*) AS n FROM event WHERE type = ?', 'finance.updated')).toMatchObject({ n: 1 });
});

it('iptal edilen teslim edilmemiş vade yeniden etkinleşir, gönderilmiş satır korunur', () => {
  const { depo, onayla } = ortam = kur({ fetchFn: vi.fn() });
  const girdi = vade(onayla());
  const id = depo.ekle(girdi, BASLANGIC)!;
  expect(depo.anahtarlaIptal('telegram', girdi.dedupeKey)).toBe(true);
  expect(depo.vadeYenidenEtkinlestir(girdi, BASLANGIC + 1)).toBe(true);
  const lease = depo.kirala(BASLANGIC + 1)!;
  expect(depo.teslim(lease, BASLANGIC + 1, '10', null)).toBe(true);
  expect(depo.vadeYenidenEtkinlestir(girdi, BASLANGIC + 2)).toBe(false);
  expect(depo.al(id)?.status).toBe('gonderildi');
});

it('restart sonrası lease bitene kadar bekler, süresi bitince tek gönderici teslimi tamamlar', async () => {
  const dizin = await mkdtemp(join(tmpdir(), 'outbox-'));
  try {
    const yol = join(dizin, 'ofis.db');
    const fetchFn = vi.fn(async () => telegramBasari());
    const once = ortam = kur({ yol, fetchFn });
    const id = once.depo.ekle(vade(once.onayla()), BASLANGIC)!;
    const lease = once.depo.kirala(BASLANGIC)!;
    once.kapat();
    ortam = undefined;

    const sonra = ortam = kur({ yol, fetchFn });
    sonra.durum.simdi = BASLANGIC + OUTBOX_LEASE_MS - 1;
    await sonra.calisan.tik();
    expect(fetchFn).not.toHaveBeenCalled();
    sonra.durum.simdi++;
    await Promise.all([sonra.calisan.tik(), sonra.calisan.tik()]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(sonra.depo.teslim(lease, sonra.durum.simdi, '99', null)).toBe(false);
    expect(sonra.depo.al(id)).toMatchObject({ status: 'gonderildi', channel_ref: '10', sent_at: sonra.durum.simdi });
  } finally {
    ortam?.kapat();
    ortam = undefined;
    await rm(dizin, { recursive: true, force: true });
  }
});

it('429 ve zaman aşımını görünür kılar; beş hatadan sonra UI yeniden denemesi teslimi tamamlar', async () => {
  const dizin = await mkdtemp(join(tmpdir(), 'outbox-rpc-'));
  let sunucu: IpcSunucusu | undefined;
  let istemci: Istemci | undefined;
  try {
    const fetchFn = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ ok: false, error_code: 429, parameters: { retry_after: 120 } }, { status: 429 }))
      .mockImplementationOnce(async (_url, init) => new Promise<Response>((_coz, reddet) => {
        const sinyal = init?.signal;
        if (sinyal?.aborted) reddet(sinyal.reason);
        else sinyal?.addEventListener('abort', () => reddet(sinyal.reason), { once: true });
      }))
      .mockImplementation(async () => { throw new Error(`Telegram yanıtı ${BOT} kişisel içerik`); });
    const { calisan, depo, durum, onayla, db, yazici } = ortam = kur({ fetchFn, zamanAsimiMs: 25 });
    const id = depo.ekle(vade(onayla()), BASLANGIC)!;
    await calisan.tik();
    expect(depo.hatalar()).toMatchObject([{ id, last_error: 'telegram_429', next_attempt_at: BASLANGIC + 120_625 }]);
    durum.simdi = BASLANGIC + 119_999;
    await calisan.tik();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    durum.simdi = BASLANGIC + 120_625;
    await calisan.tik();
    expect(depo.hatalar()).toMatchObject([{ id, last_error: 'zaman_asimi', next_attempt_at: durum.simdi + 11_250 }]);
    for (let i = 0; i < 3; i++) {
      durum.simdi = depo.al(id)?.next_attempt_at ?? NaN;
      await calisan.tik();
    }
    expect(depo.hatalar()).toMatchObject([{ id, status: 'teslim_edilemedi', attempts: 5, last_error: 'ag_hatasi', next_attempt_at: null }]);
    expect(JSON.stringify(depo.al(id))).not.toContain('kişisel içerik');
    yazici.flush();
    expect(db.get('SELECT COUNT(*) AS n FROM event WHERE type = ?', 'notification.failed')).toMatchObject({ n: 1 });

    const soketYolu = join(dizin, 's');
    const token = 'cd'.repeat(32);
    sunucu = new IpcSunucusu({ soketYolu, token, hostVersion: 'test' });
    outboxMetotlariKaydet(sunucu, depo, () => durum.simdi);
    await sunucu.dinle();
    istemci = await Istemci.ac(soketYolu);
    istemci.gonder({ protocolVersion: PROTOKOL_SURUMU, token, rol: 'ui' });
    await istemci.bekle(1);
    istemci.gonder({ v: PROTOKOL_SURUMU, id: 'tekrar', method: 'bildirim.yenidenDene', params: { outboxId: id } });
    expect(await istemci.bul(idIle('tekrar'))).toMatchObject({ ok: true, result: { yenidenKuyrukta: true } });
    expect(depo.hatalar()).toEqual([]);
    fetchFn.mockImplementation(async () => telegramBasari(11));
    await calisan.tik();
    expect(depo.al(id)).toMatchObject({ sent_at: durum.simdi, attempts: 0, channel_ref: '11' });
  } finally {
    istemci?.soket.destroy();
    await sunucu?.kapat();
    await rm(dizin, { recursive: true, force: true });
  }
});

it('kanıt, konu, revizyon, güncel yapılandırma ve çözülen alıcıyı zorunlu tutar', async () => {
  const fetchFn = vi.fn(async () => telegramBasari());
  const { calisan, depo, durum, onayla } = ortam = kur({ fetchFn });
  const onaysiz = depo.ekle(vade('uydurma'), BASLANGIC)!;
  await calisan.tik();
  const eskiRev = onayla();
  const eski = depo.ekle({ ...vade(eskiRev), dedupeKey: 'eski' }, BASLANGIC)!;
  const darRev = onayla(['gunluk_ozet']);
  const konu = depo.ekle({ ...vade(darRev), dedupeKey: 'konu' }, BASLANGIC)!;
  await calisan.tik();
  const yeniRev = onayla();
  const alici = depo.ekle({ ...vade(yeniRev), dedupeKey: 'alici' }, BASLANGIC)!;
  durum.sohbet = '1234';
  await calisan.tik();
  const config = depo.ekle({ ...vade(yeniRev), dedupeKey: 'config' }, BASLANGIC)!;
  durum.configHash = 'b'.repeat(64);
  await calisan.tik();
  expect(fetchFn).not.toHaveBeenCalled();
  for (const id of [onaysiz, eski, konu, alici, config]) expect(depo.al(id)?.status).toBe('iptal');
});

it('kişisel yük olarak yalnız opak kimlik yazar; Telegram 429 Mac kanalına bulaşmaz', async () => {
  const gonder = vi.fn(async () => ({ durum: 'teslim' as const, kanalRef: 'yerel-makbuz' }));
  const fetchFn = vi.fn(async () => Response.json({ ok: false, error_code: 429 }, { status: 429 }));
  const { calisan, db, depo, onayla } = ortam = kur({ fetchFn, mac: () => ({ aliciHash: aliciOzeti('mac', 'yerel'), gonder }) });
  depo.ekle(vade(onayla()), BASLANGIC);
  const ozel = { ...vade(onayla(undefined, 'mac')), channel: 'mac', sensitivity: 'ozel',
    payload: { etiket: 'CANARY_KISISEL', zaman: '12:14' } } as const;
  expect(() => depo.ekle({ ...ozel, refId: 'CANARY_KISISEL' }, BASLANGIC)).toThrow('opak kimlik');
  const refId = '9fc71cc4-0d58-4956-a52a-a761c89c5c91';
  const id = depo.ekle({ ...ozel, refId }, BASLANGIC)!;
  expect(() => db.run('UPDATE notification_outbox SET payload_json = ? WHERE id = ?', '{"ad":"CANARY_KISISEL"}', id)).toThrow();
  expect(JSON.parse(depo.al(id)!.payload_json)).toEqual({ kimlik: refId });
  await calisan.tik();
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(gonder).toHaveBeenCalledTimes(1);
  expect(depo.al(id)?.channel_ref).toBe('yerel-makbuz');
});

it('Telegram 429 molası yeniden açılışta da aynı alıcının teslimlerini korur', async () => {
  const dizin = await mkdtemp(join(tmpdir(), 'outbox-retry-after-'));
  try {
    const yol = join(dizin, 'ofis.db');
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: false, error_code: 429, parameters: { retry_after: 120 } }, { status: 429 }))
      .mockImplementation(async () => telegramBasari());
    const ilk = ortam = kur({ fetchFn, yol });
    const g = vade(ilk.onayla());
    ilk.depo.ekle(g, BASLANGIC);
    const ikinci = ilk.depo.ekle({ ...g, dedupeKey: 'ikinci-vade' }, BASLANGIC)!;
    await ilk.calisan.tik();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(ilk.depo.al(ikinci)).toMatchObject({ status: 'bekliyor', attempts: 0, next_attempt_at: BASLANGIC + 120_000 });
    ilk.kapat();
    ortam = undefined;

    const { calisan, depo, durum } = ortam = kur({ fetchFn, yol });
    durum.simdi += 119_999;
    const yeni = depo.ekle({ ...g, dedupeKey: 'yeniden-acilis-vade' }, durum.simdi)!;
    await calisan.tik();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(depo.al(yeni)).toMatchObject({ status: 'bekliyor', attempts: 0, next_attempt_at: BASLANGIC + 120_000 });
    durum.simdi++;
    await calisan.tik();
    expect(fetchFn).toHaveBeenCalledTimes(3);
    durum.simdi += 625;
    await calisan.tik();
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(depo.al(ikinci)).toMatchObject({ status: 'gonderildi', attempts: 0 });
  } finally {
    ortam?.kapat();
    ortam = undefined;
    await rm(dizin, { recursive: true, force: true });
  }
});

it('kayıt modunda özel vade ertelenir ve mod kapanınca nötr metinle teslim edilir', async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => telegramBasari());
  const refId = 'c0d00000-0000-4000-8000-000000000001';
  const { calisan, depo, durum, onayla, mod } = ortam = kur({ fetchFn, ozelVadeIzinli: id => id === refId });
  const id = depo.ekle({
    ...vade(onayla()), topic: 'bill_due', sensitivity: 'ozel', refId, payload: { etiket: 'ÖZEL KANARYA' },
  }, BASLANGIC)!;
  mod.ayarla(true);
  await calisan.tik();
  expect(fetchFn).not.toHaveBeenCalled();
  expect(depo.al(id)).toMatchObject({ status: 'bekliyor', attempts: 0 });
  mod.ayarla(false);
  durum.simdi += 60_000;
  await calisan.tik();
  expect(depo.al(id)?.status).toBe('gonderildi');
  expect(fetchFn.mock.calls[0]?.[1]?.body).toContain('Vade hatırlatması');
  expect(fetchFn.mock.calls[0]?.[1]?.body).not.toContain('KANARYA');
});

it('kişisel kasa geçici olarak okunamazsa vade deneme harcamadan bekler', async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => telegramBasari());
  const { calisan, depo, onayla } = ortam = kur({ fetchFn, ozelVadeIzinli: () => { throw new Error('kasa kilitli'); } });
  const id = depo.ekle({ ...vade(onayla()), topic: 'bill_due', sensitivity: 'ozel',
    refId: 'c0d00000-0000-4000-8000-000000000001' }, BASLANGIC)!;
  await calisan.tik();
  expect(fetchFn).not.toHaveBeenCalled();
  expect(depo.al(id)).toMatchObject({ status: 'bekliyor', attempts: 0 });
});

it('D9 telegram.ts:116: iş kurumu faturası da teslim anında kasadan doğrulanır', async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => telegramBasari());
  const refId = 'c0d00000-0000-4000-8000-000000000002';
  let izinli = true;
  const { calisan, depo, onayla } = ortam = kur({ fetchFn, ozelVadeIzinli: id => izinli && id === refId });
  const politika = onayla();
  const girdi = (anahtar: string) => ({ ...vade(politika), dedupeKey: anahtar, topic: 'bill_due' as const, sensitivity: 'is' as const,
    refId, payload: { vadeTarihi: '2026-11-29' } });
  // Abonelikler kuyruğa girdikten sonra kapatıldı: satır gönderilmez.
  izinli = false;
  const kapali = depo.ekle(girdi(`vade:bill:${refId}:2026-11-29:7:telegram`), BASLANGIC)!;
  await calisan.tik();
  expect(fetchFn).not.toHaveBeenCalled();
  expect(depo.al(kapali)?.status).toBe('iptal');
  izinli = true;
  const acik = depo.ekle(girdi(`vade:bill:${refId}:2026-11-29:0:telegram`), BASLANGIC)!;
  await calisan.tik();
  expect(depo.al(acik)?.status).toBe('gonderildi');
  expect(fetchFn.mock.calls[0]?.[1]?.body).toContain('Vade hatırlatması');
});

it('D9 telegram.ts:116: doğrulayıcı bağlı değilse iş kurumu faturası da ertelenir', async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => telegramBasari());
  const { calisan, depo, onayla } = ortam = kur({ fetchFn });
  const id = depo.ekle({ ...vade(onayla()), dedupeKey: 'vade:bill:f1:2026-11-29:7:telegram', topic: 'bill_due', sensitivity: 'is',
    refId: 'f1', payload: { vadeTarihi: '2026-11-29' } }, BASLANGIC)!;
  await calisan.tik();
  expect(fetchFn).not.toHaveBeenCalled();
  expect(depo.al(id)).toMatchObject({ status: 'bekliyor', attempts: 0 });
});
