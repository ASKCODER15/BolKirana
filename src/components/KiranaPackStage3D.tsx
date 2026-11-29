import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';

interface PackSpec {
  id: string;
  title: string;
  hindi: string;
  weight: string;
  priceTag: string;
  bg: string;
  accent: string;
  ink: string;
  dims: [number, number, number];
}

const PACKS: PackSpec[] = [
  {
    id: 'atta',
    title: 'CHAKKI ATTA',
    hindi: 'गेहूँ आटा',
    weight: '5 KG',
    priceTag: '₹245',
    bg: '#E8D5B5',
    accent: '#C84312',
    ink: '#2A1D12',
    dims: [1.45, 1.85, 0.52],
  },
  {
    id: 'rice',
    title: 'BASMATI RICE',
    hindi: 'बासमती तांदूळ',
    weight: '2 KG',
    priceTag: '₹196',
    bg: '#EFE7D4',
    accent: '#0F5438',
    ink: '#17231C',
    dims: [1.35, 1.78, 0.48],
  },
  {
    id: 'milk',
    title: 'FRESH DAIRY',
    hindi: 'ताज़ा दूध',
    weight: '1 L',
    priceTag: '₹68',
    bg: '#F2F7FB',
    accent: '#185A9D',
    ink: '#13283F',
    dims: [1.05, 1.85, 0.72],
  },
  {
    id: 'masala',
    title: 'HALDI MASALA',
    hindi: 'हळद मसाला',
    weight: '200 G',
    priceTag: '₹62',
    bg: '#F8D483',
    accent: '#A93610',
    ink: '#311906',
    dims: [1.18, 1.48, 0.46],
  },
  {
    id: 'chai',
    title: 'ASSAM CHAI',
    hindi: 'चहा पत्ती',
    weight: '500 G',
    priceTag: '₹150',
    bg: '#DCEEE4',
    accent: '#0F5438',
    ink: '#102A1E',
    dims: [1.22, 1.62, 0.54],
  },
];

function createPackTexture(spec: PackSpec): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Base kraft / carton material
    ctx.fillStyle = spec.bg;
    ctx.fillRect(0, 0, 512, 640);

    // Subtle paper grain lines
    ctx.fillStyle = 'rgba(28,25,21,0.035)';
    for (let y = 0; y < 640; y += 16) {
      ctx.fillRect(0, y, 512, 2);
    }

    // Top retail band
    ctx.fillStyle = spec.accent;
    ctx.fillRect(0, 0, 512, 132);

    // Gold/brass rule line
    ctx.fillStyle = '#E5A93C';
    ctx.fillRect(0, 132, 512, 10);

    // Brand mark on top band
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 28px "Manrope", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BOLKIRANA MARKET', 256, 56);
    ctx.font = '600 24px "Noto Sans Devanagari", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fillText(spec.hindi, 256, 102);

    // Main title
    ctx.fillStyle = spec.ink;
    ctx.font = '800 44px "Bricolage Grotesque", sans-serif';
    ctx.fillText(spec.title, 256, 258);

    // Decorative divider
    ctx.fillStyle = spec.accent;
    ctx.fillRect(156, 290, 200, 6);

    // Printed weight stamp
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(126, 344, 260, 76);
    ctx.strokeStyle = spec.accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(126, 344, 260, 76);
    ctx.fillStyle = spec.ink;
    ctx.font = '800 34px "Manrope", sans-serif';
    ctx.fillText(`NET WT ${spec.weight}`, 256, 394);

    // Printed MRP stamp pill at bottom
    ctx.fillStyle = spec.accent;
    ctx.beginPath();
    ctx.roundRect(146, 480, 220, 82, 41);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 38px "Manrope", sans-serif';
    ctx.fillText(spec.priceTag, 256, 535);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function VerticalPackLoop({ active, reducedMotion }: { active: boolean; reducedMotion: boolean }) {
  const groupRefs = useRef<Array<THREE.Mesh | null>>([]);
  const spacing = 2.35;
  const totalHeight = PACKS.length * spacing;

  const textures = useMemo(() => PACKS.map((p) => createPackTexture(p)), []);

  useEffect(() => {
    return () => {
      textures.forEach((t) => t.dispose());
    };
  }, [textures]);

  useFrame((state, delta) => {
    if (!active || reducedMotion) return;
    const clampedDelta = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    PACKS.forEach((_, idx) => {
      const mesh = groupRefs.current[idx];
      if (!mesh) return;
      mesh.position.y += clampedDelta * 0.55;
      if (mesh.position.y > totalHeight / 2) {
        mesh.position.y -= totalHeight;
      }
      // Subtle showcase rotation + gentle depth sway
      mesh.rotation.y = Math.sin(t * 0.75 + idx * 1.15) * 0.34 - 0.16;
      mesh.rotation.x = Math.cos(t * 0.55 + idx) * 0.06;
      mesh.position.x = Math.sin(idx * 1.4) * 0.28;
    });
  });

  return (
    <group>
      {PACKS.map((pack, idx) => {
        const startY = idx * spacing - totalHeight / 2 + spacing / 2;
        const sideColor = new THREE.Color(pack.bg).multiplyScalar(0.88);
        return (
          <mesh
            key={pack.id}
            ref={(el) => {
              groupRefs.current[idx] = el;
            }}
            position={[Math.sin(idx * 1.4) * 0.28, startY, 0]}
            rotation={[0.04, -0.22 + (idx % 2) * 0.18, 0]}
            castShadow
          >
            <boxGeometry args={pack.dims} />
            <meshStandardMaterial attach="material-0" color={sideColor} roughness={0.68} />
            <meshStandardMaterial attach="material-1" color={sideColor} roughness={0.68} />
            <meshStandardMaterial attach="material-2" color={pack.accent} roughness={0.55} />
            <meshStandardMaterial attach="material-3" color={sideColor} roughness={0.75} />
            <meshStandardMaterial attach="material-4" map={textures[idx]} roughness={0.48} metalness={0.04} />
            <meshStandardMaterial attach="material-5" map={textures[idx]} roughness={0.48} metalness={0.04} />
          </mesh>
        );
      })}
    </group>
  );
}

function isWebGLAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

export default function KiranaPackStage3D({
  shopLabel = 'Live Shelf Showcase',
}: {
  shopLabel?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [webglOk, setWebglOk] = useState(true);

  useEffect(() => {
    setWebglOk(isWebGLAvailable());
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (ev: MediaQueryListEvent) => setReducedMotion(ev.matches);
    mq.addEventListener?.('change', onChange);

    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      return () => mq.removeEventListener?.('change', onChange);
    }
    const obs = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold: 0.08 }
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
      mq.removeEventListener?.('change', onChange);
    };
  }, []);

  if (!webglOk) {
    return (
      <div className="stage-3d-fallback" aria-label="Indian grocery packs showcase">
        {PACKS.slice(0, 3).map((p) => (
          <div key={p.id} className="pack-fallback-tile" style={{ background: p.bg, borderTopColor: p.accent }}>
            <span className="pack-fallback-hi hindi">{p.hindi}</span>
            <strong>{p.title}</strong>
            <span className="tabular">{p.weight} · {p.priceTag}</span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="stage-3d-shell" aria-label="Interactive 3D Indian grocery pack showcase">
      <div className="stage-3d-badge">
        <span className="stage-3d-dot" aria-hidden="true" />
        <span>{shopLabel}</span>
      </div>
      <Canvas
        dpr={[1, 1.5]}
        camera={{ position: [0, 0, 6.0], fov: 34 }}
        frameloop={inView && !reducedMotion ? 'always' : 'demand'}
        gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
      >
        <ambientLight intensity={0.95} />
        <directionalLight position={[4, 6, 5]} intensity={1.15} color="#FFF8EC" />
        <directionalLight position={[-4, -3, 3]} intensity={0.45} color="#E6F4EC" />
        <VerticalPackLoop active={inView} reducedMotion={reducedMotion} />
      </Canvas>
      <div className="stage-3d-caption">
        Illustrative 3D pack loop · Pauses off-screen
      </div>
    </div>
  );
}
