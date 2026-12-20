import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NotListeSonucuSemasi, YanitSemasi } from '@ofis/contracts';
import { KayitModu } from '../../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../../src/ipc/sunucu.js';
import { notlarMetotlariKaydet } from '../../../src/kisisel/notlar/rpc.js';
import { notlarServisiKur } from '../../../src/kisisel/notlar/servis.js';
import { Istemci } from '../../yardimci/istemci.js';
import { kasaKur, sahteGorevOlusturucu } from './kurulum.js';

const TOKEN = 'c'.repeat(64);
const KANARYA = 'RPC-NOT-KANARYA-31';
let dizin: string;
let sunucu: IpcSunucusu;
let kasa: ReturnType<typeof kasaKur>;
let gorev: ReturnType<typeof sahteGorevOlusturucu>;
let istemci: Istemci;
let sayac = 0;

async function cagir(method: string, params: unknown = {}) {
  const id = `i${++sayac}`;
  istemci.gonder({ v: 1, id, method, params });
  return YanitSemasi.parse(await istemci.bul(s => typeof s === 'object' && s !== null && 'id' in s && s.id === id));
}

beforeEach(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'nr-'));
  kasa = kasaKur(join(dizin, 'k.db'));
  gorev = sahteGorevOlusturucu();
  const servis = notlarServisiKur({ kasa: () => kasa, ayar: () => ({ etkin: true }), gorevOlustur: () => gorev.olustur });
  sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'h.sock'), token: TOKEN, hostVersion: '1', kayitModu: new KayitModu({ takmaAdlar: () => ({}) }) });
  notlarMetotlariKaydet(sunucu, servis);
  await sunucu.dinle();
  istemci = await Istemci.ac(join(dizin, 'h.sock'));
  istemci.gonder({ protocolVersion: 1, token: TOKEN, rol: 'ui' });
  await istemci.bekle(1);
});

afterEach(async () => {
  istemci.soket.destroy();
  await sunucu.kapat();
  kasa.db.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

it('kaydet, liste ve atama akışı sözleşmeye uyar; kayıt modunda hiçbiri açılmaz ve metin sızmaz', async () => {
  const k = await cagir('not.kaydet', { tur: 'yapilacak', sinif: 'ozel', baslik: KANARYA });
  if (!k.ok) throw new Error(k.hata.mesaj);
  const { id } = k.result as { id: string };
  const l = await cagir('not.liste', {});
  if (!l.ok) throw new Error(l.hata.mesaj);
  expect(NotListeSonucuSemasi.parse(l.result).ogeler[0]?.baslik).toEqual({ sinif: 'ozel', deger: KANARYA });

  const onizle = await cagir('not.ataOnizle', { id, calisanId: 'c1' });
  if (!onizle.ok) throw new Error(onizle.hata.mesaj);
  const hash = (onizle.result as { onizlemeHash: string }).onizlemeHash;
  const ata = await cagir('not.ata', { id, calisanId: 'c1', onizlemeHash: hash });
  expect(ata).toMatchObject({ ok: true, result: { id, tekrar: false } });
  expect(gorev.girdiler).toHaveLength(1);

  sunucu.kayitModu.ayarla(true);
  for (const m of ['not.liste', 'not.kaydet', 'not.ataOnizle', 'not.ata']) {
    const y = await cagir(m, { id, tur: 'not', sinif: 'ozel', baslik: 'x', calisanId: 'c1', onizlemeHash: hash });
    expect(y.ok, m).toBe(false);
    expect(JSON.stringify(y), m).not.toContain(KANARYA);
  }
});

it('geçersiz parametre ve saglik atama isteği reddedilir; 0 görev', async () => {
  expect(await cagir('not.kaydet', { tur: 'not', sinif: 'ozel', baslik: '' })).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  expect(await cagir('not.kaydet', { id: crypto.randomUUID(), tur: 'not', sinif: 'ozel', baslik: 'x' }))
    .toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  const k = await cagir('not.kaydet', { tur: 'not', sinif: 'saglik', baslik: 'ilac notu' });
  if (!k.ok) throw new Error(k.hata.mesaj);
  const { id } = k.result as { id: string };
  expect(await cagir('not.ata', { id, calisanId: 'c1', onizlemeHash: 'a'.repeat(43) })).toMatchObject({ ok: false, hata: { kod: 'saglik_atanamaz' } });
  expect(gorev.girdiler).toHaveLength(0);
});

it('not.ertele yalnız vadeyi değiştirir; fazla alan, eski revizyon ve kayıt modu reddedilir', async () => {
  const k = await cagir('not.kaydet', { tur: 'yapilacak', sinif: 'ozel', baslik: KANARYA, vade: '2026-11-24', vadeSaati: '09:15' });
  if (!k.ok) throw new Error(k.hata.mesaj);
  const { id } = k.result as { id: string };
  const once = kasa.db.get<{ veri_enc: Uint8Array }>('SELECT veri_enc FROM personal_item WHERE id = ?', id)!;
  expect(await cagir('not.ertele', { id, revizyon: 1, vade: '2026-11-25', baslik: KANARYA })).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  expect(await cagir('not.ertele', { id, revizyon: 1, vade: '2026-11-25', vadeSaati: '10:00' })).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  expect(await cagir('not.ertele', { id, revizyon: 1, vade: '2026-11-25' })).toMatchObject({ ok: true, result: { id, revizyon: 2, sinif: 'ozel' } });
  expect(await cagir('not.ertele', { id, revizyon: 1, vade: '2026-11-26' })).toMatchObject({ ok: false, hata: { kod: 'revizyon_degisti' } });
  const sonra = kasa.db.get<{ veri_enc: Uint8Array; due_date: string }>('SELECT veri_enc, due_date FROM personal_item WHERE id = ?', id)!;
  expect(Buffer.from(sonra.veri_enc).equals(Buffer.from(once.veri_enc))).toBe(true);
  expect(sonra.due_date).toBe('2026-11-25');
  const l = await cagir('not.liste', {});
  if (!l.ok) throw new Error(l.hata.mesaj);
  expect(NotListeSonucuSemasi.parse(l.result).ogeler[0]).toMatchObject({ vade: '2026-11-25', vadeSaati: '09:15', revizyon: 2 });

  sunucu.kayitModu.ayarla(true);
  const y = await cagir('not.ertele', { id, revizyon: 2, vade: '2026-11-27' });
  expect(y).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
  sunucu.kayitModu.ayarla(false);
  expect(kasa.db.get<{ due_date: string }>('SELECT due_date FROM personal_item WHERE id = ?', id)?.due_date).toBe('2026-11-25');
});
