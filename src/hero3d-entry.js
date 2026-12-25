import * as THREE from "three";

function createCremaTexture() {
  const size = 512;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const ctx = cv.getContext("2d");
  const cx = size / 2, cy = size / 2;

  const base = ctx.createRadialGradient(cx, cy, 12, cx, cy, size * 0.5);
  base.addColorStop(0, "#1E1109");
  base.addColorStop(0.32, "#4B2611");
  base.addColorStop(0.62, "#8C4C1E");
  base.addColorStop(0.82, "#C98546");
  base.addColorStop(0.95, "#E0AC73");
  base.addColorStop(1, "#6C3414");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // Subtle tiger-stripe crema swirls
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2;
    const r0 = 36 + (i % 7) * 20;
    const r1 = r0 + 52 + (i % 5) * 16;
    ctx.strokeStyle = i % 2 === 0 ? "rgba(229,178,120,0.22)" : "rgba(42,20,10,0.22)";
    ctx.lineWidth = 3 + (i % 4) * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * 12, Math.sin(a) * 12, r0, a, a + 0.85 + (i % 3) * 0.25);
    ctx.stroke();
    if (i % 3 === 0) {
      ctx.fillStyle = "rgba(244,210,164,0.28)";
      ctx.beginPath();
      ctx.arc(Math.cos(a + 0.4) * (r1 * 0.7), Math.sin(a + 0.4) * (r1 * 0.7), 1.5 + (i % 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Gentle rosette latte-heart whisper in center
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = "rgba(246,227,200,0.34)";
  ctx.beginPath();
  ctx.moveTo(0, 48);
  ctx.bezierCurveTo(-56, 6, -54, -44, -18, -42);
  ctx.bezierCurveTo(-4, -40, 0, -24, 0, -20);
  ctx.bezierCurveTo(0, -24, 4, -40, 18, -42);
  ctx.bezierCurveTo(54, -44, 56, 6, 0, 48);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSteamTexture() {
  const size = 128;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const ctx = cv.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  g.addColorStop(0, "rgba(255,244,228,0.42)");
  g.addColorStop(0.45, "rgba(235,205,172,0.16)");
  g.addColorStop(1, "rgba(235,205,172,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.needsUpdate = true;
  return tex;
}

function createShadowDiscTexture() {
  const size = 256;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const ctx = cv.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
  g.addColorStop(0, "rgba(0,0,0,0.62)");
  g.addColorStop(0.45, "rgba(0,0,0,0.28)");
  g.addColorStop(0.75, "rgba(180,83,15,0.08)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.needsUpdate = true;
  return tex;
}

function createCoffeeBeanGeometry() {
  const geo = new THREE.SphereGeometry(0.24, 24, 18);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Elongate into bean shape
    x *= 0.88;
    y *= 1.32;
    z *= 0.62;
    // Flatten underside
    if (z < 0) z *= 0.62;
    // Carve classic sigmoid crease down front center
    const creaseX = Math.sin(y * 8.0) * 0.018;
    const d = Math.abs(x - creaseX);
    if (z > 0 && d < 0.065) {
      const depth = Math.cos((d / 0.065) * Math.PI * 0.5);
      z -= depth * 0.052;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function canUseWebGL() {
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && (conn.saveData || conn.effectiveType === "2g" || conn.effectiveType === "slow-2g")) return false;
    if (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2 && navigator.deviceMemory && navigator.deviceMemory <= 2) return false;
    const test = document.createElement("canvas");
    return !!(test.getContext("webgl2") || test.getContext("webgl"));
  } catch {
    return false;
  }
}

window.BarkotHero3D = {
  mount(host) {
    if (!host || !canUseWebGL()) return null;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "high-performance" });
    } catch {
      return null;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const canvas = renderer.domElement;
    canvas.setAttribute("aria-hidden", "true");
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 40);
    camera.position.set(0, 2.35, 6.2);
    camera.lookAt(0, 0.25, 0);

    // Lighting — warm upper-left key, burnished copper rim, espresso bounce
    const hemi = new THREE.HemisphereLight(0xfaf5ec, 0x2b1b14, 0.9);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe2bd, 2.7);
    key.position.set(-4.2, 5.5, 4.0);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0xe58a4a, 2.3);
    rim.position.set(4.5, 2.8, -3.5);
    scene.add(rim);

    const warmFill = new THREE.PointLight(0xd9a273, 1.8, 12);
    warmFill.position.set(2.2, 1.6, 3.2);
    scene.add(warmFill);

    // Root sculpture group
    const root = new THREE.Group();
    root.position.set(0, -0.38, 0);
    scene.add(root);

    // Soft grounding halo shadow
    const shadowTex = createShadowDiscTexture();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 5.6),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.34;
    root.add(shadowPlane);

    // Materials
    const porcelainMat = new THREE.MeshStandardMaterial({
      color: 0xf4ece0,
      roughness: 0.22,
      metalness: 0.04,
    });
    const innerPorcelainMat = new THREE.MeshStandardMaterial({
      color: 0xe6dac7,
      roughness: 0.28,
      metalness: 0.02,
      side: THREE.BackSide,
    });
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xcf7a38,
      roughness: 0.26,
      metalness: 0.84,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd9a273,
      roughness: 0.24,
      metalness: 0.8,
    });
    const beanMat = new THREE.MeshStandardMaterial({
      color: 0x3b2113,
      roughness: 0.44,
      metalness: 0.12,
    });

    // Saucer (LatheGeometry)
    const saucerPts = [
      new THREE.Vector2(0.0, -0.26),
      new THREE.Vector2(0.76, -0.26),
      new THREE.Vector2(0.84, -0.29),
      new THREE.Vector2(0.95, -0.22),
      new THREE.Vector2(1.52, -0.06),
      new THREE.Vector2(1.78, 0.09),
      new THREE.Vector2(1.80, 0.14),
      new THREE.Vector2(1.73, 0.15),
      new THREE.Vector2(1.44, -0.01),
      new THREE.Vector2(0.88, -0.15),
      new THREE.Vector2(0.0, -0.16),
    ];
    const saucer = new THREE.Mesh(new THREE.LatheGeometry(saucerPts, 64), porcelainMat);
    root.add(saucer);

    // Saucer copper rim accent
    const saucerRim = new THREE.Mesh(new THREE.TorusGeometry(1.76, 0.018, 14, 72), copperMat);
    saucerRim.rotation.x = Math.PI / 2;
    saucerRim.position.y = 0.135;
    root.add(saucerRim);

    // Espresso cup group
    const cupGroup = new THREE.Group();
    cupGroup.position.y = -0.14;
    root.add(cupGroup);

    const cupOuterPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.54, 0.0),
      new THREE.Vector2(0.58, 0.09),
      new THREE.Vector2(0.72, 0.34),
      new THREE.Vector2(0.92, 0.78),
      new THREE.Vector2(1.06, 1.24),
      new THREE.Vector2(1.11, 1.48),
      new THREE.Vector2(1.09, 1.54),
      new THREE.Vector2(1.01, 1.54),
      new THREE.Vector2(0.96, 1.22),
      new THREE.Vector2(0.74, 0.42),
      new THREE.Vector2(0.0, 0.18),
    ];
    const cup = new THREE.Mesh(new THREE.LatheGeometry(cupOuterPts, 64), porcelainMat);
    cupGroup.add(cup);

    // Inner subtle cup shadow lining
    const cupInnerPts = [
      new THREE.Vector2(0.0, 0.2),
      new THREE.Vector2(0.72, 0.42),
      new THREE.Vector2(0.95, 1.22),
      new THREE.Vector2(1.00, 1.52),
    ];
    const cupInner = new THREE.Mesh(new THREE.LatheGeometry(cupInnerPts, 48), innerPorcelainMat);
    cupGroup.add(cupInner);

    // Copper rim band & base ring
    const cupLip = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.022, 16, 72), copperMat);
    cupLip.rotation.x = Math.PI / 2;
    cupLip.position.y = 1.535;
    cupGroup.add(cupLip);

    const cupFoot = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.015, 12, 56), goldMat);
    cupFoot.rotation.x = Math.PI / 2;
    cupFoot.position.y = 0.05;
    cupGroup.add(cupFoot);

    // Handle (smooth curved ear)
    const handleCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.98, 1.26, 0),
      new THREE.Vector3(1.46, 1.30, 0),
      new THREE.Vector3(1.56, 0.90, 0),
      new THREE.Vector3(1.36, 0.56, 0),
      new THREE.Vector3(0.84, 0.48, 0),
    ]);
    const handle = new THREE.Mesh(new THREE.TubeGeometry(handleCurve, 36, 0.085, 16, false), porcelainMat);
    cupGroup.add(handle);

    // Espresso liquid surface with animated crema texture
    const cremaTex = createCremaTexture();
    const cremaMat = new THREE.MeshStandardMaterial({
      map: cremaTex,
      roughness: 0.24,
      metalness: 0.08,
    });
    const crema = new THREE.Mesh(new THREE.CircleGeometry(0.975, 56), cremaMat);
    crema.rotation.x = -Math.PI / 2;
    crema.position.y = 1.36;
    cupGroup.add(crema);

    // Subtle delicate copper orbital ring around sculpture
    const orbitRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.38, 0.008, 8, 96),
      new THREE.MeshBasicMaterial({ color: 0xd9a273, transparent: true, opacity: 0.24 })
    );
    orbitRing.rotation.x = Math.PI * 0.42;
    orbitRing.rotation.y = -0.22;
    orbitRing.position.y = 0.72;
    root.add(orbitRing);

    // 5 orbiting roasted coffee beans
    const beanGeo = createCoffeeBeanGeometry();
    const beans = [
      { r: 2.15, y: 1.05, speed: 0.34, phase: 0.2, tilt: 0.45, scale: 0.95 },
      { r: 2.48, y: 0.45, speed: -0.24, phase: 1.7, tilt: -0.35, scale: 0.88 },
      { r: 2.02, y: 1.62, speed: 0.28, phase: 3.1, tilt: 0.8, scale: 0.72 },
      { r: 2.38, y: 1.32, speed: -0.22, phase: 4.5, tilt: 0.25, scale: 0.78 },
      { r: 2.62, y: 0.82, speed: 0.18, phase: 5.4, tilt: -0.6, scale: 0.66 },
    ].map(cfg => {
      const m = new THREE.Mesh(beanGeo, beanMat);
      m.scale.setScalar(cfg.scale);
      root.add(m);
      return { mesh: m, ...cfg };
    });

    // Soft rising steam wisps
    const steamTex = createSteamTexture();
    const steamPuffs = Array.from({ length: 8 }, (_, i) => {
      const mat = new THREE.SpriteMaterial({
        map: steamTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      root.add(sp);
      return { sp, mat, phase: i / 8, xOff: (Math.sin(i * 2.1) * 0.32), zOff: (Math.cos(i * 1.7) * 0.28), speed: 0.16 + (i % 3) * 0.03 };
    });

    // Sizing
    const resize = () => {
      const w = Math.max(host.clientWidth, 1);
      const h = Math.max(host.clientHeight, 1);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const s = w < 480 ? 0.82 : (w < 800 ? 0.94 : 1.0);
      root.scale.setScalar(s);
    };
    resize();

    // Pointer tilt & scroll state
    let targetYaw = -0.35, targetPitch = 0.04;
    let curYaw = -0.35, curPitch = 0.04;
    let scrollP = 0;

    const onPointer = e => {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      targetYaw = -0.35 + Math.max(-1, Math.min(1, nx)) * 0.42;
      targetPitch = Math.max(-1, Math.min(1, ny)) * 0.16;
    };
    const onLeave = () => { targetYaw = -0.35; targetPitch = 0.04; };
    const onScroll = () => { scrollP = Math.min(1, Math.max(0, window.scrollY / 560)); };

    window.addEventListener("pointermove", onPointer, { passive: true });
    document.addEventListener("pointerleave", onLeave, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // Visibility gating to save CPU/battery
    let inView = true, tabVisible = !document.hidden, rafId = 0, alive = true;
    const io = new IntersectionObserver(es => {
      inView = es.some(e => e.isIntersecting);
      if (inView && tabVisible && !rafId && alive) start();
    }, { threshold: 0 });
    io.observe(host);

    const onVis = () => {
      tabVisible = !document.hidden;
      if (tabVisible && inView && !rafId && alive) start();
    };
    document.addEventListener("visibilitychange", onVis);

    const clock = new THREE.Clock();
    const tick = () => {
      rafId = 0;
      if (!alive || !inView || !tabVisible) return;
      const t = clock.getElapsedTime();

      curYaw += (targetYaw - curYaw) * 0.065;
      curPitch += (targetPitch - curPitch) * 0.065;

      root.rotation.y = curYaw + Math.sin(t * 0.35) * 0.14 + scrollP * 0.85;
      root.rotation.x = curPitch + scrollP * 0.18;
      root.position.y = -0.38 + Math.sin(t * 0.9) * 0.065 - scrollP * 0.25;
      crema.rotation.z = t * 0.08;
      orbitRing.rotation.z = t * 0.09;

      for (const b of beans) {
        const a = b.phase + t * b.speed;
        b.mesh.position.set(
          Math.cos(a) * b.r,
          b.y + Math.sin(t * 1.1 + b.phase) * 0.18,
          Math.sin(a) * b.r * 0.82
        );
        b.mesh.rotation.set(t * 0.55 + b.tilt, a + t * 0.3, b.tilt);
      }

      for (const p of steamPuffs) {
        const life = (t * p.speed + p.phase) % 1;
        p.sp.position.set(
          p.xOff + Math.sin(t * 1.2 + p.phase * 10) * 0.22 * life,
          1.38 + life * 1.75,
          p.zOff + Math.cos(t * 0.9 + p.phase * 8) * 0.15 * life
        );
        const sz = 0.55 + life * 1.25;
        p.sp.scale.set(sz, sz, 1);
        p.mat.opacity = Math.sin(life * Math.PI) * 0.38 * (1 - scrollP * 0.7);
      }

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      if (!rafId && alive) rafId = requestAnimationFrame(tick);
    };
    start();

    host.classList.add("is-3d-ready");

    return () => {
      alive = false;
      if (rafId) cancelAnimationFrame(rafId);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVis);
      renderer.dispose();
      canvas.remove();
    };
  }
};
