// Önerilen ofis (plan §15 + v4 §26.3/§26.5): 19 rol + 30 yerel sorumlu, beş kurum (dördü prestijli).
// Demo betiği (§12.10) ve snapshot testleri bu tohumu kullanır. Kayıt modunda adlar host'ta maskelenir.
// Canlı sahnenin yedek girdisi bu tohum DEĞİL, nötr `yedekOfis()`'tir (host girdisi gelene dek kurgusal kurum/proje çizilmez).
import type { LayoutGirdisi } from './girdi.js';
import type { ProjeDurumu, ProjeGirdisi } from './tipler.js';

export const GM_ID = 'genel-mudur';

const KURUMLAR: LayoutGirdisi['kurumlar'] = [
  { id: 'meanval', ad: 'Meanval', renk: '#2F80ED', prestijli: true, amblem: 'meanval' },
  { id: 'ark', ad: 'ARK', renk: '#27AE60', prestijli: true },
  { id: 'selvi', ad: 'Selvi', renk: '#F2994A', prestijli: true },
  { id: 'atlas', ad: 'Atlas', renk: '#9B51E0', prestijli: true },
  { id: 'kisisel', ad: 'Kişisel', renk: '#56CCF2' },
];

const ODALAR: LayoutGirdisi['odalar'] = [
  { id: 'yonetim', ad: 'Genel Müdür' },
  { id: 'beyin', ad: 'Beyin Takımı' },
  { id: 'buyume', ad: 'Büyüme & Satış' },
  { id: 'operasyon', ad: 'Operasyon' },
  { id: 'kreatif', ad: 'Kreatif Stüdyo' },
  { id: 'yonetim-finans', ad: 'Ofis Yönetimi / Satış & Finans', kurum: 'meanval' },
  { id: 'platformlar', ad: 'Platformlar', kurum: 'meanval' },
  { id: 'portallar', ad: 'Portallar & Bağış', kurum: 'meanval' },
  { id: 'studyo', ad: 'Stüdyo', kurum: 'meanval', renk: '#F2994A' },
  { id: 'ark-ofis', ad: 'ARK', kurum: 'ark', renk: '#27AE60' },
  { id: 'kariyer', ad: 'Kariyer: İş Bulma & CV', kurum: 'kisisel' },
  { id: 'planlama', ad: 'Kişisel Asistan & Hayat Planlama', kurum: 'kisisel' },
];

const ROLLER: Array<[string, string]> = [
  [GM_ID, 'yonetim'],
  ['planlayici', 'beyin'], ['inceleyici', 'beyin'], ['guvenlik-denetcisi', 'beyin'], ['ikinci-gorus', 'beyin'],
  ['seo-geo', 'buyume'], ['icerik-guncelleyici', 'buyume'],
  ['operasyon-nobetcisi', 'operasyon'], ['bagimlilik-bakicisi', 'operasyon'], ['hata-avcisi', 'operasyon'],
  ['is-kabul', 'yonetim-finans'],
  ['gorsel-uretici', 'kreatif'], ['gorsel-alternatif', 'kreatif'], ['vektor-ui', 'kreatif'], ['uc-b-uretici', 'kreatif'],
  ['is-bulma', 'kariyer'], ['cv-duzenleme', 'kariyer'],
  ['kisisel-asistan', 'planlama'], ['hayat-planlama', 'planlama'],
];

const PROJELER: Array<[string, ProjeDurumu, string, string?]> = [
  ['ark-sso', 'aktif', 'ark', 'ark-ofis'],
  ['Selvi', 'aktif', 'selvi'],
  ['atlas', 'aktif', 'atlas'],
  ['deniz-okulu', 'aktif', 'meanval', 'platformlar'],
  ['ark-web', 'aktif', 'ark'],
  ['ekin', 'aktif', 'meanval', 'portallar'],
  ['yildiz-yardim-platform', 'aktif', 'meanval', 'portallar'],
  ['ruzgar-commerce-site', 'aktif', 'meanval', 'portallar'],
  ['Modelmimarlik', 'aktif', 'meanval', 'studyo'],
  ['acmeSite', 'aktif', 'meanval', 'studyo'],
  ['kuzey-insaat', 'aktif', 'meanval', 'studyo'],
  ['siralama-programi', 'gecici', 'meanval'],
  ['bulut-anaokulu', 'gecici', 'meanval'],
  ['deltaOtoKurtarma', 'gecici', 'meanval'],
  ['crm-vitrin', 'gecici', 'meanval'],
  ['pratik-nodejs-main', 'gecici', 'meanval'],
  ['afiyetcigkofte', 'beklemede', 'meanval'],
  ['simge-app-interface', 'beklemede', 'meanval'],
  ['workshop-flow', 'beklemede', 'meanval'],
  ['mavifilm-admin', 'beklemede', 'meanval'],
  ['mavi-films', 'beklemede', 'meanval'],
  ['kurs-web-projesi', 'beklemede', 'meanval'],
  ['kampanya-sistemi', 'beklemede', 'meanval'],
  ['lig', 'beklemede', 'meanval'],
  ['yildiz', 'beklemede', 'meanval'],
  ['my-website', 'beklemede', 'meanval'],
  ['akademiksempozyum', 'arsiv', 'meanval'],
  ['birlift', 'arsiv', 'meanval'],
  ['dernekler-cms', 'arsiv', 'meanval'],
  ['kartal-productions', 'arsiv', 'meanval'],
];

/** Her çağrıda yeni kopya (çağıran değiştirebilir). */
export function onerilenOfis(): LayoutGirdisi {
  return {
    kurumlar: KURUMLAR.map((k) => ({ ...k })),
    odalar: ODALAR.map((o) => ({ ...o })),
    calisanlar: ROLLER.map(([id, oda]) => ({ id, oda, tur: id === GM_ID ? 'yonetim' : 'rol' })),
    projeler: PROJELER.map(([id, durum, kurum, oda]): ProjeGirdisi => (oda === undefined ? { id, durum, kurum } : { id, durum, kurum, oda })),
  };
}

/**
 * Canlı sahnenin yedek girdisi: host `sahne.yerlesim` gelmediğinde ya da genel müdür yoksa kullanılır. Nötr ve asgari:
 * yalnız `meanval` (paketli amblem) + `kisisel` kurumu, tek yönetim odası ve genel müdür; proje yok. Her çağrıda yeni kopya.
 */
export function yedekOfis(): LayoutGirdisi {
  return {
    kurumlar: [
      { id: 'meanval', ad: 'Meanval', renk: '#2F80ED', prestijli: true, amblem: 'meanval' },
      { id: 'kisisel', ad: 'Kişisel', renk: '#56CCF2' },
    ],
    odalar: [{ id: 'yonetim', ad: 'Genel Müdür' }],
    calisanlar: [{ id: GM_ID, oda: 'yonetim', tur: 'yonetim' }],
    projeler: [],
  };
}
