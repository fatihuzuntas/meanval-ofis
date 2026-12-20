// e8f18d8 istemcisinin `ofis.durum` şeması (git show e8f18d8:packages/contracts/src/rpc.ts); dondurulmuş kopya.
import { z } from 'zod';

export const EskiOfisDurumuSemasi = z.strictObject({
  hostVersion: z.string().min(1),
  protocolVersion: z.int().positive(),
  lastEventId: z.int().nonnegative(),
  kayitModu: z.boolean(),
});
