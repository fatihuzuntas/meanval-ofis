import { accessSync, constants, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { KosuTanimi } from '@ofis/contracts';
import type { OrtamSecenekleri } from '../../surec/ortam.js';

export function kosuKancaOrtami(
  t: KosuTanimi, kanca?: OrtamSecenekleri['kanca'], tamErisimdeZorunlu = false,
): Pick<OrtamSecenekleri, 'kanca'> {
  if (!t.kalkan || t.erisim === 'aracsiz') return {};
  if (tamErisimdeZorunlu && t.erisim === 'tam') {
    const mesaj = 'Kalkanlı tam erişim için koşuya ait çalışabilir Git kancası gerekli';
    if (!kanca || kanca.OFIS_RUN_ID !== t.runId || !isAbsolute(kanca.OFIS_SOCK) ||
        !kanca.OFIS_KANCA_TOKEN.trim() || !kanca.gitKancaDizini || !isAbsolute(kanca.gitKancaDizini)) {
      throw new Error(mesaj);
    }
    try {
      const yol = join(kanca.gitKancaDizini, 'pre-push');
      if (!statSync(yol).isFile()) throw new Error(mesaj);
      accessSync(yol, constants.X_OK);
    } catch {
      throw new Error(mesaj);
    }
  }
  return kanca === undefined ? {} : { kanca };
}
