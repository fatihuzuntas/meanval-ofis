// Terminal push yarışları ve özel proje kuralı: eşzamanlı kesilme push'u tek gönderim, kayıt modu şifrelemeden
// sonra açılırsa push gitmez (pushPlan.simdi `gonderilebilir`), `ozel` proje satırı ve push başlığı adsız.
import { b64e, IsListeYukuSemasi, rastgeleBaytlar, ucAnahtariUret, type AnahtarCifti, type IstemciCercevesi } from '@ofis/mobil-protokol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import type { KimlikCevirici } from '../../src/mobil/anliklar.js';
import type { CihazSatiri } from '../../src/mobil/depo.js';
import { MASA_ISLERI_GONDER, MasaIsleri } from '../../src/mobil/masaIsleri.js';
import { PushPlanlayici } from '../../src/mobil/pushPlan.js';
import { TERMINAL_CEP_GONDER, TERMINAL_ONAY_PUSH_MS, TerminalIsleri } from '../../src/mobil/terminalIsleri.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { TerminalMobilDurumu } from '../../src/terminal/mobilDurum.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const SID = '22222222-2222-4222-8222-222222222222';
const PROJE_ADI = 'Hassas Proje Adı';
const kimlik: KimlikCevirici = { sun: (_t, id) => id, coz: (_t, g) => g, ad: (_t, _id, a) => a };
type Push = { anahtar: string; tur: 'is'; baslik: string; govde: string; etiket: string };

let db: Db;
let simdi: number;
let isler: { an: number; fn: () => void; iptal: boolean }[];
const zamanlayici = {
  sonra(ms: number, fn: () => void): () => void {
    const is = { an: simdi + ms, fn, iptal: false };
    isler.push(is);
    return () => { is.iptal = true; };
  },
};
const ilerle = (ms: number): void => {
  simdi += ms;
  const hazir = isler.filter((i) => !i.iptal && i.an <= simdi);
  isler = isler.filter((i) => !hazir.includes(i));
  for (const i of hazir) i.fn();
};
const akit = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  simdi = 1_000_000;
  isler = [];
  TERMINAL_CEP_GONDER.acik = true;
});

afterEach(() => {
  db.kapat();
  TERMINAL_CEP_GONDER.acik = true;
  MASA_ISLERI_GONDER.acik = true;
});

function kur(acilistaKesilen: number, push: (d: Push, g: () => boolean) => Promise<unknown>, kayitModu = { acik: false }) {
  const kaynak = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => simdi, acilistaKesilen });
  const ti = new TerminalIsleri({
    kaynak, kayitModu, kimlik, saat: () => simdi, zamanlayici, pushIzni: () => true, push,
    degisti: () => undefined, masaAcik: () => true, log: () => undefined,
  });
  return { kaynak, ti };
}

describe('kesilme push yarışı', () => {
  it('eşzamanlı iki kesilmeBildir tek push yapar; başarısızsa sonraki çağrı yeniden dener', async () => {
    const pushlar: Push[] = [];
    let coz: (v: boolean) => void = () => undefined;
    const { ti } = kur(2, (d) => { pushlar.push(d); return new Promise((r) => { coz = r; }); });
    const a = ti.kesilmeBildir();
    const b = ti.kesilmeBildir();
    await akit();
    expect(pushlar).toHaveLength(1);
    coz(false);
    await Promise.all([a, b]);
    const c = ti.kesilmeBildir();
    await akit();
    expect(pushlar).toHaveLength(2);
    coz(true);
    await c;
    await ti.kesilmeBildir();
    expect(pushlar).toHaveLength(2);
    ti.kapat();
  });
});

