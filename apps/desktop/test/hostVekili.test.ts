// Host vekili uçtan uca: gerçek @ofis/host `hostBaslat` geçici dizinde (kısa soket yolu).
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KayitliOlay, Olay } from '@ofis/contracts';
import { hostBaslat, type CalisanHost } from '@ofis/host';
import { HostVekili, VekilHatasi, type HostVekiliSecenekleri } from '../src/main/hostVekili.js';
import { istemciYollari } from '../src/main/yollar.js';
import type { BaglantiDurumu } from '../src/ortak/kopru.js';

let dizin: string;
let veri: string;
const hostlar: CalisanHost[] = [];
const vekiller: HostVekili[] = [];
const sunucular: Server[] = [];

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ov-'));
  veri = join(dizin, 'v');
});

afterEach(async () => {
  for (const v of vekiller.splice(0)) v.kapat();
  for (const h of hostlar.splice(0)) await h.kapat();
  for (const s of sunucular.splice(0)) await new Promise<void>((coz) => s.close(() => coz()));
  await rm(dizin, { recursive: true, force: true });
});

async function host(sec: { hostVersion?: string; takmaAdlar?: () => Record<string, string> } = {}): Promise<CalisanHost> {
  const h = await hostBaslat({ veri, ...sec });
  hostlar.push(h);
  return h;
}

function vekil(ek: Partial<HostVekiliSecenekleri> = {}): HostVekili {
  const y = istemciYollari({ veri });
  const v = new HostVekili({ soketYolu: y.hostSock, tokenYolu: y.hostToken, ilkGeriCekilmeMs: 20, ...ek });
  vekiller.push(v);
  return v;
}

function durumBekle(v: HostVekili, kosul: (d: BaglantiDurumu) => boolean, ms = 8000): Promise<BaglantiDurumu> {
  return new Promise((coz, reddet) => {
    let birak: (() => void) | null = null;
    let bitti = false;
    const zamanlayici = setTimeout(() => {
      birak?.();
      reddet(new Error(`Durum gelmedi; son: ${JSON.stringify(v.durum)}`));
    }, ms);
    birak = v.durumDinle((d) => {
      if (bitti || !kosul(d)) return;
      bitti = true;
      clearTimeout(zamanlayici);
      queueMicrotask(() => birak?.());
      coz(d);
    });
  });
}

const bagliMi = (d: BaglantiDurumu): boolean => d.durum === 'bagli';

async function hataYakala(p: Promise<unknown>): Promise<VekilHatasi> {
  try {
    await p;
  } catch (hata) {
    if (hata instanceof VekilHatasi) return hata;
    throw hata;
  }
  throw new Error('Reddedilmesi bekleniyordu');
}

async function hataKodu(p: Promise<unknown>): Promise<string> {
  return (await hataYakala(p)).kod;
}

const metin = (seq: number): Olay => ({ type: 'text', provider: 'demo', accountId: 'h', runId: 'r', seq, ts: 1, text: `m${seq}` });

async function bekleKadar(kosul: () => boolean, ms = 8000): Promise<void> {
  const bitis = Date.now() + ms;
  while (!kosul()) {
    if (Date.now() > bitis) throw new Error('Koşul sağlanmadı');
    await new Promise((coz) => setTimeout(coz, 10));
  }
}

