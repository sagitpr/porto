/**
 * REALISTIC THREE.JS AI LABORATORY ENGINE
 * Features:
 *  1. Procedural PBR Textures (Albedo, Sobel Normal, Roughness, Metalness, Emissive + PMREM Studio IBL)
 *  2. Procedural Instancing (InstancedMesh Monoliths, Orbital Compute Shards, Floating Data Motes)
 *  3. Planar Reflections (THREE.Reflector + Clearcoated PBR Floor Overlay)
 *  4. Emissive Bloom (EffectComposer + HalfFloat HDR Target + UnrealBloomPass)
 *  5. Volumetric Light (Custom GLSL God-Ray Light Cones + Atmospheric Halo)
 *  6. Color Grading (Custom GLSL Split-Toning, S-Curve Contrast, Chromatic Aberration, Film Grain)
 */

(function () {
  'use strict';

  function seededRandom(seed) {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return function () {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  /* ============================================================
     1. PROCEDURAL PBR TEXTURES (ALBEDO, NORMAL, ROUGHNESS, METALNESS, EMISSIVE)
     ============================================================ */
  function createProceduralPBRTextures(maxAnisotropy) {
    const size = 512;
    const rand = seededRandom(2026);

    // Heightmap buffer (0..255) for Sobel Normal Map + Roughness/Metalness
    const heightData = new Float32Array(size * size);

    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const aCtx = albedoCanvas.getContext('2d');

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rCtx = roughCanvas.getContext('2d');

    const metalCanvas = document.createElement('canvas');
    metalCanvas.width = size;
    metalCanvas.height = size;
    const mCtx = metalCanvas.getContext('2d');

    const emissiveCanvas = document.createElement('canvas');
    emissiveCanvas.width = size;
    emissiveCanvas.height = size;
    const eCtx = emissiveCanvas.getContext('2d');

    // Base dark anodized titanium
    aCtx.fillStyle = '#07131f';
    aCtx.fillRect(0, 0, size, size);

    rCtx.fillStyle = '#9e9e9e'; // ~0.62 roughness base
    rCtx.fillRect(0, 0, size, size);

    mCtx.fillStyle = '#d4d4d4'; // ~0.83 metalness base
    mCtx.fillRect(0, 0, size, size);

    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, size, size);

    // Brushed metal micro-grain
    for (let y = 0; y < size; y++) {
      const streak = (rand() - 0.5) * 14;
      const lum = Math.max(0, Math.min(255, 11 + streak));
      aCtx.fillStyle = `rgba(${lum}, ${lum + 10}, ${lum + 22}, 0.35)`;
      aCtx.fillRect(0, y, size, 1);

      const rVal = Math.max(60, Math.min(210, 155 + streak * 2.2));
      rCtx.fillStyle = `rgba(${rVal}, ${rVal}, ${rVal}, 0.4)`;
      rCtx.fillRect(0, y, size, 1);

      for (let x = 0; x < size; x++) {
        heightData[y * size + x] = 0.5 + (streak / 255) * 0.4 + (rand() - 0.5) * 0.03;
      }
    }

    // Architectural panel grid seams
    const gridCount = 4;
    const cell = size / gridCount;

    for (let gx = 0; gx < gridCount; gx++) {
      for (let gy = 0; gy < gridCount; gy++) {
        const px = gx * cell;
        const py = gy * cell;

        // Subtle per-panel tone variation
        const panelShade = Math.floor((rand() - 0.5) * 10);
        aCtx.fillStyle = `rgba(${10 + panelShade}, ${24 + panelShade}, ${38 + panelShade}, 0.45)`;
        aCtx.fillRect(px + 3, py + 3, cell - 6, cell - 6);

        // Polished beveled borders
        rCtx.strokeStyle = '#383838'; // glossy edge
        rCtx.lineWidth = 3;
        rCtx.strokeRect(px + 1.5, py + 1.5, cell - 3, cell - 3);

        mCtx.strokeStyle = '#f2f2f2';
        mCtx.lineWidth = 3;
        mCtx.strokeRect(px + 1.5, py + 1.5, cell - 3, cell - 3);

        // Carve panel seam into heightmap
        for (let i = 0; i < cell; i++) {
          for (let t = 0; t < 3; t++) {
            const hx = Math.min(size - 1, px + i);
            const hy = Math.min(size - 1, py + t);
            heightData[hy * size + hx] -= 0.28;
            heightData[Math.min(size - 1, py + i) * size + Math.min(size - 1, px + t)] -= 0.28;
          }
        }

        // Micro-circuit traces & emissive nodes on select panels
        if (rand() > 0.35) {
          const traceX = px + 16 + rand() * (cell - 40);
          const traceY = py + 16 + rand() * (cell - 40);
          const traceLen = 20 + rand() * (cell * 0.45);
          const horizontal = rand() > 0.5;

          eCtx.strokeStyle = '#38bdf8';
          eCtx.lineWidth = 2;
          eCtx.beginPath();
          eCtx.moveTo(traceX, traceY);
          if (horizontal) {
            eCtx.lineTo(Math.min(px + cell - 8, traceX + traceLen), traceY);
          } else {
            eCtx.lineTo(traceX, Math.min(py + cell - 8, traceY + traceLen));
          }
          eCtx.stroke();

          eCtx.fillStyle = '#7dd3fc';
          eCtx.beginPath();
          eCtx.arc(traceX, traceY, 2.5, 0, Math.PI * 2);
          eCtx.fill();

          aCtx.fillStyle = '#38bdf8';
          aCtx.fillRect(traceX - 1.5, traceY - 1.5, 3, 3);
        }
      }
    }

    // Sobel filter -> Tangent-Space Normal Map
    const normalCanvas = document.createElement('canvas');
    normalCanvas.width = size;
    normalCanvas.height = size;
    const nCtx = normalCanvas.getContext('2d');
    const nImg = nCtx.createImageData(size, size);
    const strength = 3.2;

    const sampleH = (x, y) => {
      const wx = ((x % size) + size) % size;
      const wy = ((y % size) + size) % size;
      return heightData[wy * size + wx];
    };

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const tl = sampleH(x - 1, y - 1);
        const t = sampleH(x, y - 1);
        const tr = sampleH(x + 1, y - 1);
        const l = sampleH(x - 1, y);
        const r = sampleH(x + 1, y);
        const bl = sampleH(x - 1, y + 1);
        const b = sampleH(x, y + 1);
        const br = sampleH(x + 1, y + 1);

        const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
        const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

        let nx = -dX * strength;
        let ny = -dY * strength;
        let nz = 1.0;
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx /= len;
        ny /= len;
        nz /= len;

        const idx = (y * size + x) * 4;
        nImg.data[idx] = Math.floor((nx * 0.5 + 0.5) * 255);
        nImg.data[idx + 1] = Math.floor((ny * 0.5 + 0.5) * 255);
        nImg.data[idx + 2] = Math.floor((nz * 0.5 + 0.5) * 255);
        nImg.data[idx + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);

    const configureTex = (canvas, isColor) => {
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = Math.min(8, maxAnisotropy || 4);
      tex.encoding = isColor ? THREE.sRGBEncoding : THREE.LinearEncoding;
      tex.needsUpdate = true;
      return tex;
    };

    return {
      map: configureTex(albedoCanvas, true),
      normalMap: configureTex(normalCanvas, false),
      roughnessMap: configureTex(roughCanvas, false),
      metalnessMap: configureTex(metalCanvas, false),
      emissiveMap: configureTex(emissiveCanvas, true),
    };
  }

  /* ============================================================
     2. PROCEDURAL STUDIO ENVIRONMENT MAP (PMREM IBL)
     ============================================================ */
  function createStudioEnvironment(renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x020b12);

    const addLightPanel = (color, intensity, pos, scale) => {
      const geo = new THREE.PlaneGeometry(1, 1);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(intensity),
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.scale.set(scale[0], scale[1], 1);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
    };

    // Cool overhead cyan softbox + side rim panels for crisp metallic reflections
    addLightPanel(0x7dd3fc, 2.4, [0, 18, 4], [22, 10]);
    addLightPanel(0x38bdf8, 1.8, [-18, 6, -8], [14, 14]);
    addLightPanel(0x0284c7, 1.5, [18, 4, -6], [14, 12]);
    addLightPanel(0xeaf8ff, 1.1, [0, 8, 18], [16, 6]);

    const envRT = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    return envRT.texture;
  }

  /* ============================================================
     3. VOLUMETRIC LIGHT SHADER (GOD-RAY CONES + CORE HALO)
     ============================================================ */
  function createVolumetricConeMaterial(colorHex, opacity) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: opacity },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        void main() {
          vUv = uv;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uOpacity;

        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          // Soft Fresnel edge falloff so cone silhouette never looks sharp
          float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
          float edgeSoftness = pow(ndotv, 1.95);

          // Vertical distance attenuation (bright near apex, fades softly near floor)
          float topFade = smoothstep(1.0, 0.72, vUv.y);
          float bottomFade = smoothstep(0.0, 0.45, vUv.y);
          float verticalAtten = topFade * bottomFade;

          // Subtle animated atmospheric dust & god-ray striations
          float rays = noise(vec2(vUv.x * 16.0, vUv.y * 2.5 - uTime * 0.25));
          float mist = noise(vec2(vUv.x * 6.0 + uTime * 0.08, vUv.y * 4.0 - uTime * 0.15));
          float volumetric = 0.65 + 0.35 * (rays * 0.6 + mist * 0.4);

          float alpha = edgeSoftness * verticalAtten * volumetric * uOpacity;
          gl_FragColor = vec4(uColor * (1.1 + rays * 0.3), alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
  }

  /* ============================================================
     4. COLOR GRADING POST-PROCESSING SHADER
     ============================================================ */
  const LabColorGradingShader = {
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uChromatic: { value: 0.0011 },
      uVignette: { value: 0.36 },
      uGrain: { value: 0.014 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uChromatic;
      uniform float uVignette;
      uniform float uGrain;
      varying vec2 vUv;

      float random(vec2 co) {
        return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
      }

      void main() {
        vec2 centered = vUv - 0.5;
        float dist = length(centered);

        // Subtle radial chromatic aberration
        vec2 offset = centered * dist * uChromatic;
        float r = texture2D(tDiffuse, vUv + offset).r;
        float g = texture2D(tDiffuse, vUv).g;
        float b = texture2D(tDiffuse, vUv - offset).b;
        float a = texture2D(tDiffuse, vUv).a;

        vec3 col = vec3(r, g, b);

        // Filmic S-curve contrast
        col = col * col * (3.0 - 2.0 * col) * 0.25 + col * 0.75;

        // Split-toning: deep clinical navy shadows + crisp cyan-ice highlights
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        vec3 shadowTint = vec3(0.01, 0.06, 0.12);
        vec3 highlightTint = vec3(0.88, 0.97, 1.0);
        col = mix(col + shadowTint * (1.0 - smoothstep(0.0, 0.45, luma)) * 0.35, col * highlightTint, smoothstep(0.45, 1.0, luma) * 0.25);

        // Cinematic vignette
        float vig = smoothstep(0.88, 0.22, dist * (1.0 + uVignette));
        col *= mix(0.62, 1.0, vig);

        // Subtle film grain to prevent dark-band quantization
        float grain = (random(vUv + fract(uTime * 0.13)) - 0.5) * uGrain;
        col += grain;

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), a);
      }
    `,
  };

  /* ============================================================
     5. MAIN LAB SCENE INITIALIZER
     ============================================================ */
  window.initThreeLabCanvas = function initThreeLabCanvas() {
    const canvas = document.querySelector('#lab-canvas');
    if (!canvas || typeof THREE === 'undefined') return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isMobile = window.innerWidth < 768;

    const renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    const dprLimit = isMobile ? 1.25 : 1.75;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, dprLimit));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputEncoding = THREE.sRGBEncoding;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x020b12, 0.0155);

    // Procedural Studio IBL Environment
    const envTexture = createStudioEnvironment(renderer);
    scene.environment = envTexture;

    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 220);
    camera.position.set(0, 1.2, 33);

    // Procedural PBR Texture Set
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const pbr = createProceduralPBRTextures(maxAniso);

    // Scene Lighting
    const ambientLight = new THREE.HemisphereLight(0x7dd3fc, 0x020b12, 0.45);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xeaf8ff, 1.8);
    keyLight.position.set(12, 24, 16);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rimLight.position.set(-18, 10, -14);
    scene.add(rimLight);

    const corePointLight = new THREE.PointLight(0x38bdf8, 2.8, 42, 1.6);
    corePointLight.position.set(0, 0, 0);
    scene.add(corePointLight);

    const labGroup = new THREE.Group();
    scene.add(labGroup);

    /* --- A. CENTRAL AI CORE (PBR + EMISSIVE BLOOM) --- */
    const outerCageGeo = new THREE.IcosahedronGeometry(7.6, 2);
    const outerCageMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      wireframe: true,
      transparent: true,
      opacity: 0.24,
      roughness: 0.3,
      metalness: 0.85,
    });
    const outerCage = new THREE.Mesh(outerCageGeo, outerCageMat);
    labGroup.add(outerCage);

    const coreShellGeo = new THREE.IcosahedronGeometry(4.1, 1);
    const coreShellMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b253a,
      map: pbr.map,
      normalMap: pbr.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: pbr.roughnessMap,
      metalnessMap: pbr.metalnessMap,
      emissiveMap: pbr.emissiveMap,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.35,
      metalness: 0.88,
      roughness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
    });
    const coreShell = new THREE.Mesh(coreShellGeo, coreShellMat);
    labGroup.add(coreShell);

    const nucleusGeo = new THREE.IcosahedronGeometry(2.15, 2);
    const nucleusMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x7dd3fc).multiplyScalar(1.85), // HDR emissive for UnrealBloomPass
      wireframe: true,
      transparent: true,
      opacity: 0.85,
    });
    const nucleus = new THREE.Mesh(nucleusGeo, nucleusMat);
    labGroup.add(nucleus);

    // Telemetry Torus Rings (PBR Metallic)
    const ringGeo1 = new THREE.TorusGeometry(10.8, 0.055, 16, 120);
    const ringMat1 = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.4,
      metalness: 0.9,
      roughness: 0.15,
    });
    const ring1 = new THREE.Mesh(ringGeo1, ringMat1);
    ring1.rotation.x = Math.PI / 3;
    labGroup.add(ring1);

    const ringGeo2 = new THREE.TorusGeometry(13.2, 0.04, 16, 128);
    const ringMat2 = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0284c7,
      emissiveIntensity: 0.95,
      metalness: 0.92,
      roughness: 0.2,
    });
    const ring2 = new THREE.Mesh(ringGeo2, ringMat2);
    ring2.rotation.x = -Math.PI / 4;
    ring2.rotation.y = Math.PI / 6;
    labGroup.add(ring2);

    /* --- B. PROCEDURAL INSTANCING: ARCHITECTURAL DATA MONOLITHS --- */
    const monolithCount = 44;
    const monolithGeo = new THREE.BoxGeometry(1.15, 1, 1.15);
    const monolithMat = new THREE.MeshStandardMaterial({
      color: 0x102a42,
      map: pbr.map,
      normalMap: pbr.normalMap,
      roughnessMap: pbr.roughnessMap,
      metalnessMap: pbr.metalnessMap,
      emissiveMap: pbr.emissiveMap,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.2,
      metalness: 0.85,
      roughness: 0.3,
    });
    const monoliths = new THREE.InstancedMesh(monolithGeo, monolithMat, monolithCount);
    const monolithData = [];
    const dummy = new THREE.Object3D();
    const rand = seededRandom(9001);
    const colorTmp = new THREE.Color();

    for (let i = 0; i < monolithCount; i++) {
      const ringIdx = i < 20 ? 0 : 1;
      const angle = (i / (ringIdx === 0 ? 20 : 24)) * Math.PI * 2 + rand() * 0.2;
      const radius = ringIdx === 0 ? 15.5 + rand() * 3.5 : 22 + rand() * 6.5;
      const height = 2.2 + rand() * (ringIdx === 0 ? 5.5 : 8.5);
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;

      monolithData.push({
        x,
        z,
        height,
        phase: rand() * Math.PI * 2,
        rotY: angle + Math.PI * 0.25,
      });

      dummy.position.set(x, -11.4 + height * 0.5, z);
      dummy.rotation.set(0, angle + Math.PI * 0.25, 0);
      dummy.scale.set(1, height, 1);
      dummy.updateMatrix();
      monoliths.setMatrixAt(i, dummy.matrix);

      colorTmp.setHSL(0.55 + rand() * 0.04, 0.55, 0.22 + rand() * 0.18);
      monoliths.setColorAt(i, colorTmp);
    }
    monoliths.instanceMatrix.needsUpdate = true;
    if (monoliths.instanceColor) monoliths.instanceColor.needsUpdate = true;
    labGroup.add(monoliths);

    /* --- C. PROCEDURAL INSTANCING: ORBITAL COMPUTE SHARDS --- */
    const shardCount = 96;
    const shardGeo = new THREE.OctahedronGeometry(0.32, 0);
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      normalMap: pbr.normalMap,
      roughnessMap: pbr.roughnessMap,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.45,
      metalness: 0.9,
      roughness: 0.18,
    });
    const shards = new THREE.InstancedMesh(shardGeo, shardMat, shardCount);
    const shardData = [];

    for (let i = 0; i < shardCount; i++) {
      shardData.push({
        radius: 9.2 + rand() * 8.5,
        angle: rand() * Math.PI * 2,
        speed: (0.08 + rand() * 0.18) * (rand() > 0.5 ? 1 : -1),
        inclination: (rand() - 0.5) * 1.1,
        yOffset: (rand() - 0.5) * 5.0,
        scale: 0.55 + rand() * 0.95,
      });
    }
    labGroup.add(shards);

    /* --- D. PROCEDURAL INSTANCING: VOLUMETRIC FLOATING DATA MOTES --- */
    const moteCount = 120;
    const moteGeo = new THREE.OctahedronGeometry(0.085, 0);
    const moteMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x7dd3fc).multiplyScalar(1.6),
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
    });
    const motes = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
    const moteData = [];

    for (let i = 0; i < moteCount; i++) {
      moteData.push({
        x: (rand() - 0.5) * 52,
        y: -11 + rand() * 32,
        z: (rand() - 0.5) * 40,
        speedY: 0.008 + rand() * 0.018,
        driftPhase: rand() * Math.PI * 2,
        scale: 0.5 + rand() * 1.2,
      });
    }
    scene.add(motes);

    /* --- E. PLANAR REFLECTIONS (THREE.Reflector + PBR FLOOR OVERLAY) --- */
    const floorSize = 110;
    let reflector = null;
    if (typeof THREE.Reflector === 'function') {
      const reflectorGeo = new THREE.PlaneGeometry(floorSize, floorSize);
      const refScale = isMobile ? 0.35 : 0.5;
      reflector = new THREE.Reflector(reflectorGeo, {
        clipBias: 0.003,
        textureWidth: Math.max(256, Math.floor(window.innerWidth * refScale)),
        textureHeight: Math.max(256, Math.floor(window.innerHeight * refScale)),
        color: 0x0a1c2e,
      });
      reflector.rotation.x = -Math.PI / 2;
      reflector.position.y = -11.5;
      scene.add(reflector);
    }

    // Tiled PBR floor overlay on top of the planar reflector
    const floorMap = pbr.map.clone();
    floorMap.repeat.set(14, 14);
    floorMap.needsUpdate = true;

    const floorNormal = pbr.normalMap.clone();
    floorNormal.repeat.set(14, 14);
    floorNormal.needsUpdate = true;

    const floorRough = pbr.roughnessMap.clone();
    floorRough.repeat.set(14, 14);
    floorRough.needsUpdate = true;

    const floorOverlayGeo = new THREE.PlaneGeometry(floorSize, floorSize);
    const floorOverlayMat = new THREE.MeshPhysicalMaterial({
      color: 0x03101c,
      map: floorMap,
      normalMap: floorNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: floorRough,
      roughness: 0.26,
      metalness: 0.88,
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
      transparent: true,
      opacity: reflector ? 0.72 : 0.95,
    });
    const floorOverlay = new THREE.Mesh(floorOverlayGeo, floorOverlayMat);
    floorOverlay.rotation.x = -Math.PI / 2;
    floorOverlay.position.y = -11.46;
    scene.add(floorOverlay);

    /* --- F. VOLUMETRIC LIGHT SHAFTS (GOD-RAY CONES) --- */
    const volumetricMats = [];
    const createLightShaft = (topPos, targetPos, radiusBottom, height, colorHex, opacity) => {
      const coneGeo = new THREE.CylinderGeometry(0.6, radiusBottom, height, 36, 1, true);
      const coneMat = createVolumetricConeMaterial(colorHex, opacity);
      volumetricMats.push(coneMat);

      const cone = new THREE.Mesh(coneGeo, coneMat);
      const mid = new THREE.Vector3().addVectors(topPos, targetPos).multiplyScalar(0.5);
      cone.position.copy(mid);

      const dir = new THREE.Vector3().subVectors(targetPos, topPos).normalize();
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
      scene.add(cone);
      return cone;
    };

    // Main overhead volumetric beam + two angled side beams
    createLightShaft(new THREE.Vector3(0, 24, 0), new THREE.Vector3(0, -11.5, 0), 13.5, 36, 0x38bdf8, 0.16);
    createLightShaft(new THREE.Vector3(-16, 22, -6), new THREE.Vector3(-2, -11.5, 2), 9.5, 38, 0x7dd3fc, 0.11);
    createLightShaft(new THREE.Vector3(16, 22, -4), new THREE.Vector3(3, -11.5, 1), 9.0, 38, 0x0284c7, 0.12);

    /* --- G. EMISSIVE BLOOM + COLOR GRADING POST-PROCESSING --- */
    let composer = null;
    let bloomPass = null;
    let colorGradingPass = null;

    const hasPostProcessing =
      typeof THREE.EffectComposer === 'function' &&
      typeof THREE.RenderPass === 'function' &&
      typeof THREE.UnrealBloomPass === 'function' &&
      typeof THREE.ShaderPass === 'function';

    if (hasPostProcessing) {
      const renderTargetParams = {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
      };
      if (renderer.capabilities.isWebGL2) {
        renderTargetParams.type = THREE.HalfFloatType;
      }

      const rt = new THREE.WebGLRenderTarget(
        window.innerWidth,
        window.innerHeight,
        renderTargetParams
      );
      composer = new THREE.EffectComposer(renderer, rt);
      composer.setPixelRatio(Math.min(window.devicePixelRatio, dprLimit));
      composer.setSize(window.innerWidth, window.innerHeight);

      const renderPass = new THREE.RenderPass(scene, camera);
      composer.addPass(renderPass);

      bloomPass = new THREE.UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        0.65, // strength
        0.52, // radius
        0.66  // threshold: only HDR emissives bloom
      );
      composer.addPass(bloomPass);

      colorGradingPass = new THREE.ShaderPass(LabColorGradingShader);
      composer.addPass(colorGradingPass);
    }

    /* --- H. INTERACTION & RESIZE --- */
    let mouseX = 0;
    let mouseY = 0;
    let targetMouseX = 0;
    let targetMouseY = 0;

    window.addEventListener(
      'mousemove',
      (e) => {
        targetMouseX = (e.clientX / window.innerWidth - 0.5) * 2;
        targetMouseY = (e.clientY / window.innerHeight - 0.5) * 2;
      },
      { passive: true }
    );

    function onResize() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio, w < 768 ? 1.25 : 1.75);

      camera.aspect = w / h;
      camera.updateProjectionMatrix();

      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h);

      if (composer) {
        composer.setPixelRatio(dpr);
        composer.setSize(w, h);
      }
      if (bloomPass) {
        bloomPass.resolution.set(w, h);
      }
    }
    window.addEventListener('resize', onResize);

    /* --- I. ANIMATION LOOP --- */
    let clock = 0;
    let lastScrollY = window.scrollY || window.pageYOffset;
    let scrollVelocity = 0;

    function animate() {
      requestAnimationFrame(animate);

      const scrollY = window.scrollY || window.pageYOffset;
      const totalHeight = document.body.scrollHeight - window.innerHeight;
      const progress = totalHeight > 0 ? scrollY / totalHeight : 0;

      const deltaY = scrollY - lastScrollY;
      lastScrollY = scrollY;
      scrollVelocity += (deltaY - scrollVelocity) * 0.18;

      if (!prefersReducedMotion) {
        clock += 0.015;

        // Core & Cage multi-axis rotation + breathing
        outerCage.rotation.x += 0.0005;
        outerCage.rotation.y += 0.0009;
        coreShell.rotation.x -= 0.0008;
        coreShell.rotation.y -= 0.0012;
        nucleus.rotation.y += 0.0022;
        nucleus.rotation.z += 0.0014;

        const coreScale = 1.0 + Math.sin(clock * 1.6) * 0.045;
        nucleus.scale.set(coreScale, coreScale, coreScale);
        corePointLight.intensity = 2.6 + Math.sin(clock * 1.6) * 0.45;

        // Telemetry rings
        ring1.rotation.z += 0.0014;
        ring2.rotation.z -= 0.001;
        ring2.rotation.x = -Math.PI / 4 + Math.sin(clock * 0.4) * 0.07;

        // Update Instanced Monoliths subtle breathing
        for (let i = 0; i < monolithCount; i++) {
          const m = monolithData[i];
          const pulse = 1.0 + Math.sin(clock * 0.9 + m.phase) * 0.06;
          const h = m.height * pulse;
          dummy.position.set(m.x, -11.4 + h * 0.5, m.z);
          dummy.rotation.set(0, m.rotY, 0);
          dummy.scale.set(1, h, 1);
          dummy.updateMatrix();
          monoliths.setMatrixAt(i, dummy.matrix);
        }
        monoliths.instanceMatrix.needsUpdate = true;

        // Update Instanced Orbital Compute Shards
        for (let i = 0; i < shardCount; i++) {
          const s = shardData[i];
          const a = s.angle + clock * s.speed;
          const x = Math.cos(a) * s.radius;
          const z = Math.sin(a) * s.radius;
          const y = Math.sin(a * 1.5) * s.inclination * 3.5 + s.yOffset;
          dummy.position.set(x, y, z);
          dummy.rotation.set(clock * 0.8 + i, clock * 0.5, 0);
          dummy.scale.setScalar(s.scale);
          dummy.updateMatrix();
          shards.setMatrixAt(i, dummy.matrix);
        }
        shards.instanceMatrix.needsUpdate = true;

        // Update Instanced Floating Data Motes
        for (let i = 0; i < moteCount; i++) {
          const mt = moteData[i];
          mt.y += mt.speedY;
          if (mt.y > 20) mt.y = -11;
          const swayX = Math.sin(clock * 0.7 + mt.driftPhase) * 0.35;
          dummy.position.set(mt.x + swayX, mt.y, mt.z);
          dummy.rotation.set(clock + i, clock * 0.6, 0);
          dummy.scale.setScalar(mt.scale);
          dummy.updateMatrix();
          motes.setMatrixAt(i, dummy.matrix);
        }
        motes.instanceMatrix.needsUpdate = true;

        // Volumetric & Color Grading uniforms
        for (let i = 0; i < volumetricMats.length; i++) {
          volumetricMats[i].uniforms.uTime.value = clock;
        }
        if (colorGradingPass) {
          colorGradingPass.uniforms.uTime.value = clock;
        }
      }

      // Smooth camera parallax & scroll momentum
      mouseX += (targetMouseX - mouseX) * 0.06;
      mouseY += (targetMouseY - mouseY) * 0.06;

      const velocityMomentum = Math.max(-2.2, Math.min(2.2, scrollVelocity * 0.016));
      const breathX = !prefersReducedMotion ? Math.sin(clock * 0.35) * 0.25 : 0;
      const breathY = !prefersReducedMotion ? Math.cos(clock * 0.28) * 0.18 : 0;

      const targetZ = 33 - progress * 9.5 - velocityMomentum;
      const targetY = 1.2 + progress * -3.5 + breathY;
      const targetX = breathX;
      const targetRotationY = progress * Math.PI * 1.15 + mouseX * 0.14;
      const targetRotationX = mouseY * 0.07;

      labGroup.rotation.y += (targetRotationY - labGroup.rotation.y) * 0.05;
      labGroup.rotation.x += (targetRotationX - labGroup.rotation.x) * 0.05;
      camera.position.z += (targetZ - camera.position.z) * 0.055;
      camera.position.y += (targetY - camera.position.y) * 0.055;
      camera.position.x += (targetX - camera.position.x) * 0.055;

      if (composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    }

    animate();
  };
})();
