import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import {
  type KurumEslemeOnaylaParams, type OfisYaml, type ProjeCoolifyAtaParams, type ProjeKurumAtaParams, type ProjeTanimi,
} from '@ofis/contracts';
import { isMap, type Document } from 'yaml';
import { PROJE_BLOK_BOYU, portTabani, portTabanlariDagit } from '../calistir/port.js';
import { dugumuGuncelle } from '../config/belgeMaskesi.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { MEANVAL, type OfisYamlBagi } from '../showcase/bag.js';

export interface EslemeAdayi {
  projeId: string;
  proje: Omit<ProjeTanimi, 'kurum'>;
}

/** Öneri sırası: kurumun `projeTohumlari` → GitHub repo/sahip eşleşmesi → Meanval. Arşivli kurum önerilmez. */
function oner(veri: OfisYaml, aday: EslemeAdayi): string {
  const tohum = Object.entries(veri.kurumlar).find(([, k]) => !k.arsiv && k.projeTohumlari?.includes(aday.projeId));
  if (tohum) return tohum[0];
  const repo = aday.proje.repoId?.toLowerCase();
  if (repo?.includes('/')) {
    const eslesenler = Object.entries(veri.kurumlar).filter(([, k]) => !k.arsiv &&
      (k.github?.repolar?.some(r => r.toLowerCase() === repo) ||
        k.github?.sahipler?.some(s => repo.split('/')[0] === s.toLowerCase())));
    if (eslesenler.length === 1) return eslesenler[0]?.[0] ?? MEANVAL;
  }
  return MEANVAL;
}

const TR: Readonly<Record<string, string>> = { ı: 'i', İ: 'I', ş: 's', Ş: 'S', ğ: 'g', Ğ: 'G', ü: 'u', Ü: 'U', ö: 'o', Ö: 'O', ç: 'c', Ç: 'C' };

/** Klasör adından proje kimliği: geçerliyse aynen, değilse ASCII küçük harf tireli; boşsa null. */
export function projeKimligiOner(ad: string): string | null {
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(ad)) return ad;
  const ascii = ad.replace(/[ıİşŞğĞüÜöÖçÇ]/g, c => TR[c] ?? c).normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const slug = ascii.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '').slice(0, 160);
  return slug === '' ? null : slug;
}

function yolNormal(yol: string): string {
  const acik = yol === '~' ? homedir() : yol.startsWith('~/') ? join(homedir(), yol.slice(2)) : yol;
  return isAbsolute(acik) ? resolve(acik) : acik;
}

function siraAnahtari(a: EslemeAdayi): string {
  return `${a.proje.repoId?.toLowerCase() ?? ''}\0${a.proje.yol ?? ''}\0${a.projeId}`;
}

/**
 * Var olan projelerin bloklarıyla çakışmayan ilk `4100 + 10×k` tabanı; yer yoksa null. Portsuz
 * projelerin blokları ÇALIŞTIR'la aynı dağıtımdan gelir (bulgu 13).
 */
function bosPortTabani(doc: Document): number | null {
  const projeler = Object.entries((doc.toJS() as { projeler?: Record<string, { port?: unknown } | null> }).projeler ?? {});
  const dolu = [...portTabanlariDagit(projeler.map(([id, p]) => [id, typeof p?.port === 'number' ? p.port : undefined] as const)).values()];
  for (let k = 0; k < 6000; k++) {
    const t = portTabani(undefined, k);
    if (t + PROJE_BLOK_BOYU > 65535) break;
    if (!dolu.some(d => Math.abs(d - t) < PROJE_BLOK_BOYU)) return t;
  }
  return null;
}

function projeKurumunuDogrula(doc: Document, projeId: string, kurumId: string, onayliCrm?: string) {
  if (kurumId !== MEANVAL && (projeId === onayliCrm || projeId === doc.getIn(['crm', 'kaynak']))) {
    throw new IpcHatasi('showcase_kurum_sabit', 'Showcase projesi Meanval kurumunda kalır');
  }
  if (!doc.hasIn(['kurumlar', kurumId]) || doc.getIn(['kurumlar', kurumId, 'arsiv']) === true) {
    throw new IpcHatasi('kurum_yok', 'Seçilen kurum etkin değil');
  }
}

export class KurumEsleme {
  readonly #kartlar = new Map<string, { id: string; imza: string }>();