describe('HostVekili — gerçek host', () => {
  it('yol mantığı host ile aynı; el sıkışır (ui), ofis.durum + modRev döner, kanca metodu yetkisiz', async () => {
    const h = await host({ hostVersion: '9.9.9' });
    expect(istemciYollari({ veri }).hostSock).toBe(h.yollar.hostSock);
    const v = vekil();
    v.baslat();
    expect(await durumBekle(v, bagliMi)).toEqual({ durum: 'bagli', hostVersion: '9.9.9', protocolVersion: 1 });
    expect(await v.cagir('ofis.durum')).toEqual({
      result: { hostVersion: '9.9.9', protocolVersion: 1, lastEventId: 0, kayitModu: false },
      modRev: 0,
    });
    expect(await v.cagir('ofis.yetenekler')).toEqual({ result: { intakeFinansYerel: true }, modRev: 0 });
    const yetkisiz = await hataYakala(v.cagir('kanca.onayIste', {}));
    expect(yetkisiz.kod).toBe('yetkisiz');
    expect(yetkisiz.modRev).toBe(0);
  });

  it('kayıt modu değişince yanıt ve olay zarflarındaki modRev korunur', async () => {
    const h = await host({ takmaAdlar: () => ({}) });
    const v = vekil();
    v.baslat();
    await durumBekle(v, bagliMi);
    const gelen: Array<{ id: number; modRev: number }> = [];
    v.abone(0, (o: KayitliOlay, modRev: number) => gelen.push({ id: o.id, modRev }));
    await bekleKadar(() => h.yazici.aboneSayisi === 1);

    h.yazici.yaz(metin(1));
    h.yazici.flush();
    await bekleKadar(() => gelen.length === 1);
    expect(gelen[0]).toEqual({ id: 1, modRev: 0 });

    h.sunucu.kayitModu.ayarla(true); // RPC yok (K1); modRev sonraki yanıtla görülür
    expect(await v.cagir('ofis.durum')).toMatchObject({ modRev: 1, result: { kayitModu: true } });

    h.yazici.yaz(metin(2));
    h.yazici.flush();
    await bekleKadar(() => gelen.length >= 3);
    expect(gelen.slice(1)).toEqual([{ id: 2, modRev: 1 }, { id: 3, modRev: 1 }]);
  });

  it('abonelik iptali/yenilemede host tarafında tek paylaşılan akış kalır; eski modRev önbellekten dönmez', async () => {
    const h = await host({ takmaAdlar: () => ({}) });
    const v = vekil();
    v.baslat();
    await durumBekle(v, bagliMi);

    // StrictMode / yenileme benzeri 5 kez abone ol + çık döngüsü.
    const eskiGelen: number[] = [];
    for (let i = 0; i < 5; i++) {
      const cik = v.abone(0, (o) => eskiGelen.push(o.id));
      await bekleKadar(() => h.yazici.aboneSayisi === 1);
      cik();
    }
    expect(h.yazici.aboneSayisi).toBe(1);

    h.yazici.yaz(metin(1));
    h.yazici.flush();
    await new Promise((coz) => setTimeout(coz, 30));
    expect(eskiGelen).toEqual([]);

    // Kayıt modu açılınca eski modRev=0 önbelleği oynatılmaz; paylaşılan akış host'tan yenilenir.
    h.sunucu.kayitModu.ayarla(true);
    await v.cagir('ofis.durum');
    const yeniGelen: Array<{ id: number; modRev: number; text: string }> = [];
    v.abone(0, (o, modRev) => yeniGelen.push({ id: o.id, modRev, text: o.type === 'text' ? o.text : '' }));
    h.yazici.yaz(metin(2));
    h.yazici.flush();
    await bekleKadar(() => yeniGelen.length >= 3);
    await bekleKadar(() => h.yazici.aboneSayisi === 1);
    expect(yeniGelen).toEqual([
      { id: 1, modRev: 1, text: '' },
      { id: 2, modRev: 1, text: '' },
      { id: 3, modRev: 1, text: '' },
    ]);
  });

  it('daha eski imleçte paylaşılan akış yenilenir ve kayıt modu açılınca modGecisiDinle tetiklenir', async () => {
    const h = await host({ takmaAdlar: () => ({}) });
    h.yazici.yaz(metin(1));
    h.yazici.yaz(metin(2));
    h.yazici.flush();
    const v = vekil();
    const gecisler: number[] = [];
    v.modGecisiDinle(() => gecisler.push(gecisler.length + 1));
    v.baslat();
    await durumBekle(v, bagliMi);
    const a: number[] = [];
    v.abone(2, (o) => a.push(o.id));
    await bekleKadar(() => h.yazici.aboneSayisi === 1);
    h.yazici.yaz(metin(3));
    h.yazici.flush();
    await bekleKadar(() => a.length === 1);
    const b: number[] = [];
    v.abone(0, (o) => b.push(o.id));
    await bekleKadar(() => b.length === 3);
    h.yazici.yaz(metin(4));
    h.yazici.flush();
    await bekleKadar(() => a.length === 2 && b.length === 4);
    await bekleKadar(() => h.yazici.aboneSayisi === 1);
    expect(a).toEqual([3, 4]);
    expect(b).toEqual([1, 2, 3, 4]);
    await v.cagir('ofis.durum');
    expect(gecisler).toEqual([]);
    h.sunucu.kayitModu.ayarla(true);
    expect((await v.cagir('ofis.durum')).modRev).toBe(1);
    expect(gecisler).toEqual([1]);
  });

  it('host yoksa başlatıcıyı bir kez çağırır ve 5 sn penceresinde bağlanır', async () => {
    const baslat = vi.fn(async () => {
      // Başlatıcı beklemez; host biraz sonra ayağa kalkar.
      setTimeout(() => void host(), 300);
    });
    const v = vekil({ hostuBaslat: baslat });
    v.baslat();
    await durumBekle(v, bagliMi);
    expect(baslat).toHaveBeenCalledTimes(1);
    expect(await v.cagir('ofis.durum')).toMatchObject({ result: { protocolVersion: 1 }, modRev: 0 });
  });

  it('yanlış token reddedilir ve host yeniden başlatılmaz; doğru token ile yeniden bağlanır', async () => {
    const h = await host();
    const dogru = await readFile(h.yollar.hostToken, 'utf8');
    await writeFile(h.yollar.hostToken, `${'ab'.repeat(32)}\n`);
    const baslat = vi.fn(async () => undefined);
    const v = vekil({ hostuBaslat: baslat });
    v.baslat();
    const kopuk = await durumBekle(v, (d) => d.durum === 'kopuk');
    expect(kopuk).toMatchObject({ durum: 'kopuk', neden: 'el_sikisma_reddedildi' });
    expect(baslat).not.toHaveBeenCalled();
    expect(await hataKodu(v.cagir('ofis.durum'))).toBe('baglanti_yok');
    await writeFile(h.yollar.hostToken, dogru);
    v.yenidenBaglan();
    await durumBekle(v, bagliMi);
  });

  it('host ölünce koparak geri çekilir, yeniden başlatır ve aboneliği boşluksuz sürdürür', async () => {
    const h1 = await host();
    h1.yazici.yaz(metin(1));
    h1.yazici.yaz(metin(2));
    h1.yazici.flush();
    const baslat = vi.fn(async () => {
      await host();
    });
    const v = vekil({ hostuBaslat: baslat });
    const gelen: number[] = [];
    v.abone(0, (o: KayitliOlay) => gelen.push(o.id));
    v.baslat();
    await durumBekle(v, bagliMi);
    await bekleKadar(() => gelen.length === 2);

    const bekleyen = v.cagir('ofis.durum', {}, 5000).then(
      () => 'tamam',
      (hata: unknown) => hata,
    );
    const kopukGeldi = durumBekle(v, (d) => d.durum === 'kopuk');
    await h1.kapat();
    hostlar.splice(hostlar.indexOf(h1), 1);
    await kopukGeldi;
    // Yanıtı gelmemiş istek ya tamamlanmıştır ya da kopuşla reddedilir; asılı kalmaz.
    const sonuc = await bekleyen;
    if (sonuc !== 'tamam') expect(sonuc).toBeInstanceOf(VekilHatasi);

    await durumBekle(v, bagliMi);
    expect(baslat).toHaveBeenCalledTimes(1);
    const h2 = hostlar.at(-1);
    if (h2 === undefined) throw new Error('ikinci host yok');
    h2.yazici.yaz(metin(3));
    h2.yazici.flush();
    await bekleKadar(() => gelen.length === 3);
    expect(gelen).toEqual([1, 2, 3]);
  });

  it('1 MB sınırını aşan istek gönderilmez, bağlantı ayakta kalır; bağlı değilken çağrı hemen reddedilir', async () => {
    const bagsiz = vekil();
    expect(await hataKodu(bagsiz.cagir('ofis.durum'))).toBe('baglanti_yok');
    await host();
    const v = vekil();
    v.baslat();
    await durumBekle(v, bagliMi);
    expect(await hataKodu(v.cagir('ofis.durum', { x: 'a'.repeat(1024 * 1024) }))).toBe('asiri_buyuk');
    expect(v.durum.durum).toBe('bagli');
    expect(await v.cagir('ofis.durum')).toMatchObject({ result: { lastEventId: 0 }, modRev: 0 });
  });
});

