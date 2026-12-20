// Bulgu 12: domain vade kimliği kalemden türetilir; başka kalem eklenip çıkınca aynı kalemin
// kimliği (dolayısıyla teslim anahtarı) değişmez. Eski `proje-alan-adi:<müşteri>` kimliği,
// anlıkta tuttuğu kalemde kalır, başka kaleme devredilmez.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchSarmalOlustur } from '../../src/ag/fetchSarmal.js';
import { dbAc } from '../../src/db.js';
import { finansSnapshotDeposuOlustur } from '../../src/finans/depo.js';
import { FinansIstemcisi } from '../../src/finans/istemci.js';
import { FinansServisi } from '../../src/finans/zamanlayici.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { ornekOzet } from './s7Yardimci.js';

const URL = 'https://showcase.example';
const simdi = Date.parse('2026-11-22T06:00:00Z');
const ESKI = 'proje-alan-adi:cust-1';
let db: ReturnType<typeof dbAc>;

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
});
afterEach(() => db.kapat());

const uyari = (domain_expiry_date: string) => ({
  code: 'domain_match_required', customer_id: 'cust-1', service_id: null, service_period_end: null, domain_expiry_date,
});

function servis(yanitlar: string[][]) {
  const fetchFn = vi.fn<typeof fetch>();
  for (const tarihler of yanitlar) fetchFn.mockResolvedValueOnce(Response.json({ ...ornekOzet(), warnings: tarihler.map(uyari) }));
  const istemci = new FinansIstemcisi({
    fetchSarmal: fetchSarmalOlustur({ showcaseUrl: URL, fetchFn, cozumleFn: async () => ['93.184.216.34'] }),
    okumaTokeniAl: () => 'sentetik', saat: () => simdi,
  });
  return new FinansServisi({ db, istemci, saat: () => simdi });
}

const domainKimlikleri = async (finans: FinansServisi) => Object.fromEntries((await finans.yenile({ elle: true })).hizmetler
  .filter(h => h.kaynak === 'project_domain').map(h => [h.vadeTarihi, h.id]));

it('erken vade kalkınca geç vadenin kimliği değişmez; yeni kalem eski kimliği devralmaz', async () => {
  const finans = servis([['2026-12-01', '2026-12-12'], ['2026-12-12'], ['2026-11-30', '2026-12-12']]);
  const ilk = await domainKimlikleri(finans);
  expect(new Set(Object.values(ilk)).size).toBe(2);
  const ikinci = await domainKimlikleri(finans);
  expect(ikinci['2026-12-12']).toBe(ilk['2026-12-12']);
  const ucuncu = await domainKimlikleri(finans);
  expect(ucuncu['2026-12-12']).toBe(ilk['2026-12-12']);
  expect(ucuncu['2026-11-30']).not.toBe(ilk['2026-12-12']);
});

it('geriye uyum: eski anlıkta `proje-alan-adi:<müşteri>` taşıyan kalem kimliğini korur', async () => {
  const finans = servis([['2026-12-12'], ['2026-12-01', '2026-12-12'], ['2026-12-12']]);
  await finans.yenile({ elle: true });
  // Önceki sürümün anlığı: tek kalem eski kimlikle yazılmış.
  const kayit = finansSnapshotDeposuOlustur(db).oku();
  if (kayit?.ozet == null) throw new Error('anlık yok');
  db.run("UPDATE env_snapshot SET data_json = ? WHERE kind = 'finance'", JSON.stringify({
    ...kayit, ozet: { ...kayit.ozet, domains: kayit.ozet.domains?.map(d => ({ ...d, id: ESKI })) },
  }));
  const ikinci = await domainKimlikleri(finans);
  expect(ikinci['2026-12-12']).toBe(ESKI);
  expect(ikinci['2026-12-01']).not.toBe(ESKI);
  expect((await domainKimlikleri(finans))['2026-12-12']).toBe(ESKI);
});