  constructor(private readonly bag: OfisYamlBagi, private readonly adaylariAl: () => readonly EslemeAdayi[]) {}

  /**
   * Kartlık adaylar (kusur 14): YAML'da aynı repo ya da yolla kayıtlı olan atlanır; kimlik klasör
   * adından ASCII'ye indirgenir; aynı adlı klonlar (ya da başka repoya ait YAML kimliği) sahip
   * önekiyle ayrışır. Sıralama kararlıdır: aynı girdi aynı kimlikleri verir.
   */
  #adaylar(veri: OfisYaml) {
    const projeler = veri.projeler ?? {};
    const kayitliRepo = new Set(Object.values(projeler).flatMap(p => typeof p.repoId === 'string' ? [p.repoId.toLowerCase()] : []));
    const kayitliYol = new Set(Object.values(projeler).flatMap(p => p.yol === undefined ? [] : [yolNormal(p.yol)]));
    const ham = this.adaylariAl().filter(a => !(a.proje.repoId && kayitliRepo.has(a.proje.repoId.toLowerCase()))
      && !(a.proje.yol !== undefined && kayitliYol.has(yolNormal(a.proje.yol))))
      .map(a => ({ ...a, temel: projeKimligiOner(a.projeId) }))
      .filter((a): a is typeof a & { temel: string } => a.temel !== null);
    const tekrar = new Map<string, number>();
    for (const a of ham) tekrar.set(a.temel, (tekrar.get(a.temel) ?? 0) + 1);
    const kullanilan = new Set(Object.keys(projeler));
    const atanan = new Map<(typeof ham)[number], string>();
    // Kimlikler kararlı sırayla atanır; kartlar girdi sırasında kalır.
    for (const a of [...ham].sort((x, y) => siraAnahtari(x).localeCompare(siraAnahtari(y)))) {
      const yamlda = Object.hasOwn(projeler, a.temel) ? projeler[a.temel] : undefined;
      // Aynı kimlikli YAML projesi ayrı bir repoya ait olduğu kanıtlı değilse aynı proje sayılır (eski davranış).
      if (yamlda !== undefined && !(typeof yamlda.repoId === 'string' && a.proje.repoId
        && yamlda.repoId.toLowerCase() !== a.proje.repoId.toLowerCase())) continue;
      const sahip = a.proje.repoId?.split('/')[0];
      let id = (yamlda !== undefined || (tekrar.get(a.temel) ?? 0) > 1) && sahip
        ? projeKimligiOner(`${sahip}-${a.temel}`) ?? a.temel : a.temel;
      const kok = id;
      for (let i = 2; kullanilan.has(id); i++) id = `${kok.slice(0, 150)}-${i}`;
      kullanilan.add(id);
      atanan.set(a, id);
    }
    const adaylar = new Map<string, EslemeAdayi['proje']>();
    for (const a of ham) {
      const id = atanan.get(a);
      if (id !== undefined) adaylar.set(id, a.proje);
    }
    for (const id of this.#kartlar.keys()) if (!adaylar.has(id)) this.#kartlar.delete(id);
    return adaylar;
  }

