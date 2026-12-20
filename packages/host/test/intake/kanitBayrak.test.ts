// Kanıt denetimi istemdeki bayraklı ("zayıf token") maskeyle de eşleşmeli: model o biçimi görüp alıntılar.
import { describe, expect, it } from 'vitest';
import type { IntakeTaslagi } from '@ofis/contracts';
import { yamaUygula } from '../../src/intake/kanit.js';
import { bosTaslak } from '../../src/intake/taslak.js';
import { konusmaMaskele } from '../../src/intake/talimat.js';
import { SIMDI } from './yardimci.js';

describe('kanıt ve bayraklı maske', () => {
  it('fiyat yokken "elli" gizlenir; modelin gizli biçimdeki alıntısı kanıt sayılır', () => {
    const taslak = bosTaslak() as unknown as IntakeTaslagi;
    const metin = 'Elli sayfalık kurumsal site istiyorlar, iletişim kişisi Ayşe Yılmaz';
    const maske = konusmaMaskele(taslak, [], metin);
    // Fiyat girilmediği için zayıf token da gizli: model "elli"yi görmez.
    expect(maske.son.toLocaleLowerCase('tr')).not.toContain('elli');
    const alinti = maske.son.split(',')[1]!.trim();
    const g = [{ alan: 'iletisimKisi' as const, durum: 'dolu' as const, kanit: `${maske.son.split(',')[0]!}, ${alinti}`, deger: 'Ayşe Yılmaz' }];

    const bayraksiz = yamaUygula(taslak, g, { kullaniciMetni: metin, sonMesaj: metin, simdiMs: SIMDI });
    expect(bayraksiz.reddedilenler.map((r) => r.neden)).toContain('kanit_yok');

    const bayrakli = yamaUygula(taslak, g, {
      kullaniciMetni: metin, sonMesaj: metin, simdiMs: SIMDI,
      kanitMetinleri: [metin, ...maske.kullanici], sonKanitMetinleri: [metin, maske.son],
    });
    expect(bayrakli.reddedilenler).toEqual([]);
    expect((bayrakli.taslak as unknown as Record<string, { deger: unknown }>)['iletisimKisi']!.deger).toBe('Ayşe Yılmaz');
  });
});
