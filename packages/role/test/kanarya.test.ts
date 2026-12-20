// Kanarya: röle düz metin görmez ve yazmaz. Test boyunca kullanılan düz metinler role.db, soru.db
// (WAL dahil) ve log çıktısında bulunmamalı.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  altKripto,
  b64e,
  kimlikUret,
  rastgeleBaytlar,
  utf8,
  vapidAnahtarUret,
  webPushSifrele,
  type KriptoAnahtari,
} from '@ofis/mobil-protokol';
import type { SoruIstemcisi } from '../src/soru/anthropic.js';
import { elSikis, istek, macZarfi, ortamKur, telefonEsle, telZarfi } from './yardimci.js';

const KANARYALAR = ['KANARYA-PROJE-7', 'Ilac-Kanarya-Ad', 'Soru-Kanarya-Metni-42', 'Yanit-Kanarya-99'];

function dizinTara(dizin: string): string[] {
  const bulunan: string[] = [];
  for (const ad of readdirSync(dizin)) {
    if (!/\.db(-wal|-shm|-journal)?$/.test(ad)) continue;
    const icerik = readFileSync(join(dizin, ad));
    for (const k of KANARYALAR) {
      if (icerik.includes(Buffer.from(k, 'utf8')) || icerik.includes(Buffer.from(k, 'utf16le'))) bulunan.push(`${ad}:${k}`);
    }
  }
  return bulunan;
}

// Yankı yapan sahte model: soru metnini ve bir yanıt kanaryasını akıtır.
const yankici: SoruIstemcisi = {
  async akis(g) {
    for (const m of g.mesajlar) g.parca(m.metin);
    g.parca(' Yanit-Kanarya-99');
    return { girdi: 12, cikti: 4, durdurma: 'end_turn' };
  },
};

describe('kanarya', () => {
  it('zarf, push ve soru düz metni diske ve loga yazılmaz', async () => {
    const vapid = await vapidAnahtarUret();
    const o = await ortamKur(
      { anthropicAnahtari: 'sahte', vapid: { ...vapid, konu: 'mailto:test@example.invalid' } },
      { soruIstemcisi: yankici, fetchFn: async () => ({ status: 201 }) },
    );
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const tel = await telefonEsle(o, mac);
    const imza = () => ({ cihazId: tel.id, edGizli: tel.e.gizli, zaman: o.saat.simdi++ });

    // tel → mac zarfı (proje kimliği ve metin kanarya).
    const z = await telZarfi(o, tel, {
      yuk: { tur: 'is.gonder', islemId: kimlikUret(), metin: 'KANARYA-PROJE-7 için README', projeId: 'KANARYA-PROJE-7', kaynak: 'elle' },
    });
    expect((await istek(o.port, { yol: '/v1/zarf', govde: z, imza: imza() })).durum).toBe(202);
    // mac → tel zarfı (başlıkta ilaç adı kanaryası); telefon çevrimdışı, kuyrukta bekler.
    const mt = await macZarfi(o, tel, {
      yuk: { tur: 'is.durum', modRev: 1, islemId: kimlikUret(), gorevId: 'g-1', asama: 'calisiyor', baslik: 'Ilac-Kanarya-Ad', guncellendi: o.saat.simdi },
    });
    mac.gonder({ t: 'zarf', zarf: mt });
    await mac.bekle('alindi', (c) => c.id === mt.id);

    // Push: gövde telefonun anahtarlarına şifreli.
    const ua = (await altKripto().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as {
      publicKey: KriptoAnahtari;
    };
    const p256dh = b64e(new Uint8Array(await altKripto().exportKey('raw', ua.publicKey)));
    const govde = await webPushSifrele({ p256dh, auth: b64e(rastgeleBaytlar(16)), duzMetin: utf8('{"baslik":"Ilac-Kanarya-Ad"}') });
    await istek(o.port, { yol: '/v1/push/abone', govde: { endpoint: 'https://fcm.googleapis.com/fcm/send/k' }, imza: imza() });
    mac.gonder({
      t: 'push.plan', cihazId: tel.id, ufukBitis: o.saat.simdi + 86_400_000,
      ogeler: [{ pushId: kimlikUret(), zaman: o.saat.simdi + 3_600_000, govde: b64e(govde), ttlSn: 600, aciliyet: 'high', ertele: null }],
    });
    await mac.esitle();

    // Soru (yanıt da kanarya içerir).
    const soru = await istek(o.port, {
      yol: '/v1/soru',
      govde: { mesajlar: [{ rol: 'kullanici', metin: 'Soru-Kanarya-Metni-42 nedir?' }] },
      imza: imza(),
    });
    expect(soru.metin).toContain('Yanit-Kanarya-99');
    o.role.tikler.bakim();

    expect(dizinTara(o.dizin)).toEqual([]);
    mac.kapat();
    await o.role.kapat();
    // Kapanış sonrası (WAL birleşmiş) de yok.
    expect(dizinTara(o.dizin)).toEqual([]);
    const log = o.loglar.join('\n');
    for (const k of KANARYALAR) expect(log).not.toContain(k);
    // Log satırları yalnız izinli alanları taşır.
    for (const satir of o.loglar) {
      const anahtarlar = Object.keys(JSON.parse(satir) as object);
      expect(anahtarlar.every((a) => ['zaman', 'olay', 'kimlik', 'yon', 'boyut', 'kod'].includes(a))).toBe(true);
    }
    expect(log).not.toContain('127.0.0.1');
    expect(log).not.toContain('fcm/send');
  });
});