  kartlar() {
    const veri = this.bag.etkinYapilandirma();
    if (!veri) return [];
    return [...this.#adaylar(veri)].map(([projeId, proje]) => {
      const onerilenKurumId = oner(veri, { projeId, proje });
      const imza = JSON.stringify({ proje, onerilenKurumId });
      const onceki = this.#kartlar.get(projeId);
      const kartId = onceki?.imza === imza ? onceki.id : randomUUID();
      this.#kartlar.set(projeId, { id: kartId, imza });
      return { kartId, projeId, ...(proje.yol ? { yol: proje.yol } : {}),
        ...(proje.repoId ? { repoId: proje.repoId } : {}), onerilenKurumId,
        secenekler: ['meanval', 'diger'] as const };
    });
  }

  async onayla({ eslemeler, yeniKurum }: KurumEslemeOnaylaParams) {
    const veri = this.bag.etkinYapilandirma();
    if (!veri) throw new IpcHatasi('config_yok', 'Onaylı yapılandırma bulunamadı');
    const adaylar = this.#adaylar(veri);
    const tekil = new Set(eslemeler.map(e => e.projeId));
    if (tekil.size !== eslemeler.length || (yeniKurum && !eslemeler.some(e => e.kurumId === yeniKurum.id))) {
      throw new IpcHatasi('gecersiz_istek', 'Eşleme kararları geçersiz');
    }
    await this.#yaz(doc => {
      if (yeniKurum) {
        if (doc.hasIn(['kurumlar', yeniKurum.id])) throw new IpcHatasi('kurum_var', 'Bu kurum kimliği zaten kullanılıyor');
        doc.setIn(['kurumlar', yeniKurum.id], yeniKurum.kurum);
      }
      for (const e of eslemeler) {
        const proje = adaylar.get(e.projeId);
        const kart = this.#kartlar.get(e.projeId);
        const onerilenKurumId = proje && oner(veri, { projeId: e.projeId, proje });
        if (!proje || kart?.id !== e.kartId || kart.imza !== JSON.stringify({ proje, onerilenKurumId }) ||
            doc.hasIn(['projeler', e.projeId])) {
          throw new IpcHatasi('esleme_bayat', 'Kurum eşleme kartını yenileyin');
        }
        projeKurumunuDogrula(doc, e.projeId, e.kurumId, veri.crm?.kaynak);
        // Kalıcı port tabanı YAML'a yazılır (kusur 20): sıra değişse de OAuth callback portu kaymaz.
        const port = proje.port ?? bosPortTabani(doc);
        doc.setIn(['projeler', e.projeId], { ...proje, kurum: e.kurumId, ...(port === null ? {} : { port }) });
      }
    });
    for (const e of eslemeler) this.#kartlar.delete(e.projeId);
    return { adet: eslemeler.length };
  }

  async ata({ projeId, kurumId }: ProjeKurumAtaParams) {
    await this.#yaz(doc => {
      projeKurumunuDogrula(doc, projeId, kurumId, this.bag.etkinYapilandirma()?.crm?.kaynak);
      if (!doc.hasIn(['projeler', projeId])) throw new IpcHatasi('proje_yok', 'Proje bulunamadı');
      dugumuGuncelle(doc, ['projeler', projeId, 'kurum'], kurumId);
    });
    return { adet: 1 };
  }

  /**
   * Claude koşularının Coolify paneli: `canli.coolify` düğümü. Kural yasam/canli.ts ile aynı (panel var ve
   * aynı kurumda). Doğrulama onaylı yapılandırmadan; yazım beklenen özetle, yani aynı belgeye yapılır.
   */
  async coolifyAta({ projeId, panelId }: ProjeCoolifyAtaParams) {
    const veri = this.bag.etkinYapilandirma();
    if (!veri) throw new IpcHatasi('config_yok', 'Onaylı yapılandırma bulunamadı');
    const proje = veri.projeler && Object.hasOwn(veri.projeler, projeId) ? veri.projeler[projeId] : undefined;
    if (!proje) throw new IpcHatasi('proje_yok', 'Proje bulunamadı');
    if (panelId !== null && !veri.ortamlar?.coolify?.some(p => p.id === panelId && p.kurum === proje.kurum)) {
      throw new IpcHatasi('panel_yok', 'Panel bu projenin kurumunda tanımlı değil');
    }
    const mevcut = proje.canli?.coolify?.panel ?? null;
    if (mevcut === panelId) return { adet: 1 };
    const yol = ['projeler', projeId, 'canli'];
    await this.#yaz(doc => {
      if (panelId !== null) {
        if (doc.hasIn(yol)) dugumuGuncelle(doc, [...yol, 'coolify'], { panel: panelId });
        else doc.setIn(yol, { coolify: { panel: panelId } });
        return;
      }
      doc.deleteIn([...yol, 'coolify']);
      // Yalnız coolify taşıyan canli düğümü boş kalmasın.
      const canli = doc.getIn(yol, true);
      if (isMap(canli) && canli.items.length === 0) doc.deleteIn(yol);
    });
    return { adet: 1 };
  }

  async #yaz(duzenle: (doc: Document) => void) {
    const ozet = this.bag.onayliOzetAl();
    if (!ozet) throw new IpcHatasi('config_yok', 'Onaylı yapılandırma bulunamadı');
    try {
      await this.bag.yazici.belgeGuncelle(this.bag.dosyaYolu, duzenle, { beklenenOzet: ozet });
    } catch (e) {
      if (e instanceof IpcHatasi) throw e;
      throw new IpcHatasi('yaml_yazilamadi', 'Kurum eşlemesi kaydedilemedi');
    }
  }
}
