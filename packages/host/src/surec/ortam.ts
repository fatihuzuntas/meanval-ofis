export type OrtamSecenekleri = {
  ek?: NodeJS.ProcessEnv;
  projeSirlari?: NodeJS.ProcessEnv;
  /**
   * Koşu kancası. `gitKancaDizini` verilirse git kapısı (plan §7.4) sabit adlı üç değişkenle
   * kurulur; `GIT_CONFIG_*` hiçbir başka kanaldan geçmez (kısmi küme git'i "missing config key" ile öldürür).
   */
  kanca?: { OFIS_RUN_ID: string; OFIS_SOCK: string; OFIS_KANCA_TOKEN: string; gitKancaDizini?: string };
};

const saglayicilar = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']);
const temel = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TERM', 'TMPDIR', '__CF_USER_TEXT_ENCODING', 'SSH_AUTH_SOCK', 'NVM_DIR', 'NVM_BIN', 'PNPM_HOME', 'COLORTERM', 'EDITOR', 'VISUAL', 'HOMEBREW_PREFIX', 'HOMEBREW_CELLAR', 'GOPATH', 'CARGO_HOME', 'JAVA_HOME']);

function yasakMi(ad: string): boolean {
  return /^(OFIS_|TELEGRAM_|COOLIFY_|ELECTRON_|DYLD_|GIT_CONFIG_)/.test(ad) || /HOST.*TOKEN|TOKEN.*HOST/.test(ad)
    || ad === 'NODE_OPTIONS' || ad === 'LD_PRELOAD';
}
function gizliMi(ad: string): boolean {
  return /TOKEN|SECRET|KEY|PASS|PWD|AUTH|CREDENTIAL|COOKIE|SESSION/.test(ad);
}
export function surecOrtami(kaynak: NodeJS.ProcessEnv, secenekler: OrtamSecenekleri = {}): NodeJS.ProcessEnv {
  const sonuc: NodeJS.ProcessEnv = {};
  for (const [ad, deger] of Object.entries(kaynak)) {
    const buyuk = ad.toUpperCase();
    if (deger !== undefined && !yasakMi(buyuk) && (temel.has(buyuk) || buyuk.startsWith('LC_') || buyuk.startsWith('XDG_'))
      && (!gizliMi(buyuk) || buyuk === 'SSH_AUTH_SOCK')) sonuc[ad] = deger;
  }
  for (const [ad, deger] of Object.entries(secenekler.ek ?? {})) {
    const buyuk = ad.toUpperCase();
    if (deger !== undefined && !yasakMi(buyuk) && (!gizliMi(buyuk) || buyuk === 'SSH_AUTH_SOCK')) sonuc[ad] = deger;
  }
  for (const [ad, deger] of Object.entries(secenekler.projeSirlari ?? {})) {
    const buyuk = ad.toUpperCase();
    if (deger !== undefined && !yasakMi(buyuk) && !saglayicilar.has(buyuk) && !/^(ANTHROPIC_|OPENAI_|GEMINI_|CLAUDE_CODE_OAUTH_|GOOGLE_API_)/.test(buyuk)) sonuc[ad] = deger;
  }
  if (secenekler.kanca) {
    sonuc.OFIS_RUN_ID = secenekler.kanca.OFIS_RUN_ID;
    sonuc.OFIS_SOCK = secenekler.kanca.OFIS_SOCK;
    sonuc.OFIS_KANCA_TOKEN = secenekler.kanca.OFIS_KANCA_TOKEN;
    if (secenekler.kanca.gitKancaDizini !== undefined) {
      sonuc.GIT_CONFIG_COUNT = '1';
      sonuc.GIT_CONFIG_KEY_0 = 'core.hooksPath';
      sonuc.GIT_CONFIG_VALUE_0 = secenekler.kanca.gitKancaDizini;
    }
  }
  return sonuc;
}
