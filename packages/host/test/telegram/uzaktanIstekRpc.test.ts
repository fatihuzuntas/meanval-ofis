// `calistir.uzaktanListe` / `calistir.uzaktanKarar` IPC: sözleşme, kayıt modu sunumu (proje takma adla,
// komut çıkmaz), onayda kayıt modu reddi.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOKOL_SURUMU, SONUC_SOZLESMELERI, UzaktanIstekListeSonucuSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalistirServisi } from '../../src/calistir/servis.js';
import { cikisaHazirla, SUZGEC_HATASI } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { UzaktanIstekDeposu } from '../../src/telegram/uzaktanIstekler.js';
import { uzaktanIstekMetotlariKaydet } from '../../src/telegram/uzaktanIstekRpc.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

const TOKEN = 'ef'.repeat(32);
const SOZLUK = { 'selvi-web': 'Proje 1' };
const PLAN = { kok: '/Users/ornek/selvi-web', cwd: '.', komut: 'pnpm build && git push', betikOzeti: null };

function listeHazirla(mod: KayitModu, result: unknown): unknown {
  const sunum = SONUC_SOZLESMELERI['calistir.uzaktanListe']?.sunum;
  const y = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result }, baslangic: mod.anlik(), sunum }, mod);
  return y.ok ? y.result : y;
}

describe('kayıt modu sunumu', () => {
  const depo = new UzaktanIstekDeposu({ saat: () => 10 });
  depo.ekle({
    projeId: 'selvi-web', profilId: 'dev', neden: 'dis_eylem', plan: { ...PLAN, komut: 'pnpm dev' }, yetkiVar: () => true,
    betikler: { dev: 'selvi-yayinla && vite' },
  });
  const sonuc = { istekler: depo.liste() };

  it('sözleşme ad içerebilir sayılır ve yapı bilen sunum taşır', () => {
    expect(SONUC_SOZLESMELERI['calistir.uzaktanListe']?.adIcermez).toBe(false);
    expect(SONUC_SOZLESMELERI['calistir.uzaktanKarar']?.adIcermez).toBe(true);
  });

  it('proje takma ad alır, sözlük dışı profil gizlenir, plan çıkmaz; onaylanabilirlik korunur', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    mod.ayarla(true);
    const s = UzaktanIstekListeSonucuSemasi.parse(listeHazirla(mod, sonuc));
    expect(sonuc.istekler[0]?.guvenlikNedeni).toMatch(/selvi-yayinla/);
    expect(s.istekler[0]).toMatchObject({
      projeId: 'Proje 1', profilId: 'gizli', guvenlikNedeni: null, plan: null, onaylanabilir: true, neden: 'dis_eylem',
    });
    expect(JSON.stringify(s)).not.toMatch(/selvi|vite|pnpm/);
  });

  it('kayıt modu sunumu alan alan kurulur: çıktı anahtarları sabit, eksik planlı istek onaylanamaz kalır', () => {
    const d = new UzaktanIstekDeposu({ saat: () => 10 });
    const b: Record<string, string> = { dev: `vite --host ${'a'.repeat(2500)}` };
    d.ekle({ projeId: 'selvi-web', profilId: 'dev', neden: 'dis_eylem', plan: { ...PLAN, komut: 'pnpm dev' }, yetkiVar: () => true, betikler: b });
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    mod.ayarla(true);
    const s = UzaktanIstekListeSonucuSemasi.parse(listeHazirla(mod, { istekler: d.liste() }));
    expect(Object.keys(s.istekler[0] ?? {}).sort()).toEqual(
      ['guvenlikNedeni', 'istekId', 'neden', 'onaylanabilir', 'plan', 'profilId', 'projeId', 'sonGecerlilik', 'ts']);
    expect(s.istekler[0]).toMatchObject({ plan: null, guvenlikNedeni: null, onaylanabilir: false });
  });

  it('mod kapalıyken plan görünür; sözlük yoksa mod açıkken fail-closed', () => {
    expect(listeHazirla(new KayitModu({ takmaAdlar: () => SOZLUK }), sonuc)).toMatchObject({
      istekler: [{ projeId: 'selvi-web', plan: { komut: 'pnpm dev', betikler: [{ ad: 'dev', govde: 'selvi-yayinla && vite' }], eksik: false } }],
    });
    const mod = new KayitModu();
    mod.ayarla(true);
    expect(listeHazirla(mod, sonuc)).toMatchObject({ ok: false, hata: SUZGEC_HATASI });
  });
});

describe('IPC kaydı', () => {
  let dizin: string;
  let sunucu: IpcSunucusu;
  let mod: KayitModu;
  let depo: UzaktanIstekDeposu;
  const baslat = vi.fn<CalistirServisi['baslat']>();
  const istemciler: Istemci[] = [];

  beforeEach(async () => {
    dizin = await mkdtemp(join(tmpdir(), 'uirpc-'));
    mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    sunucu = new IpcSunucusu({ soketYolu: join(dizin, 's', 'host.sock'), token: TOKEN, hostVersion: '1.0.0', kayitModu: mod });
    depo = new UzaktanIstekDeposu();
    uzaktanIstekMetotlariKaydet(sunucu, { uzaktanIstekler: depo, baslat, uzaktanHazirlik: async () => ({ durum: 'hazir', plan: PLAN }) });
    await sunucu.dinle();
  });
  afterEach(async () => {
    for (const i of istemciler.splice(0)) i.soket.destroy();
    await sunucu.kapat();
    await rm(dizin, { recursive: true, force: true });
  });

  let sayac = 0;
  async function cagir(method: string, params: unknown): Promise<{ ok: boolean; result?: unknown; hata?: { kod: string } }> {
    const i = await Istemci.ac(join(dizin, 's', 'host.sock'));
    istemciler.push(i);
    i.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
    await i.bekle(1);
    const id = `u${++sayac}`;
    i.gonder({ v: PROTOKOL_SURUMU, id, method, params });
    return (await i.bul(idIle(id))) as { ok: boolean; result?: unknown; hata?: { kod: string } };
  }

  it('liste, geçersiz parametre, bilinmeyen istek ve kayıt modunda onay', async () => {
    const k = depo.ekle({ projeId: 'selvi-web', profilId: 'dev', neden: 'onay_gerekli', plan: PLAN, yetkiVar: () => true });
    expect((await cagir('calistir.uzaktanListe', {})).result).toMatchObject({ istekler: [{ istekId: k.istekId, plan: { komut: PLAN.komut } }] });
    expect((await cagir('calistir.uzaktanKarar', { istekId: 'x', karar: 'onayla' })).hata?.kod).toBe('gecersiz_istek');
    expect((await cagir('calistir.uzaktanKarar', { istekId: '22222222-2222-4222-8222-222222222222', karar: 'reddet' })).hata?.kod)
      .toBe('uzaktan_istek_yok');
    mod.ayarla(true);
    expect((await cagir('calistir.uzaktanKarar', { istekId: k.istekId, karar: 'onayla' })).hata?.kod).toBe('kayit_modu');
    expect(baslat).not.toHaveBeenCalled();
    expect((await cagir('calistir.uzaktanKarar', { istekId: k.istekId, karar: 'reddet' })).result)
      .toEqual({ istekId: k.istekId, durum: 'reddedildi', procId: null });
  });
});
