// Giriş `.command` dosyası (plan §9.1): Terminal.app'te `claude auth login` / `codex login`.
// Betik hesap klasörünü ortam değişkeniyle verir; uygulama login çıktısını görmez, token okumaz.
import { constants } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import type { EkHesapSaglayicisi } from '@ofis/contracts';

function tirnak(s: string): string {
  return `'${s.replaceAll("'", String.raw`'\''`)}'`;
}

const GIRIS: Record<EkHesapSaglayicisi, { env: string; args: readonly string[] }> = {
  claude: { env: 'CLAUDE_CONFIG_DIR', args: ['auth', 'login'] },
  codex: { env: 'CODEX_HOME', args: ['login'] },
};

export function girisKomutuGovdesi(saglayici: EkHesapSaglayicisi, bin: string, hesapDizini: string): string {
  for (const yol of [bin, hesapDizini]) {
    if (!isAbsolute(yol) || /[\r\n\0]/.test(yol)) throw new Error('Komut yolu mutlak ve tek satır olmalı');
  }
  const g = GIRIS[saglayici];
  return [
    '#!/bin/sh',
    `# Meanval Ofis: ek hesap girişi (${saglayici}). Giriş çıktısı uygulamaya gönderilmez.`,
    `env ${g.env}=${tirnak(hesapDizini)} ${[bin, ...g.args].map(tirnak).join(' ')}`,
    'kod=$?',
    'echo',
    'if [ "$kod" -eq 0 ]; then echo "Giriş tamamlandı. Bu pencereyi kapatabilirsin."; else echo "Giriş tamamlanamadı (kod $kod)."; fi',
    '',
  ].join('\n');
}

/** `.command` dosyasını 0700 yazar (sembolik bağ izlenmez). */
export async function girisKomutuYaz(
  yol: string, saglayici: EkHesapSaglayicisi, bin: string, hesapDizini: string,
): Promise<void> {
  const govde = girisKomutuGovdesi(saglayici, bin, hesapDizini);
  await mkdir(dirname(yol), { recursive: true, mode: 0o700 });
  const f = await open(yol, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o700);
  try {
    await f.writeFile(govde);
    await f.chmod(0o700);
  } finally {
    await f.close();
  }
}