describe('kayıt modu yarışı', () => {
  it('push geri çağrısına verilen koruma kayıt modu açılınca false döner', async () => {
    const kayitModu = { acik: false };
    const korumalar: (() => boolean)[] = [];
    const { kaynak, ti } = kur(0, (_d, g) => { korumalar.push(g); return Promise.resolve(true); }, kayitModu);
    kaynak.acildi({ termId: T1, hedef: { tur: 'proje', projeId: 'kukla', ad: 'Kukla' }, hassasiyet: 'is', uzaktan: true, baslangic: simdi });
    kaynak.kapandi(T1, 'bitti', false);
    await akit();
    expect(korumalar).toHaveLength(1);
    expect(korumalar[0]?.()).toBe(true);
    kayitModu.acik = true;
    expect(korumalar[0]?.()).toBe(false);
    ti.kapat();
  });

  it('pushPlan.simdi: şifreleme sırasında kayıt modu açılırsa push.simdi çerçevesi gönderilmez', async () => {
    const mac = { x: await ucAnahtariUret('X25519'), ed: await ucAnahtariUret('Ed25519') };
    const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
    const cihaz: CihazSatiri = {
      id: 'c', edPub: '', xPub: (await ucAnahtariUret('X25519')).acik, durum: 'etkin', eslendi: 1, iptal: null,
      push: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/x', auth: b64e(rastgeleBaytlar(16)),
        p256dh: b64e(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey))),
      },
    };
    const cerceveler: IstemciCercevesi[] = [];
    let kayitAcik = false;
    const p = new PushPlanlayici({
      kaynaklar: {
        kasaKilitli: () => false, ilac: () => [], ilacAyar: () => ({ gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 2 }),
        takvim: () => [], vadeler: () => [], erteleSayisi: () => 0,
      },
      // Anahtar okunurken kayıt modu açılır (await penceresi).
      anahtarlar: async () => { kayitAcik = true; return mac; },
      secim: () => ({ ilac: false, takvim: false, vade: false, ufukGun: 7 }),
      gonder: (c) => { cerceveler.push(c); return true; }, saat: () => simdi, log: () => undefined,
    });
    const duz = { anahtar: 'a', tur: 'is' as const, baslik: 'B', govde: '', etiket: 'is-x' };
    expect(await p.simdi(cihaz, duz, () => !kayitAcik)).toBe(false);
    expect(cerceveler).toEqual([]);
    kayitAcik = false;
    expect(await p.simdi(cihaz, duz)).toBe(true);
    expect(cerceveler.map((c) => c.t)).toEqual(['push.simdi']);
  });
});

describe('ozel proje kuralı', () => {
  it('ozel proje satırında da projeId ve push başlığında proje adı var (28 Kas kararı)', async () => {
    const pushlar: Push[] = [];
    const kaynak = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => simdi, acilistaKesilen: 0 });
    const m = new MasaIsleri({
      db, depo: { is: () => null }, kayitModu: { acik: false, rev: 0 }, kimlik, isTtlSaat: () => 24, rev: () => 1, saat: () => simdi,
      gonder: () => Promise.resolve('k'), cihazId: () => 'cihaz', bagli: () => true,
      pushIzni: () => true, push: (d) => { pushlar.push(d); return Promise.resolve(true); }, zamanlayici,
      log: () => undefined, yanitla: null, ekler: null, terminal: kaynak,
    });
    kaynak.acildi({ termId: T1, hedef: { tur: 'proje', projeId: 'kukla', ad: PROJE_ADI }, hassasiyet: 'ozel', uzaktan: true, baslangic: simdi });
    kaynak.olay(T1, { olay: 'PermissionRequest', sessionId: SID });
    const [satir] = IsListeYukuSemasi.parse(m.liste()).terminaller ?? [];
    expect(satir).toMatchObject({
      termId: T1, durum: 'onayBekliyor', gizli: false, hedefTur: 'proje', uzaktan: true, olusturuldu: simdi, guncellendi: simdi,
    });
    expect(satir?.projeId).toBeDefined();
    ilerle(TERMINAL_ONAY_PUSH_MS);
    await akit();
    expect(pushlar.map((p) => p.baslik)).toEqual([`${PROJE_ADI}: terminal onay bekliyor`]);
    m.kapat();
  });
});
