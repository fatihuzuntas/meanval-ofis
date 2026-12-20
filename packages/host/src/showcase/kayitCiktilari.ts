import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ozelDizinHazirla } from '../yollar.js';
import type { IntakeTaslagi } from '@ofis/contracts';
import type { ShowcaseMakbuz } from './istemci.js';
import type { ShowcaseIntake } from './intakeSemasi.js';

function markdownMetni(metin: string): string {
  return metin.replace(/\s+/g, ' ').replace(/[\\`*_{}[\]()#!<>]/g, '\\$&');
}

export class IntakeCiktilari {
  constructor(private readonly kok: string) {}

  onizlemeYaz(oturumId: string, teklif: ShowcaseIntake): Promise<void> {
    return this.#yaz([oturumId], 'teklif.json', JSON.stringify(teklif, null, 2) + '\n');
  }

  projeDokumaniYaz(oturumId: string, taslak: IntakeTaslagi, makbuz: ShowcaseMakbuz): Promise<void> {
    const idler = makbuz.result;
    const icerik = [
      '# Müşteriden beklenenler', '',
      `Müşteri: ${idler.customer_id}`,
      `Teklif: ${idler.proposal_id}`,
      `Proje detayı: ${idler.project_detail_id ?? '—'}`, '',
    ];
    for (const oge of taslak.musteridenBeklenenler.deger ?? []) {
      icerik.push(
        `- ${markdownMetni(oge.soru)}`,
        `  - Tarih: ${oge.tarih ?? '—'}`,
        `  - Sorumlu: ${oge.sorumlu ? markdownMetni(oge.sorumlu) : '—'}`,
        `  - Durum: ${oge.yanit === null ? 'Bekleniyor' : 'Yanıtlandı'}`,
        `  - Yanıt: ${oge.yanit ? markdownMetni(oge.yanit) : '—'}`,
      );
    }
    return this.#yaz([oturumId, 'docs'], 'musteriden-beklenenler.md', icerik.join('\n') + '\n');
  }

  async #yaz(parcalar: readonly string[], ad: string, icerik: string): Promise<void> {
    if (parcalar.some(p => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p))) throw new Error('Geçersiz çıktı kimliği');
    let dizin = this.kok;
    await ozelDizinHazirla(dizin);
    for (const parca of parcalar) {
      dizin = join(dizin, parca);
      await ozelDizinHazirla(dizin);
    }
    const gecici = join(dizin, `.${ad}.${randomUUID()}`);
    try {
      await writeFile(gecici, icerik, { mode: 0o600, flag: 'wx' });
      await rename(gecici, join(dizin, ad));
    } finally {
      await rm(gecici, { force: true });
    }
  }
}
