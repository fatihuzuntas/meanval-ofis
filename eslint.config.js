// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const EXECUTE_JS = { property: 'executeJavaScript', message: 'executeJavaScript yasak (plan §3.7, §8.4).' };

// v4 §27.0: host'ta ağ yalnız `ag/fetchSarmal.ts` sarmalayıcısından çıkar.
const HAM_AG_MESAJI = 'Ham ağ erişimi yasak; ag/fetchSarmal.ts sarmalayıcısını kullan (v4 §27.0).';
const HAM_AG_MODULLERI = ['http', 'https', 'http2', 'undici'].flatMap((ad) => [ad, `node:${ad}`]);
// Ham TCP/TLS/UDP: `net` yalnız bağlantı kuran adlarıyla (isIP, createServer, tip importu serbest); tls ve
// dgram tümüyle. `new Socket()` sözdizimi kuralıyla (HAM_AG_DINAMIK) yasak.
const HAM_SOKET_YOLLARI = [
  ...['net', 'node:net'].map((name) => ({ name, importNames: ['connect', 'createConnection'], message: HAM_AG_MESAJI })),
  ...['tls', 'dgram'].flatMap((ad) => [ad, `node:${ad}`]).map((name) => ({ name, message: HAM_AG_MESAJI })),
];
const HAM_AG_YOLLARI = [...HAM_AG_MODULLERI.map((name) => ({ name, message: HAM_AG_MESAJI })), ...HAM_SOKET_YOLLARI];
// Eski (http ailesi) yasak; Unix soketi yoklayan tekOrnek.ts için.
const HTTP_AILESI_YOLLARI = HAM_AG_MODULLERI.map((name) => ({ name, message: HAM_AG_MESAJI }));
// Whois kapısı yalnız `node:net` alabilir; http ailesi, tls, dgram ve ağ globalleri yasak kalır.
const WHOIS_KAPISI_YOLLARI = HAM_AG_YOLLARI.filter((y) => y.name !== 'net' && y.name !== 'node:net');
const HAM_AG_GLOBALLERI = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
  name,
  message: HAM_AG_MESAJI,
}));
// Yalnız WS sarmalayıcısı (mobil köprü, mobil-uygulama §7) WebSocket global'ini kullanabilir.
const WS_SARMAL_GLOBALLERI = HAM_AG_GLOBALLERI.filter((g) => g.name !== 'WebSocket');
// Keşif ağ kapısı (RDAP) yalnız `node:https` alabilir; http, http2, undici ve ağ globalleri yasak kalır.
const KESIF_KAPISI_YOLLARI = HAM_AG_YOLLARI.filter((y) => y.name !== 'https' && y.name !== 'node:https');
const HAM_AG_OZELLIKLERI = ['globalThis', 'global', 'self', 'window'].map((object) => ({
  object,
  property: 'fetch',
  message: HAM_AG_MESAJI,
}));
// Dinamik import/require da aynı yasağa tabidir; hedefi statik okunamayan dinamik yükleme host'ta
// hiç yoktur (denetlenemeyen yükleme ağ kuralını delerdi).
const HAM_AG_DESENI = String.raw`/^(node:)?(http|https|http2|undici|tls|dgram)\b/`;
const DINAMIK_MESAJI = 'Host’ta dinamik import/require yalnız sabit dizge hedefle (v4 §27.0).';
const HAM_AG_DINAMIK = [
  { selector: `ImportExpression > Literal[value=${HAM_AG_DESENI}]`, message: HAM_AG_MESAJI },
  { selector: `ImportExpression > TemplateLiteral > TemplateElement[value.raw=${HAM_AG_DESENI}]`, message: HAM_AG_MESAJI },
  { selector: `CallExpression[callee.name='require'] > Literal[value=${HAM_AG_DESENI}]`, message: HAM_AG_MESAJI },
  { selector: "NewExpression[callee.name='Socket'], NewExpression[callee.property.name='Socket']", message: HAM_AG_MESAJI },
  { selector: "ImportExpression[source.type!='Literal']", message: DINAMIK_MESAJI },
  { selector: "CallExpression[callee.name='require'][arguments.0.type!='Literal']", message: DINAMIK_MESAJI },
];