/** El sıkışmayı kabul edip sonra `davranis`a bırakan sahte host (gerçek host gibi 0600 soket). */
async function sahteHost(
  davranis: (soket: Socket, satirDinle: (fn: (s: string) => void) => void) => void,
): Promise<{ soketYolu: string; tokenYolu: string }> {
  const soketYolu = join(dizin, 's.sock');
  const tokenYolu = join(dizin, 'host.token');
  await writeFile(tokenYolu, `${'cd'.repeat(32)}\n`, { mode: 0o600 });
  const sunucu = createServer((soket) => {
    let tampon = '';
    let elSikisti = false;
    let satirDinleyici: ((s: string) => void) | null = null;
    soket.on('data', (v: Buffer) => {
      tampon += v.toString();
      for (;;) {
        const konum = tampon.indexOf('\n');
        if (konum === -1) break;
        const satir = tampon.slice(0, konum);
        tampon = tampon.slice(konum + 1);
        if (!elSikisti) {
          elSikisti = true;
          soket.write(`${JSON.stringify({ ok: true, protocolVersion: 1, hostVersion: 'sahte' })}\n`);
          davranis(soket, (dinle) => {
            satirDinleyici = dinle;
          });
        } else {
          satirDinleyici?.(satir);
        }
      }
    });
    soket.on('error', () => undefined);
  });
  await new Promise<void>((coz) => sunucu.listen(soketYolu, coz));
  await chmod(soketYolu, 0o600);
  sunucular.push(sunucu);
  return { soketYolu, tokenYolu };
}

