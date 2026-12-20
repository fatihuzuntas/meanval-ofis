import type { KosuTanimi, OfisYaml } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { finansCalisaniKur, type FinansBaglari } from '../../src/baslat/finansCalisani.js';
import type { AracYaniti } from '../../src/finansCalisani/araclar.js';
import type { SdkMcpKurucu } from '../../src/finansCalisani/index.js';
import { servisKur } from '../oneri/ortak.js';
import { kartEkle, kosuEkle, M1, sahteDefter, sahteSaat } from './ortak.js';

interface Arac { name: string; handler: (g: unknown) => Promise<AracYaniti> }

function kur(p: { profil?: string; kayitModu?: boolean } = {}) {
  const d = sahteDefter();
  d.s.musteri.detay = () => ({}) as never;
  const kayitModu = { acik: p.kayitModu === true };
  const sunucular: { tools: Arac[] }[] = [];
  const kurucu = ((s: { tools: Arac[] }) => { sunucular.push(s); return { type: 'sdk', name: 'ofis-finans', instance: {} }; }) as unknown as SdkMcpKurucu;
  const ayar = { crm: { url: 'https://showcase.test' }, calisanlar: [{ id: 'finansci', mcpProfili: p.profil ?? 'finans' }] };
  const etkin = () => ayar as unknown as OfisYaml;
  const f = finansCalisaniKur({
    db: d.db, etkin, kayitModu, ofisYamlYolu: '/tmp/ofis.yaml', saat: d.saat.simdi, hizSaati: sahteSaat(),
    sdkKurucu: () => Promise.resolve(kurucu),
  });
  const baglar: FinansBaglari = {
    musteri: d.s.musteri, oneri: servisKur(d.db).servis, uygulayici: d.s.uygulayici, bag: { liste: () => [] },
    bakim: () => null, fatura: () => null,
  };
  const tanim = (runId: string, erisim: KosuTanimi['erisim'] = 'tam'): KosuTanimi => ({
    runId, calisanId: 'finansci', hesapId: 'h', cwd: '/tmp', ekDizinler: [], model: 'm', erisim, kalkan: true,
    prompt: 'p', ekTalimat: '', tavan: { maxTurns: 1, zamanAsimiDk: 1 },
  });
  return { d, f, baglar, sunucular, tanim, kayitModu, ayar };
}

async function tahsilatUygula(sunucu: { tools: Arac[] }, oneriId: number): Promise<unknown> {
  await sunucu.tools.find((t) => t.name === 'musteri_detay')?.handler({ musteriId: M1 });
  const a = sunucu.tools.find((t) => t.name === 'bakim_karti_uygula');
  const y = await a?.handler({ musteriId: M1, oneriId });
  return JSON.parse(y?.content[0]?.text ?? 'null');
}

describe('finansCalisaniKur', () => {
  it('bağlanmadan, profil finans değilken, "is" görevde ve kayıt modunda null', async () => {
    const k = kur();
    const { runId } = kosuEkle(k.d.db);
    expect(await k.f.finansMcp(k.tanim(runId))).toBeNull();
    k.f.bagla(k.baglar);
    const is = kosuEkle(k.d.db, { hassasiyet: 'is' });
    expect(await k.f.finansMcp(k.tanim(is.runId))).toBeNull();
    k.kayitModu.acik = true;
    expect(await k.f.finansMcp(k.tanim(runId))).toBeNull();
    k.kayitModu.acik = false;
    expect(await k.f.finansMcp(k.tanim(runId))).not.toBeNull();
    const b = kur({ profil: 'blender' });
    b.f.bagla(b.baglar);
    expect(await b.f.finansMcp(b.tanim(kosuEkle(b.d.db).runId))).toBeNull();
  });

  it('kullanıcı görevinde doğrudan yazar; rutin, zincir ve sonraki adımda yalnız kart açar', async () => {
    const k = kur();
    k.f.bagla(k.baglar);
    const durumlar: unknown[] = [];
    // `ui: false`: GM kısayolu, not ataması gibi UI `gorev.olustur` dışı köken.
    for (const p of [{}, { rutin: true }, { plan: '{"adimlar":[]}' }, { idx: 1 }, { ui: false }]) {
      const { runId } = kosuEkle(k.d.db, p);
      await k.f.finansMcp(k.tanim(runId));
      const sunucu = k.sunucular.at(-1);
      if (sunucu === undefined) throw new Error('sunucu yok');
      durumlar.push(await tahsilatUygula(sunucu, kartEkle(k.d.db, 'tahsilat')));
    }
    expect(durumlar.map((x) => (x as { durum: string }).durum)).toEqual(['uygulandi', 'kart_acildi', 'kart_acildi', 'kart_acildi', 'kart_acildi']);
    expect(k.d.uygulananlar).toHaveLength(1);
  });

  it('salt okunur koşu yalnız okuma araçlarını alır; Showcase hedefi değişince null', async () => {
    const k = kur();
    k.f.bagla(k.baglar);
    const { runId } = kosuEkle(k.d.db);
    await k.f.finansMcp(k.tanim(runId, 'salt-okunur'));
    expect(k.sunucular[0]?.tools.map((t) => t.name)).not.toContain('odendi');
    k.ayar.crm.url = 'https://baska.test';
    expect(await k.f.finansMcp(k.tanim(runId))).toBeNull();
  });

  it('onay satırı gerçek koşu ve görevle damgalanır; koşu bitince yazım durur', async () => {
    const k = kur();
    k.f.bagla(k.baglar);
    const { runId, gorevId } = kosuEkle(k.d.db);
    await k.f.finansMcp(k.tanim(runId));
    const sunucu = k.sunucular[0];
    if (sunucu === undefined) throw new Error('sunucu yok');
    await tahsilatUygula(sunucu, kartEkle(k.d.db, 'tahsilat'));
    expect(k.d.db.get('SELECT run_id, task_id FROM approval')).toEqual({ run_id: runId, task_id: gorevId });
    k.d.db.run("UPDATE run SET status = 'iptal' WHERE id = ?", runId);
    expect(await tahsilatUygula(sunucu, kartEkle(k.d.db, 'tahsilat'))).toMatchObject({ hata: 'kosu_bitti' });
  });
});
