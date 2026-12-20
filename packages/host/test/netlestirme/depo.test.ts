import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { BagDepo } from '../../src/musteri/bagDepo.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { NetlestirmeDepo } from '../../src/netlestirme/depo.js';
import { kumele, type KumeleGirdisi } from '../../src/netlestirme/kumele.js';
import { NetlestirmeServisi } from '../../src/netlestirme/servis.js';

const AN = Date.parse('2026-11-25T09:00:00.000Z');
const bos = (): KumeleGirdisi => ({
  repolar: [], coolify: [], kesif: [], klasorler: [], hizmetler: [], baglar: [], etkin: null, bugun: '2026-11-25',
});

let db: Db;
beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
});
afterEach(() => { db.kapat(); });

describe('netleştirme deposu: eleme, kanıt değişimi ve yeni üye', () => {
  it('elenen aday aynı kanıtla yeniden hesapta geri gelmez; kanıt değişince yeniden_acildi=1 ile döner', () => {
    const depo = new NetlestirmeDepo(db);
    const ilk = kumele({
      ...bos(),
      repolar: [{ normalizedFullName: 'kullanici/deneme', owner: 'kullanici', roles: ['owner'], localPath: null }],
    });
    expect(depo.adaylariUygula(ilk.adaylar, AN)).toEqual({ yeniAdayAdedi: 1, yenidenAcilanAdedi: 0 });

    const elenen = depo.topluEle(['repo:kullanici/deneme'], 'deneme', AN + 1000);
    expect(elenen).toEqual({ elenenKumeler: ['repo:kullanici/deneme'], elenenAdayAdedi: 1 });

    // Aynı kanıtla yeniden hesap → geri gelmez
    expect(depo.adaylariUygula(ilk.adaylar, AN + 2000)).toEqual({ yeniAdayAdedi: 0, yenidenAcilanAdedi: 0 });
    expect(depo.kumeUyeleri('repo:kullanici/deneme')[0]).toMatchObject({ durum: 'elendi', yeniden_acildi: 0, eleme_nedeni: 'deneme' });

    // Üyenin kendi kalıcı kanıtı değişti (repo ortak oldu) → yeniden açılır
    const degisen = kumele({
      ...bos(),
      repolar: [{ normalizedFullName: 'kullanici/deneme', owner: 'kullanici', roles: ['collaborator'], localPath: null }],
    });
    expect(depo.adaylariUygula(degisen.adaylar, AN + 3000)).toEqual({ yeniAdayAdedi: 0, yenidenAcilanAdedi: 1 });
    expect(depo.kumeUyeleri('repo:kullanici/deneme')[0]).toMatchObject({ durum: 'acik', yeniden_acildi: 1, eleme_nedeni: null });
  });

  it('elenmiş repoya Coolify uygulaması katılınca yalnız yeni üye açılır (eski üye elendi kalır)', () => {
    const depo = new NetlestirmeDepo(db);
    const repo = { normalizedFullName: 'kullanici/deneme', owner: 'kullanici', roles: ['owner'], localPath: null };
    depo.adaylariUygula(kumele({ ...bos(), repolar: [repo] }).adaylar, AN);
    depo.topluEle(['repo:kullanici/deneme'], 'deneme', AN + 1000);
    const yeni = kumele({
      ...bos(), repolar: [repo],
      coolify: [{ panelId: 'p1', uuid: 'u1', ad: 'deneme', fqdnler: [], repo: 'kullanici/deneme', canli: true }],
    });
    expect(depo.adaylariUygula(yeni.adaylar, AN + 2000)).toEqual({ yeniAdayAdedi: 1, yenidenAcilanAdedi: 0 });
    const uyeler = depo.kumeUyeleri('coolify:p1:u1');
    expect(uyeler.find((u) => u.anahtar === 'repo:kullanici/deneme')).toMatchObject({ durum: 'elendi', yeniden_acildi: 0 });
    expect(uyeler.find((u) => u.anahtar === 'coolify:p1:u1')).toMatchObject({ durum: 'acik' });
    // Sonraki aynı hesap da eski üyeyi açmaz; geçici `canli` değişimi kanıt sayılmaz.
    const durdu = kumele({ ...bos(), repolar: [repo], coolify: [{ panelId: 'p1', uuid: 'u1', ad: 'deneme', fqdnler: [], repo: 'kullanici/deneme', canli: false }] });
    expect(depo.adaylariUygula(durdu.adaylar, AN + 3000)).toEqual({ yeniAdayAdedi: 0, yenidenAcilanAdedi: 0 });
  });

  it('elenmiş kümeye yeni üye katılınca yalnız yeni üye acik gelir; küme kuyruğa yeniKanit=true ile döner', () => {
    const musteriDepo = new MusteriDepo(db);
    const bagDepo = new BagDepo(db);
    let coolify: KumeleGirdisi['coolify'] = [];
    const kesif: KumeleGirdisi['kesif'] = [
      { alan: 'ornek.com', fqdnler: ['ornek.com'], bitisGun: '2027-01-01', bitisKaynagi: 'rdap', bitisDogrulamaAt: AN, kayitSirketi: 'IHS', aKayitlari: [], cname: null },
    ];
    const servis = new NetlestirmeServisi({
      db, musteriDepo, bagDepo, saat: () => AN,
      kaynaklar: {
        repolar: () => [], coolify: () => ({ ipler: new Set(), uygulamalar: coolify }), kesif: () => kesif,
        klasorler: () => [], etkin: () => null, kasaFqdnleri: () => [],
      },
    });
    servis.yenile();
    servis.topluEle({ kumeler: ['fqdn:ornek.com'], neden: 'arsiv' });
    expect(servis.kuyruk({ kapsam: 'acik' }).ogeler).toHaveLength(0);
    expect(servis.kuyruk({ kapsam: 'elenen' }).ogeler).toHaveLength(1);

    // Yeni üye (Coolify) bu alanla eşleşir: yalnız yeni üye açılır, eski FQDN üyesi elendi kalır.
    coolify = [{ panelId: 'p1', uuid: 'u1', ad: 'ornek-app', fqdnler: ['app.ornek.com'], repo: null, canli: true }];
    expect(servis.yenile()).toMatchObject({ yeniAdayAdedi: 1, yenidenAcilanAdedi: 0 });
    expect(db.get<{ durum: string }>("SELECT durum FROM netlestirme_adayi WHERE anahtar = 'fqdn:ornek.com'")).toEqual({ durum: 'elendi' });
    const kuyruk = servis.kuyruk({ kapsam: 'acik' });
    expect(kuyruk.ogeler).toHaveLength(1);
    expect(kuyruk.ogeler[0]).toMatchObject({ kume: 'coolify:p1:u1', durum: 'acik', yeniKanit: true });
  });

  it('geriAl elenen ve erteleneni acik yapar; yazildi üye hiç dönmez', () => {
    const depo = new NetlestirmeDepo(db);
    const ilk = kumele({
      ...bos(),
      repolar: [
        { normalizedFullName: 'a/bir', owner: 'a', roles: ['owner'], localPath: null },
        { normalizedFullName: 'a/iki', owner: 'a', roles: ['owner'], localPath: null },
      ],
    });
    depo.adaylariUygula(ilk.adaylar, AN);
    depo.topluEle(['repo:a/bir'], 'ic_is', AN + 1);
    depo.ertele('repo:a/iki', AN + 1);
    expect(depo.geriAl(['repo:a/bir', 'repo:a/iki'], AN + 2)).toEqual({
      acilanKumeler: ['repo:a/bir', 'repo:a/iki'], acilanAdayAdedi: 2,
    });
    // Yazılan üye geriAl ya da yeniden hesapla dönmez
    db.run("UPDATE netlestirme_adayi SET durum = 'yazildi' WHERE anahtar = 'repo:a/bir'");
    expect(depo.geriAl(['repo:a/bir'], AN + 3).acilanAdayAdedi).toBe(0);
    depo.adaylariUygula(ilk.adaylar, AN + 4);
    expect(depo.kumeUyeleri('repo:a/bir')[0]?.durum).toBe('yazildi');
  });
});
