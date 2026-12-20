// R3F tuvali: `frameloop="demand"`, DPR ≤ 2, statik gölge (autoUpdate kapalı), post-processing yok.
import { Canvas } from '@react-three/fiber';
import { useRef } from 'react';
import { PCFShadowMap } from 'three';
import { KAMERA_FOV } from './mantik/sabitler.js';
import { dprSec } from './mantik/zamanlama.js';
import { SahneIcerigi } from './SahneIcerigi.js';
import type { SahneBaglantisi, SahneKatmaniOzellikleri } from './SahneKatmani.js';

export function SahneTuvali(p: SahneKatmaniOzellikleri & SahneBaglantisi) {
  const etiketKabi = useRef<HTMLDivElement>(null);
  const olcum = useRef<HTMLOutputElement>(null);
  const dpr = dprSec(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  return (
    <>
      <Canvas
        className="sahne-tuval"
        frameloop="demand"
        dpr={dpr}
        shadows={{ enabled: true, type: PCFShadowMap, autoUpdate: false }}
        camera={{ fov: KAMERA_FOV, near: 0.5, far: 800, position: [20, 40, 60] }}
        gl={{ antialias: true, powerPreference: 'high-performance', stencil: false }}
        role="img"
        aria-label="3B ofis sahnesi: çalışanlar odalarında, aynı binanın ortak alanlarında geçici ofis, bekleme salonu ve arşiv"
      >
        <SahneIcerigi {...p} etiketKabi={etiketKabi} olcum={olcum} />
      </Canvas>
      <div ref={etiketKabi} className="sahne-etiketler" aria-hidden="true" />
      <output ref={olcum} className="sahne-olcum" hidden />
    </>
  );
}
