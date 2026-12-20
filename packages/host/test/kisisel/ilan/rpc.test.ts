import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { IlanListeSonucuSemasi, IlanSurenSemasi, YanitSemasi, type IlanAyari } from '@ofis/contracts';
import { KayitModu } from '../../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../../src/ipc/sunucu.js';
import { ilanMetotlariKaydet } from '../../../src/kisisel/ilan/rpc.js';
import { ilanServisiKur } from '../../../src/kisisel/ilan/servis.js';
import { Istemci } from '../../yardimci/istemci.js';
import { ilanKasaTestiKur } from './kurulum.js';
import { ILAN_AYARI, ILAN_HESAPLARI, ilanSatiri, sahteIlanTerminali } from './sahteTerminal.js';

const TOKEN = 'd'.repeat(64);
const KANARYA = 'RPC-ILAN-KANARYA-17';
let k: ReturnType<typeof ilanKasaTestiKur>;
let sunucu: IpcSunucusu;
let istemci: Istemci;
let sahte: ReturnType<typeof sahteIlanTerminali>;
let o: { ayar: IlanAyari; kasaAcik: boolean };
let sayac = 0;

async function cagir(method: string, params: unknown = {}) {
  const id = `i${++sayac}`;
  istemci.gonder({ v: 1, id, method, params });
  return YanitSemasi.parse(await istemci.bul(s => typeof s === 'object' && s !== null && 'id' in s && s.id === id));
}

async function ac(servisVar = true) {
  sunucu = new IpcSunucusu({ soketYolu: join(k.dizin, 'h.sock'), token: TOKEN, hostVersion: '1', kayitModu: new KayitModu({ takmaAdlar: () => ({}) }) });
  const servis = ilanServisiKur({
    kasa: () => (o.kasaAcik ? k.kasa.ilan() : null), ayar: () => o.ayar, hesaplar: () => ILAN_HESAPLARI,
    kayitModu: () => sunucu.kayitModu.acik,
  });
  servis.bagla(sahte.terminal);
  ilanMetotlariKaydet(sunucu, servisVar ? servis : null);
  await sunucu.dinle();
  istemci = await Istemci.ac(join(k.dizin, 'h.sock'));
  istemci.gonder({ protocolVersion: 1, token: TOKEN, rol: 'ui' });
  await istemci.bekle(1);
}

beforeEach(() => {
  k = ilanKasaTestiKur(Date.now);
  const kok = join(k.dizin, 'kisisel');
  mkdirSync(kok, { mode: 0o700 });
  sahte = sahteIlanTerminali(kok);
  o = { ayar: ILAN_AYARI, kasaAcik: true };
});

afterEach(async () => {
  istemci.soket.destroy();
  await sunucu.kapat();
  k.temizle();
});

it('baslat, liste ve işaretle sözleşmeye uyar; kayıt modunda hiçbiri açılmaz ve metin sızmaz', async () => {
  await ac();
  const b = await cagir('ilan.baslat');
  if (!b.ok) throw new Error(b.hata.mesaj);
  const suren = IlanSurenSemasi.parse(b.result);
  writeFileSync(join(k.dizin, 'kisisel', 'is-arama', 'tarama', suren.taramaId, 'sonuc.jsonl'),
    ilanSatiri({ tur: 'ilan', url: 'https://www.kariyer.net/is-ilani/1', baslik: KANARYA, sirket: 'Örnek', aciklama: 'React' }));
  const d = await cagir('ilan.durum');
  expect(d).toMatchObject({ ok: true, result: { etkin: true, suren: { taramaId: suren.taramaId } } });
  const l = await cagir('ilan.liste', {});
  if (!l.ok) throw new Error(l.hata.mesaj);
  const [ilan] = IlanListeSonucuSemasi.parse(l.result).ilanlar;
  expect(ilan).toMatchObject({ baslik: { sinif: 'ozel', deger: KANARYA }, sirket: { sinif: 'ozel', deger: 'Örnek' }, puan: 50, durum: 'yeni' });
  if (ilan === undefined) throw new Error('ilan yok');
  expect(await cagir('ilan.isaretle', { anahtar: ilan.anahtar, durum: 'vazgecildi' }))
    .toMatchObject({ ok: true, result: { anahtar: ilan.anahtar, durum: 'vazgecildi' } });
  expect(await cagir('ilan.ertele', { kip: 'sonra' })).toMatchObject({ ok: true, result: { vadesiGeldi: false } });

  sunucu.kayitModu.ayarla(true);
  for (const m of ['ilan.durum', 'ilan.liste', 'ilan.baslat', 'ilan.ertele', 'ilan.isaretle']) {
    const y = await cagir(m, {});
    expect(y, m).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
    expect(JSON.stringify(y), m).not.toContain(KANARYA);
  }
  expect(sahte.baslatilan).toHaveLength(1);
});

it('geçersiz parametre, kapalı modül, kilitli kasa ve dolu Chrome kodlarla döner', async () => {
  await ac();
  expect(await cagir('ilan.ertele', { kip: 'yarin' })).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  expect(await cagir('ilan.baslat', { fazla: 1 })).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  expect(await cagir('ilan.isaretle', { anahtar: 'a'.repeat(43), durum: 'yeni' })).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  sahte.s.chromeBos = false;
  expect(await cagir('ilan.baslat')).toMatchObject({ ok: false, hata: { kod: 'chrome_mesgul' } });
  o.kasaAcik = false;
  expect(await cagir('ilan.durum')).toMatchObject({ ok: false, hata: { kod: 'kasa_kilitli' } });
  o.ayar = { etkin: false };
  expect(await cagir('ilan.baslat')).toMatchObject({ ok: false, hata: { kod: 'ilan_kapali' } });
  expect(await cagir('ilan.durum')).toMatchObject({ ok: true, result: { etkin: false } });
});

it('servis yoksa (kasasız kurulum) metotlar ilan_kapali döner', async () => {
  await ac(false);
  expect(await cagir('ilan.durum')).toMatchObject({ ok: false, hata: { kod: 'ilan_kapali' } });
  expect(await cagir('ilan.liste')).toMatchObject({ ok: false, hata: { kod: 'ilan_kapali' } });
});
