import { describe, expect, it } from 'vitest';
import { SAHTE_SAGLAYICILAR } from '../src/index.js';

describe('@ofis/sahte-cli iskelet', () => {
  it('.mjs modülü TS içinden yüklenir', () => {
    expect(SAHTE_SAGLAYICILAR).toEqual(['claude', 'codex', 'agy']);
  });
});