describe('HostVekili — sahte host', () => {
  it('yanıtsız istek zaman aşımına düşer', async () => {
    const yollar = await sahteHost(() => undefined);
    const v = new HostVekili(yollar);
    vekiller.push(v);
    v.baslat();
    await durumBekle(v, bagliMi);
    expect(await hataKodu(v.cagir('ofis.durum', {}, 100))).toBe('zaman_asimi');
  });

  it('hata yanıtındaki modRev VekilHatasi üzerinde korunur', async () => {
    const yollar = await sahteHost((soket, dinle) => {
      dinle((satir) => {
        const istek = JSON.parse(satir) as { id: string };
        soket.write(`${JSON.stringify({ id: istek.id, ok: false, modRev: 4, hata: { kod: 'ic_hata', mesaj: 'bozuk' } })}\n`);
      });
    });
    const v = new HostVekili(yollar);
    vekiller.push(v);
    v.baslat();
    await durumBekle(v, bagliMi);
    const hata = await hataYakala(v.cagir('ofis.durum'));
    expect(hata.kod).toBe('ic_hata');
    expect(hata.modRev).toBe(4);
  });

  it('çoklu yerel abonelikte sokete yalnız tek olay.abone gönderilir', async () => {
    let aboneIstegiSayisi = 0;
    const yollar = await sahteHost((soket, dinle) => {
      dinle((satir) => {
        const istek = JSON.parse(satir) as { id: string; method: string };
        if (istek.method === 'olay.abone') {
          aboneIstegiSayisi++;
          soket.write(`${JSON.stringify({ id: istek.id, ok: true, modRev: 2, result: { abonelikId: 'paylasilan-1' } })}\n`);
          soket.write(`${JSON.stringify({ tur: 'olay', abonelikId: 'paylasilan-1', olay: { ...metin(1), id: 1 }, modRev: 2 })}\n`);
        }
      });
    });
    const v = new HostVekili(yollar);
    vekiller.push(v);
    v.baslat();
    await durumBekle(v, bagliMi);

    const a: Array<{ id: number; modRev: number }> = [];
    const b: Array<{ id: number; modRev: number }> = [];
    const cikA = v.abone(0, (o, rev) => a.push({ id: o.id, modRev: rev }));
    await bekleKadar(() => a.length === 1);
    cikA();
    const cikB = v.abone(0, (o, rev) => b.push({ id: o.id, modRev: rev }));
    await bekleKadar(() => b.length === 1);
    cikB();

    expect(aboneIstegiSayisi).toBe(1);
    expect(a).toEqual([{ id: 1, modRev: 2 }]);
    expect(b).toEqual([{ id: 1, modRev: 2 }]);
  });

  it('main çerçeveleri yalnız main dinleyicisine gider; bilinmeyen abonelik çerçevesi atılır', async () => {
    const yollar = await sahteHost((soket) => {
      soket.write(`${JSON.stringify({ tur: 'olay', abonelikId: 'yok', olay: { ...metin(1), id: 1 }, modRev: 0 })}\n`);
      soket.write(`${JSON.stringify({ tur: 'bildirim.mac', outboxId: 'o1' })}\n`);
    });
    const v = new HostVekili(yollar);
    vekiller.push(v);
    const mainCerceveleri: unknown[] = [];
    const olaylar: unknown[] = [];
    v.mainCercevesiDinle((c) => mainCerceveleri.push(c));
    v.abone(0, (o) => olaylar.push(o));
    v.baslat();
    await bekleKadar(() => mainCerceveleri.length === 1);
    expect(mainCerceveleri).toEqual([{ tur: 'bildirim.mac', outboxId: 'o1' }]);
    expect(olaylar).toEqual([]);
  });

  it('host yokken üstel geri çekilir ve tavanda durur', async () => {
    const y = istemciYollari({ veri });
    const v = new HostVekili({ soketYolu: y.hostSock, tokenYolu: y.hostToken, ilkGeriCekilmeMs: 10, enCokGeriCekilmeMs: 40 });
    vekiller.push(v);
    const araliklar: number[] = [];
    v.durumDinle((d) => {
      if (d.durum === 'kopuk') araliklar.push(d.sonrakiDenemeMs);
    });
    v.baslat();
    await bekleKadar(() => araliklar.length >= 5);
    expect(araliklar.slice(0, 5)).toEqual([10, 20, 40, 40, 40]);
    v.kapat();
    expect(v.durum).toEqual({ durum: 'kapali' });
  });
});