// v4 §28.2 madde 3: bu katmanlar kişisel kasaya ve onu yeniden dışa açan barrel'a erişemez.
const KISISEL_MESAJI = 'Bu katman kisisel/** içe aktaramaz (v4 §28.2 madde 3, §28.3 S14).';
const KISISEL_DESENI = String.raw`(^|/)kisisel(/|\.js$|\.ts$|$)`;
// Host barrel'ı (`@ofis/host`, yalnız `../` ile ulaşılan `index`) kişisel görünümleri de dışa açar;
// bu katmanlar somut modülü içe aktarır.
const HOST_BARREL_DESENI = String.raw`^(@ofis/host(/.*)?|\.\.(/\.\.)*(/(index(\.js|\.ts)?)?)?)$`;
// `src/` kökündeki dosyada (saglayicilar.ts) aynı dizin `./index` de host barrel'ıdır.
const KOK_BARREL_DESENI = String.raw`^\.(/(index(\.js|\.ts)?)?)?$`;
const KISISEL_YASAKLI = [
  'packages/host/src/adapters/**',
  'packages/host/src/orkestrasyon/**',
  'packages/host/src/intake/**',
  'packages/host/src/yetenek/**',
  'packages/host/src/artifacts/**',
  'packages/host/src/github/**',
  'packages/host/src/saglayicilar.ts',
];
const KISISEL_DESENLERI = [
  { regex: KISISEL_DESENI, message: KISISEL_MESAJI },
  { regex: HOST_BARREL_DESENI, message: KISISEL_MESAJI },
];
// Dinamik import ve require da aynı yasağa tabidir.
// (esquery düzenli ifadesi `/` taşıyamaz; dizgede `kisisel` geçmesi yeterli.)
// Barrel'ın dinamik yolları: `@ofis/host`, `..`, `../index`, `../../index.js` ...
const KISISEL_DINAMIK = [
  'ImportExpression > Literal[value=/kisisel/]',
  'ImportExpression > TemplateLiteral > TemplateElement[value.raw=/kisisel/]',
  "CallExpression[callee.name='require'] > Literal[value=/kisisel/]",
  'ImportExpression > Literal[value=/@ofis.host/]',
  String.raw`ImportExpression > Literal[value=/^\.\.(.\.\.)*(.(index(\.js|\.ts)?)?)?$/]`,
  "CallExpression[callee.name='require'] > Literal[value=/@ofis.host/]",
].map((selector) => ({ selector, message: KISISEL_MESAJI }));
const KOK_BARREL_DINAMIK = [
  String.raw`ImportExpression > Literal[value=/^\.(.(index(\.js|\.ts)?)?)?$/]`,
  String.raw`CallExpression[callee.name='require'] > Literal[value=/^\.(.(index(\.js|\.ts)?)?)?$/]`,
].map((selector) => ({ selector, message: KISISEL_MESAJI }));

