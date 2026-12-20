import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OfisYamlSemasi, type IntakeKayitDurumu, type IntakeOnayHazirlaParams } from '@ofis/contracts';
import { parse } from 'yaml';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { ConfigYazici, icerikOzetiHesapla } from '../../src/config/yazici.js';
import { dbAc } from '../../src/db.js';
import { IntakeKayit } from '../../src/intake/kaydet.js';
import { migrationUygula, MIGRATIONLAR } from '../../src/migrations/index.js';
import { intake003 } from '../../src/migrations/003_m1a_intake.js';
import { SHOWCASE_YAZMA_ANAHTARI, ShowcaseBellekAnahtarlari } from '../../src/showcase/anahtar.js';
import { ShowcaseIstemcisi } from '../../src/showcase/istemci.js';
import { ShowcaseIntakeSemasi, type ShowcaseIntake } from '../../src/showcase/intakeSemasi.js';
import { IntakeCiktilari } from '../../src/showcase/kayitCiktilari.js';

export const HEDEF = 'https://showcase.example';
export const MEVCUT_ID = randomUUID();

function testYaml(projeKoku: string): string {
  return `# Üst yorum
surum: 4
ofis: {ad: Test Ofis, projeKoku: ${projeKoku}}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
  ark: {ad: ARK}
projeler:
  crm-vitrin:
    kurum: meanval # CRM yorumu
    durum: aktif
  bagimsiz:
    kurum: meanval # Kurum yorumu
    durum: aktif
crm:
  kaynak: crm-vitrin
  sir: ofis.showcase.service
  url: ${HEDEF}
`;
}

export function testKur(kok: string, fetchFn: typeof fetch, cozumleFn?: (ad: string) => Promise<readonly string[]>) {
  const dosyaYolu = join(kok, 'ofis.yaml');
  const dbYolu = join(kok, 'ofis.db');
  const ciktiYolu = join(kok, 'ciktilar');
  const projeKoku = join(kok, 'projeler');
  const yamlMetni = testYaml(projeKoku);
  writeFileSync(dosyaYolu, yamlMetni);
  const yamlOku = () => readFileSync(dosyaYolu, 'utf8');
  let onayli = yamlMetni;
  const config = {
    dosyaYolu, yazici: new ConfigYazici(),
    etkinYapilandirma: () => OfisYamlSemasi.parse(parse(onayli)),
    onayliOzetAl: () => icerikOzetiHesapla(onayli),
  };
  const crmOlustur = (hedef: string) => new ShowcaseIstemcisi({
    ag: new FetchSarmal({ fetchFn, showcaseUrl: hedef, ...(cozumleFn ? { cozumleFn } : {}) }),
    anahtarlar: new ShowcaseBellekAnahtarlari({ [SHOWCASE_YAZMA_ANAHTARI]: 'yazma-token-sahte' }),
  });
  const ac = (hedef = HEDEF) => {
    const db = dbAc(dbYolu);
    migrationUygula(db, [...MIGRATIONLAR.filter(m => m.surum < 3), intake003]);
    return { db, kayit: new IntakeKayit({
      db, config, crm: crmOlustur(hedef), ciktilar: new IntakeCiktilari(ciktiYolu),
      cikarim: { cikar: async () => ({ tur: 'form', neden: 'hata' }) },
      simdi: () => Date.parse('2026-11-22T22:30:00Z'),
    }) };
  };
  return { ac, config, ciktiYolu, dosyaYolu, yamlOku, yamlOnayla: () => { onayli = yamlOku(); } };
}

export function govdeAl(init?: RequestInit): ShowcaseIntake {
  return ShowcaseIntakeSemasi.parse(JSON.parse(String(init?.body)));
}

export function makbuzUret(g: ShowcaseIntake) {
  return {
    receipt_id: randomUUID(), mutation_key: g.mutation_key, created_at: '2026-11-22T22:30:01.000Z',
    result: {
      customer_id: g.customer.mode === 'existing' ? g.customer.id : randomUUID(), customer_created: g.customer.mode === 'new',
      proposal_id: randomUUID(), section_ids: g.proposal.sections.map(() => randomUUID()),
      example_ids: g.proposal.examples.map(() => randomUUID()), project_detail_id: g.project ? randomUUID() : null,
      payments: g.payments.map(o => ({ key: o.key, id: randomUUID() })),
      services: g.services.map(h => ({ key: h.key, id: randomUUID() })),
    },
  };
}
export type SahteMakbuz = ReturnType<typeof makbuzUret>;
export function makbuzYanit(m: SahteMakbuz, replay = false) {
  return Response.json({ ...m, request_id: randomUUID(), replay }, { status: replay ? 200 : 201 });
}

export async function taslakAc(kayit: IntakeKayit, alanlar: Record<string, unknown> = {}) {
  const { oturumId } = await kayit.oturumlar.baslat();
  await kayit.oturumlar.yanitla({ oturumId, alanlar: {
    musteriAd: 'Sentetik Müşteri', baslik: 'Sentetik site', fiyat: { tutarKurus: 150_025, paraBirimi: 'TRY' },
    baslangic: '2026-11-24', bitis: '2026-12-03',
    odemePlani: [{ key: 'pesin', tutarKurus: 150_025, paraBirimi: 'TRY', vade: '2026-11-25', aciklama: null }],
    proje: { projeAdi: 'Sentetik site', yerelKlasor: '/tmp/sentetik', repo: null, durum: 'gecici' },
    musteridenBeklenenler: [{ soru: 'Logo dosyası', yanit: null, tarih: '2026-11-26', sorumlu: 'İletişim kişisi' }],
    ...alanlar,
  } });
  return oturumId;
}

export function secim(oturumId: string, ek: Partial<IntakeOnayHazirlaParams> = {}): IntakeOnayHazirlaParams {
  return { oturumId, kurumId: 'meanval', niyet: 'is_kabul', yayin: false, musteri: { tur: 'yeni', slug: 'sentetik-musteri' }, ...ek };
}

export function onay(d: IntakeKayitDurumu) {
  if (!d.kart) throw new Error('Onay kartı yok');
  return { oturumId: d.oturumId, revizyon: d.revizyon, hash: d.kart.hash, onayId: d.kart.onayId };
}
