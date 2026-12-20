import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import * as sozlesme from '@ofis/contracts';
import type { Istek } from '@ofis/contracts';
import { HOST_PAKETI } from '../src/index.js';

describe('@ofis/host iskelet', () => {
  it('@ofis/contracts build olmadan kaynaktan çözülür', () => {
    const istek: Istek = { v: 1, id: 'a', method: 'olay.abone', params: { afterEventId: 0 } };
    expect(sozlesme).toBeTypeOf('object');
    expect(istek.method).toBe('olay.abone');
    expect(HOST_PAKETI).toBe('@ofis/host');
  });

  it('node:sqlite bellek içi açılır', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (x INTEGER)');
    db.prepare('INSERT INTO t (x) VALUES (?)').run(42);
    expect(db.prepare('SELECT x FROM t').get()).toEqual({ x: 42 });
    db.close();
  });
});