// Mobil protokol tarayıcıda da çalışır: Node yerleşikleri, Buffer ve process yasak.
const NODE_YERLESIKLERI = ['crypto', 'fs', 'path', 'buffer', 'os', 'child_process', 'http', 'https', 'net', 'tls', 'url', 'util', 'stream'];
const MOBIL_PROTOKOL_MESAJI = 'mobil-protokol tarayıcıda da derlenir; yalnız WebCrypto ve standart globaller (mobil-uygulama §1).';
const MOBIL_PROTOKOL_DESENLERI = [
  { regex: '^node:', message: MOBIL_PROTOKOL_MESAJI },
  { regex: `^(${NODE_YERLESIKLERI.join('|')})(/.*)?$`, message: MOBIL_PROTOKOL_MESAJI },
];
const SORU_YASAK_MESAJI = 'Soru modülü kuyruk/cihaz/push/eşleme/veritabanı modüllerine erişemez (mobil-uygulama §6).';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'spikes/**', 'fixtures/**', '**/coverage/**', '**/.vite/**', '**/release/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { process: 'readonly', console: 'readonly', URL: 'readonly' },
    },
    rules: {
      'max-lines': ['error', { max: 400 }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-properties': ['error', EXECUTE_JS],
    },
  },
  {
    // Ham ağ yasağı: host kaynağının tamamı; tek muafiyet sarmalayıcının kendisi.
    files: ['packages/host/src/**/*.{ts,js,mts,cts}'],
    ignores: [
      'packages/host/src/ag/fetchSarmal.ts', 'packages/host/src/ag/wsSarmal.ts', 'packages/host/src/ag/kesifKapisi.ts',
      'packages/host/src/ag/whoisKapisi.ts', 'packages/host/src/tekOrnek.ts',
    ],
    rules: {
      'no-restricted-imports': ['error', { paths: HAM_AG_YOLLARI }],
      'no-restricted-globals': ['error', ...HAM_AG_GLOBALLERI],
      'no-restricted-properties': ['error', EXECUTE_JS, ...HAM_AG_OZELLIKLERI],
      'no-restricted-syntax': ['error', ...HAM_AG_DINAMIK],
    },
  },
  {
    // Kişisel import yasağı. Bu katmanlar ağ yasağına da tabidir: kural seçenekleri birleşmediği
    // için ağ yolları burada yeniden verilir.
    files: KISISEL_YASAKLI,
    rules: {
      'no-restricted-imports': ['error', { paths: HAM_AG_YOLLARI, patterns: KISISEL_DESENLERI }],
      'no-restricted-syntax': ['error', ...HAM_AG_DINAMIK, ...KISISEL_DINAMIK],
    },
  },
  {
    // src kökündeki yasaklı dosya: aynı dizin barrel'ı da yasak (kural seçenekleri birleşmez; tam liste).
    files: ['packages/host/src/saglayicilar.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: HAM_AG_YOLLARI, patterns: [...KISISEL_DESENLERI, { regex: KOK_BARREL_DESENI, message: KISISEL_MESAJI }] },
      ],
      'no-restricted-syntax': ['error', ...HAM_AG_DINAMIK, ...KISISEL_DINAMIK, ...KOK_BARREL_DINAMIK],
    },
  },
  {
    // WS sarmalayıcısı: ham http/https/undici ve fetch yasağı sürer; yalnız WebSocket global'i serbest.
    files: ['packages/host/src/ag/wsSarmal.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: HAM_AG_YOLLARI }],
      'no-restricted-globals': ['error', ...WS_SARMAL_GLOBALLERI],
      'no-restricted-properties': ['error', EXECUTE_JS, ...HAM_AG_OZELLIKLERI],
      'no-restricted-syntax': ['error', ...HAM_AG_DINAMIK],
    },
  },
  {
    // Keşif ağ kapısı: yalnız `node:https` serbest; fetch/WebSocket/XMLHttpRequest/EventSource ve diğer ham modüller yasak.
    files: ['packages/host/src/ag/kesifKapisi.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: KESIF_KAPISI_YOLLARI }],
      'no-restricted-globals': ['error', ...HAM_AG_GLOBALLERI],
      'no-restricted-properties': ['error', EXECUTE_JS, ...HAM_AG_OZELLIKLERI],
      'no-restricted-syntax': ['error', ...HAM_AG_DINAMIK],
    },
  },
  {
    // Whois kapısı (TCP 43): yalnız `node:net` serbest; http ailesi, tls, dgram ve ağ globalleri yasak.
    files: ['packages/host/src/ag/whoisKapisi.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: WHOIS_KAPISI_YOLLARI }],
      'no-restricted-globals': ['error', ...HAM_AG_GLOBALLERI],
      'no-restricted-properties': ['error', EXECUTE_JS, ...HAM_AG_OZELLIKLERI],
      'no-restricted-syntax': ['error', ...HAM_AG_DINAMIK],
    },
  },
  {
    // Tek örnek yoklaması Unix soketine `connect` eder; http ailesi yasağı sürer.
    files: ['packages/host/src/tekOrnek.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: HTTP_AILESI_YOLLARI }],
      'no-restricted-globals': ['error', ...HAM_AG_GLOBALLERI],
      'no-restricted-properties': ['error', EXECUTE_JS, ...HAM_AG_OZELLIKLERI],
      'no-restricted-syntax': ['error', ...HAM_AG_DINAMIK],
    },
  },
  {
    files: ['packages/mobil-protokol/src/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: MOBIL_PROTOKOL_DESENLERI }],
      'no-restricted-globals': [
        'error',
        { name: 'Buffer', message: MOBIL_PROTOKOL_MESAJI },
        { name: 'process', message: MOBIL_PROTOKOL_MESAJI },
      ],
    },
  },
  {
    files: ['packages/role/src/soru/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: String.raw`(^|/)(kuyruk|cihaz|push|esleme|ws|db)(/|\.js$|$)`, message: SORU_YASAK_MESAJI }] },
      ],
    },
  },
  {
    files: ['apps/cep/src/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        EXECUTE_JS,
        { property: 'innerHTML', message: 'innerHTML yasak; React metni kullan (mobil-uygulama §6).' },
        { property: 'outerHTML', message: 'outerHTML yasak; React metni kullan (mobil-uygulama §6).' },
      ],
    },
  },
);
