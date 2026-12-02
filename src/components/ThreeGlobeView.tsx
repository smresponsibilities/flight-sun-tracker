'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Airport, FlightPathPoint } from '@/lib/flightCalculator';
import { getSubsolarPoint } from '@/lib/solarTerminator';
import { IconPlane } from './AviationIcons';

import { generateAnimatedEarthCanvas } from '@/lib/data/animatedEarthTexture';
import { GLOBE_GEO_LABELS } from '@/lib/globeLabels';

interface ThreeGlobeViewProps {
  departure: Airport;
  arrival: Airport;
  flightPath: FlightPathPoint[];
  currentWaypoint: FlightPathPoint | null;
  currentTime: Date;
  visualMode?: 'satellite' | 'animated';
  hideHeader?: boolean;
  onCameraChange?: (pos: { x: number; y: number; z: number; targetX: number; targetY: number; targetZ: number }) => void;
  syncCamera?: { x: number; y: number; z: number; targetX: number; targetY: number; targetZ: number } | null;
}

const GLOBE_RADIUS = 100;

/**
 * Mathematically exact coordinate transformation matching Three.js standard
 * SphereGeometry equirectangular UV mapping (u: [-180, 180] -> [0, 1], v: [90, -90] -> [1, 0]).
 */
function latLonToVector3(lat: number, lon: number, radius: number): THREE.Vector3 {
  const phiRad = (90 - lat) * (Math.PI / 180);
  const thetaRad = (lon + 180) * (Math.PI / 180);

  const x = -radius * Math.sin(phiRad) * Math.cos(thetaRad);
  const y = radius * Math.cos(phiRad);
  const z = radius * Math.sin(phiRad) * Math.sin(thetaRad);

  return new THREE.Vector3(x, y, z);
}

// Sleek low-poly modern airliner mesh scaled to proportional aviation size
function createAircraftMesh(): THREE.Group {
  const group = new THREE.Group();

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    metalness: 0.9,
    roughness: 0.2,
  });

  const wingMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.85,
    roughness: 0.25,
  });

  const cockpitMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
  });

  // Fuselage Body (Length = 4.6, oriented along +Z)
  const bodyGeo = new THREE.CylinderGeometry(0.38, 0.28, 3.8, 14);
  bodyGeo.rotateX(Math.PI / 2);
  const body = new THREE.Mesh(bodyGeo, metalMat);
  group.add(body);

  // Aerodynamic Nose Cone (Facing +Z)
  const noseGeo = new THREE.ConeGeometry(0.38, 1.2, 14);
  noseGeo.rotateX(Math.PI / 2);
  const nose = new THREE.Mesh(noseGeo, metalMat);
  nose.position.z = 2.5;
  group.add(nose);

  // Cockpit Glass Window Visor
  const cockpitGeo = new THREE.BoxGeometry(0.48, 0.22, 0.6);
  const cockpit = new THREE.Mesh(cockpitGeo, cockpitMat);
  cockpit.position.set(0, 0.25, 1.8);
  group.add(cockpit);

  // Swept Wings (Wingspan = 5.0, swept back along -Z)
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0.5);
  wingShape.lineTo(2.5, -1.2);
  wingShape.lineTo(2.3, -1.5);
  wingShape.lineTo(0, -0.6);
  wingShape.lineTo(-2.3, -1.5);
  wingShape.lineTo(-2.5, -1.2);
  wingShape.closePath();

  const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.08, bevelEnabled: false });
  wingGeo.rotateX(Math.PI / 2);
  const wings = new THREE.Mesh(wingGeo, wingMat);
  wings.position.set(0, 0, 0.15);
  group.add(wings);

  // Twin Turbofan Engines under wings
  const engineGeo = new THREE.CylinderGeometry(0.18, 0.15, 1.0, 10);
  engineGeo.rotateX(Math.PI / 2);
  const enginePort = new THREE.Mesh(engineGeo, metalMat);
  enginePort.position.set(-1.0, -0.25, 0.0);
  group.add(enginePort);

  const engineStar = new THREE.Mesh(engineGeo, metalMat);
  engineStar.position.set(1.0, -0.25, 0.0);
  group.add(engineStar);

  // Vertical Tail Stabilizer
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.lineTo(0, 1.1);
  tailShape.lineTo(0.55, 1.1);
  tailShape.lineTo(0.95, 0);
  tailShape.closePath();

  const tailGeo = new THREE.ExtrudeGeometry(tailShape, { depth: 0.07, bevelEnabled: false });
  tailGeo.rotateY(Math.PI / 2);
  const tail = new THREE.Mesh(tailGeo, metalMat);
  tail.position.set(0.035, 0.2, -1.8);
  group.add(tail);

  // Standard Aviation Navigation Wingtip Lights (Port = Red, Starboard = Green)
  const portNav = new THREE.Mesh(
    new THREE.SphereGeometry(0.1, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xef4444 })
  );
  portNav.position.set(-2.45, 0, -1.3);
  group.add(portNav);

  const starNav = new THREE.Mesh(
    new THREE.SphereGeometry(0.1, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0x22c55e })
  );
  starNav.position.set(2.45, 0, -1.3);
  group.add(starNav);

  return group;
}

export default function ThreeGlobeView({
  departure,
  arrival,
  flightPath,
  currentWaypoint,
  currentTime,
  visualMode = 'satellite',
  hideHeader = false,
  onCameraChange,
  syncCamera,
}: ThreeGlobeViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const subsolarCoordsRef = useRef<{ lat: number; lon: number }>({ lat: 0, lon: 0 });
  const [isAutoTrack, setIsAutoTrack] = useState(false);
  const isInternalCameraUpdate = useRef(false);

  // Scene references
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const aircraftMeshRef = useRef<THREE.Group | null>(null);
  const sunRayLineRef = useRef<THREE.Line | null>(null);
  const pathTubeRef = useRef<THREE.Mesh | null>(null);
  const depBeaconRef = useRef<THREE.Group | null>(null);
  const arrBeaconRef = useRef<THREE.Group | null>(null);
  const subsolarOrbRef = useRef<THREE.Mesh | null>(null);

  // Earth shader uniforms reference
  const earthUniformsRef = useRef<{
    uDayTexture: { value: THREE.Texture | null };
    uNightTexture: { value: THREE.Texture | null };
    uSunDirection: { value: THREE.Vector3 };
  }>({
    uDayTexture: { value: null },
    uNightTexture: { value: null },
    uSunDirection: { value: new THREE.Vector3(1, 0, 0) },
  });

  const atmosphereUniformsRef = useRef<{
    uSunDirection: { value: THREE.Vector3 };
  }>({
    uSunDirection: { value: new THREE.Vector3(1, 0, 0) },
  });

  // Helper: Create 3D Airport Beacon Pin + Concentric Pulsing Rings
  const createBeaconGroup = (colorHex: number): THREE.Group => {
    const group = new THREE.Group();

    // Inner ground ring
    const ringGeo1 = new THREE.RingGeometry(0.6, 1.2, 24);
    ringGeo1.rotateX(-Math.PI / 2);
    const ringMat1 = new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide });
    const ring1 = new THREE.Mesh(ringGeo1, ringMat1);
    group.add(ring1);

    // Outer radar pulsing ring
    const ringGeo2 = new THREE.RingGeometry(1.5, 2.2, 24);
    ringGeo2.rotateX(-Math.PI / 2);
    const ringMat2 = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.6,
    });
    const ring2 = new THREE.Mesh(ringGeo2, ringMat2);
    group.add(ring2);

    // Vertical beacon pin
    const pinGeo = new THREE.CylinderGeometry(0.14, 0.06, 2.4, 8);
    pinGeo.translate(0, 1.2, 0);
    const pinMat = new THREE.MeshBasicMaterial({ color: colorHex });
    const pin = new THREE.Mesh(pinGeo, pinMat);
    group.add(pin);

    // Beacon head glowing orb
    const headGeo = new THREE.SphereGeometry(0.55, 10, 10);
    headGeo.translate(0, 2.4, 0);
    const head = new THREE.Mesh(headGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
    group.add(head);

    return group;
  };

  // Setup Three.js scene once on client mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 480;

    // 1. Scene (deep OLED space black)
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x020305);
    sceneRef.current = scene;

    // 2. Camera
    const camera = new THREE.PerspectiveCamera(45, width / height, 1, 3000);
    cameraRef.current = camera;

    // 3. Renderer (Retina-sharp up to 2x DPR for crisp aviation visuals)
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // 4. OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 110;
    controls.maxDistance = 450;
    controls.rotateSpeed = 0.8;
    controls.zoomSpeed = 1.0;
    controlsRef.current = controls;

    if (onCameraChange) {
      controls.addEventListener('change', () => {
        if (!isInternalCameraUpdate.current && cameraRef.current && controlsRef.current) {
          onCameraChange({
            x: cameraRef.current.position.x,
            y: cameraRef.current.position.y,
            z: cameraRef.current.position.z,
            targetX: controlsRef.current.target.x,
            targetY: controlsRef.current.target.y,
            targetZ: controlsRef.current.target.z,
          });
        }
      });
    }

    // 5. Starfield background (800 points for crisp depth without GPU overhead)
    const starsGeo = new THREE.BufferGeometry();
    const starCount = 800;
    const starPositions = new Float32Array(starCount * 3);

    for (let i = 0; i < starCount; i++) {
      const r = 850 + Math.random() * 500;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    starsGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starsMat = new THREE.PointsMaterial({
      size: 1.2,
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.7,
    });
    const starField = new THREE.Points(starsGeo, starsMat);
    scene.add(starField);

    // 6. Earth Shader: Jumpseat-grade Cel-Shaded vs NASA Satellite Cartography
    let dayTexture: THREE.Texture;
    let nightTexture: THREE.Texture | null = null;

    if (visualMode === 'animated') {
      const animCanvas = generateAnimatedEarthCanvas(() => {
        if (dayTexture) dayTexture.needsUpdate = true;
      });
      dayTexture = new THREE.CanvasTexture(animCanvas);
      dayTexture.colorSpace = THREE.SRGBColorSpace;
      dayTexture.anisotropy = 4;
      earthUniformsRef.current.uDayTexture.value = dayTexture;
    } else {
      const textureLoader = new THREE.TextureLoader();
      dayTexture = textureLoader.load('/earth-blue-marble.jpg');
      nightTexture = textureLoader.load('/earth-night.jpg');
      dayTexture.colorSpace = THREE.SRGBColorSpace;
      nightTexture.colorSpace = THREE.SRGBColorSpace;
      dayTexture.anisotropy = 4;
      nightTexture.anisotropy = 4;
      earthUniformsRef.current.uDayTexture.value = dayTexture;
      earthUniformsRef.current.uNightTexture.value = nightTexture;
    }

    const earthFragmentShader = visualMode === 'animated' ? `
      uniform sampler2D uDayTexture;
      uniform vec3 uSunDirection;

      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vec3 n = normalize(vWorldNormal);
        vec3 s = normalize(uSunDirection);
        float sunDot = dot(n, s);

        // Smooth realistic hemispherical solar terminator
        float dayFactor = smoothstep(-0.15, 0.14, sunDot);

        vec4 mapSample = texture2D(uDayTexture, vUv);

        // Stylized cel-shaded daylight with subtle atmospheric limb lift
        float diffuse = clamp(sunDot, 0.0, 1.0);
        vec3 dayColor = mapSample.rgb * (0.42 + 0.62 * pow(diffuse, 0.85));
        vec3 nightColor = mapSample.rgb * 0.14 + vec3(0.012, 0.022, 0.042);

        // Soft twilight warmth only inside transition band
        float twilight = smoothstep(-0.14, 0.0, sunDot) * (1.0 - smoothstep(0.0, 0.14, sunDot));
        vec3 twilightTint = vec3(0.75, 0.42, 0.22) * (twilight * 0.12);

        vec3 finalColor = mix(nightColor, dayColor, dayFactor) + twilightTint;
        gl_FragColor = vec4(finalColor, 1.0);
      }
    ` : `
      uniform sampler2D uDayTexture;
      uniform sampler2D uNightTexture;
      uniform vec3 uSunDirection;

      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vec3 n = normalize(vWorldNormal);
        vec3 s = normalize(uSunDirection);
        float sunDot = dot(n, s);

        // Smooth realistic twilight terminator
        float dayFactor = smoothstep(-0.16, 0.14, sunDot);

        vec4 daySample = texture2D(uDayTexture, vUv);
        vec4 nightSample = texture2D(uNightTexture, vUv);

        // Sunlit day side: crisp balanced albedo
        float diffuse = clamp(sunDot, 0.0, 1.0);
        vec3 dayColor = daySample.rgb * (0.28 + 0.82 * pow(diffuse, 0.88));

        // Soft natural twilight band
        float twilight = smoothstep(-0.15, 0.0, sunDot) * (1.0 - smoothstep(0.0, 0.14, sunDot));
        vec3 twilightTint = vec3(0.85, 0.45, 0.18) * (twilight * 0.10);

        // Night side: subtle dark landmass + warm city lights
        vec3 nightColor = daySample.rgb * 0.055 + nightSample.rgb * 1.35;

        vec3 finalColor = mix(nightColor, dayColor, dayFactor) + twilightTint;
        gl_FragColor = vec4(finalColor, 1.0);
      }
    `;

    // Earth Custom Shader Material
    const earthMat = new THREE.ShaderMaterial({
      uniforms: {
        uDayTexture: earthUniformsRef.current.uDayTexture,
        uNightTexture: earthUniformsRef.current.uNightTexture,
        uSunDirection: earthUniformsRef.current.uSunDirection,
      },
      vertexShader: `
        varying vec3 vWorldNormal;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vWorldNormal = normalize((modelMatrix * vec4(position, 1.0)).xyz);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: earthFragmentShader,
    });

    const globeGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 48, 48);
    const globeMesh = new THREE.Mesh(globeGeo, earthMat);
    scene.add(globeMesh);

    // 7. Atmospheric Scattering Rim Glow (Sunlit-weighted Fresnel Halo)
    const atmosphereGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.018, 64, 64);
    const atmosphereMat = new THREE.ShaderMaterial({
      uniforms: {
        uSunDirection: atmosphereUniformsRef.current.uSunDirection,
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vWorldNormal;
        varying vec3 vPosition;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          vWorldNormal = normalize((modelMatrix * vec4(position, 1.0)).xyz);
          vPosition = (modelViewMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vNormal;
        varying vec3 vWorldNormal;
        varying vec3 vPosition;
        uniform vec3 uSunDirection;

        void main() {
          vec3 viewDir = normalize(-vPosition);
          float fresnel = pow(1.0 - max(0.0, dot(vNormal, viewDir)), 3.6);
          float sunFacing = smoothstep(-0.25, 0.45, dot(normalize(vWorldNormal), normalize(uSunDirection)));
          float alpha = fresnel * (0.08 + 0.52 * sunFacing);

          gl_FragColor = vec4(0.38, 0.72, 0.98, alpha);
        }
      `,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false,
    });
    const atmosphereMesh = new THREE.Mesh(atmosphereGeo, atmosphereMat);
    scene.add(atmosphereMesh);

    // 8. Airport Beacons (JFK: Amber, LHR: Emerald)
    const depBeacon = createBeaconGroup(0xf59e0b);
    scene.add(depBeacon);
    depBeaconRef.current = depBeacon;

    const arrBeacon = createBeaconGroup(0x10b981);
    scene.add(arrBeacon);
    arrBeaconRef.current = arrBeacon;

    // 9. Zenith Subsolar Indicator Orb on Earth surface
    const subsolarGeo = new THREE.SphereGeometry(1.2, 12, 12);
    const subsolarMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const subsolarOrb = new THREE.Mesh(subsolarGeo, subsolarMat);
    scene.add(subsolarOrb);
    subsolarOrbRef.current = subsolarOrb;

    // 10. 3D Modern Airliner Model
    const aircraft = createAircraftMesh();
    scene.add(aircraft);
    aircraftMeshRef.current = aircraft;

    // 11. Subtle Solar Attack Needle on Aircraft (3.5 units long, not a giant pole)
    const rayGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 3.5, 0),
    ]);
    const rayMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      linewidth: 2,
    });
    const sunRay = new THREE.Line(rayGeo, rayMat);
    scene.add(sunRay);
    sunRayLineRef.current = sunRay;

    // 12. Directional Solar Light (for aircraft shading)
    const sunLight = new THREE.DirectionalLight(0xfff7ed, 2.2);
    scene.add(sunLight);
    sunLightRef.current = sunLight;

    const ambientLight = new THREE.AmbientLight(0x334155, 0.8);
    scene.add(ambientLight);

    // 13. Animation Loop with 60 FPS 3D-to-2D Projected Geographic Labels & Airport Pills
    let animationFrameId: number;
    const projVec = new THREE.Vector3();
    const camDirVec = new THREE.Vector3();

    const projectToOverlay = (lat: number, lon: number, radiusOffset: number, w: number, h: number) => {
      const pos = latLonToVector3(lat, lon, GLOBE_RADIUS * radiusOffset);
      const normal = pos.clone().normalize();
      camDirVec.copy(camera.position).sub(pos).normalize();
      const facing = normal.dot(camDirVec);

      projVec.copy(pos).project(camera);
      const x = (projVec.x * 0.5 + 0.5) * w;
      const y = (-projVec.y * 0.5 + 0.5) * h;
      return { x, y, facing };
    };

    const animate = (time: number) => {
      animationFrameId = requestAnimationFrame(animate);

      // Throttle beacon pulsing
      const pulseScale = 1.0 + 0.18 * Math.sin(time * 0.004);
      if (depBeaconRef.current) depBeaconRef.current.children[1].scale.set(pulseScale, pulseScale, pulseScale);
      if (arrBeaconRef.current) arrBeaconRef.current.children[1].scale.set(pulseScale, pulseScale, pulseScale);

      controls.update();
      renderer.render(scene, camera);

      // Update projected 2D overlay labels at 60 FPS without React re-renders
      const overlay = overlayRef.current;
      if (overlay) {
        const w = overlay.clientWidth;
        const h = overlay.clientHeight;
        if (w > 0 && h > 0) {
          for (let i = 0; i < GLOBE_GEO_LABELS.length; i++) {
            const lbl = GLOBE_GEO_LABELS[i];
            const el = overlay.querySelector<HTMLElement>(`[data-geo-id="${lbl.id}"]`);
            if (!el) continue;
            const { x, y, facing } = projectToOverlay(lbl.lat, lbl.lon, 1.005, w, h);
            if (facing <= 0.15) {
              el.style.opacity = '0';
            } else {
              const alpha = Math.min(1, (facing - 0.15) / 0.3);
              el.style.opacity = String(alpha * (lbl.kind === 'continent' ? 0.72 : 0.48));
              el.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
            }
          }

          const depEl = overlay.querySelector<HTMLElement>('[data-marker="dep"]');
          if (depEl) {
            const { x, y, facing } = projectToOverlay(departure.latitude, departure.longitude, 1.012, w, h);
            depEl.style.opacity = facing > 0.05 ? '1' : '0';
            depEl.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          }

          const arrEl = overlay.querySelector<HTMLElement>('[data-marker="arr"]');
          if (arrEl) {
            const { x, y, facing } = projectToOverlay(arrival.latitude, arrival.longitude, 1.012, w, h);
            arrEl.style.opacity = facing > 0.05 ? '1' : '0';
            arrEl.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          }

          const sunEl = overlay.querySelector<HTMLElement>('[data-marker="sun"]');
          if (sunEl) {
            const { x, y, facing } = projectToOverlay(subsolarCoordsRef.current.lat, subsolarCoordsRef.current.lon, 1.012, w, h);
            sunEl.style.opacity = facing > 0.08 ? '1' : '0';
            sunEl.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          }
        }
      }
    };

    animationFrameId = requestAnimationFrame(animate);

    // 14. Auto-frame full route on initial mount
    const depPos = latLonToVector3(departure.latitude, departure.longitude, GLOBE_RADIUS);
    const arrPos = latLonToVector3(arrival.latitude, arrival.longitude, GLOBE_RADIUS);
    const midPos = depPos.clone().add(arrPos).multiplyScalar(0.5);
    const camPos = midPos.clone().normalize().multiplyScalar(GLOBE_RADIUS * 2.1);

    camera.position.set(camPos.x, camPos.y + 30, camPos.z);
    controls.target.set(midPos.x * 0.2, midPos.y * 0.2, midPos.z * 0.2);
    controls.update();

    // Window Resize Handler
    const handleResize = () => {
      if (!container || !renderer || !camera) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      cancelAnimationFrame(animationFrameId);
      controls.dispose();
      renderer.dispose();
      dayTexture.dispose();
      if (nightTexture) nightTexture.dispose();
      earthMat.dispose();
      atmosphereMat.dispose();
      globeGeo.dispose();
      atmosphereGeo.dispose();
      if (container && renderer.domElement) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [departure, arrival, visualMode, onCameraChange]);

  // Synchronize camera from external master state (for Live Comparison mode)
  useEffect(() => {
    if (!syncCamera || !cameraRef.current || !controlsRef.current) return;
    isInternalCameraUpdate.current = true;
    cameraRef.current.position.set(syncCamera.x, syncCamera.y, syncCamera.z);
    controlsRef.current.target.set(syncCamera.targetX, syncCamera.targetY, syncCamera.targetZ);
    controlsRef.current.update();
    const t = setTimeout(() => {
      isInternalCameraUpdate.current = false;
    }, 30);
    return () => clearTimeout(t);
  }, [syncCamera]);

  // Update Flight Path Geodesic 3D Ribbon when flight path data changes
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || flightPath.length < 2) return;

    if (pathTubeRef.current) {
      scene.remove(pathTubeRef.current);
      pathTubeRef.current.geometry.dispose();
    }

    // Build elevated 3D Catmull-Rom curve points along true Great Circle route
    const curvePoints: THREE.Vector3[] = [];

    flightPath.forEach((pt, idx) => {
      const progress = idx / (flightPath.length - 1);
      // Realistic flight altitude: subtle elevation hovering above Earth surface
      const altOffset = 1.010 + 0.020 * Math.sin(progress * Math.PI);
      const pos = latLonToVector3(pt.location.lat, pt.location.lon, GLOBE_RADIUS * altOffset);
      curvePoints.push(pos);
    });

    const curve = new THREE.CatmullRomCurve3(curvePoints);
    const tubeGeo = new THREE.TubeGeometry(curve, flightPath.length * 3, 0.18, 8, false);

    const tubeMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.92,
      wireframe: false,
    });

    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    scene.add(tubeMesh);
    pathTubeRef.current = tubeMesh;

    // Position Departure & Arrival Beacons exactly at airport coordinates
    if (depBeaconRef.current) {
      const depPos = latLonToVector3(departure.latitude, departure.longitude, GLOBE_RADIUS * 1.002);
      depBeaconRef.current.position.copy(depPos);
      depBeaconRef.current.lookAt(depPos.clone().multiplyScalar(2));
    }

    if (arrBeaconRef.current) {
      const arrPos = latLonToVector3(arrival.latitude, arrival.longitude, GLOBE_RADIUS * 1.002);
      arrBeaconRef.current.position.copy(arrPos);
      arrBeaconRef.current.lookAt(arrPos.clone().multiplyScalar(2));
    }
  }, [flightPath, departure, arrival]);

  // Update Solar Position, Sun Light, and Subsolar Zenith Point
  useEffect(() => {
    const subsolar = getSubsolarPoint(currentTime);
    subsolarCoordsRef.current = { lat: subsolar.lat, lon: subsolar.lon };
    const sunUnitPos = latLonToVector3(subsolar.lat, subsolar.lon, 1.0).normalize();

    // Update shaders
    earthUniformsRef.current.uSunDirection.value.copy(sunUnitPos);
    atmosphereUniformsRef.current.uSunDirection.value.copy(sunUnitPos);

    // Directional light position
    if (sunLightRef.current) {
      sunLightRef.current.position.copy(sunUnitPos.clone().multiplyScalar(300));
    }

    // Update Zenith Subsolar Orb position
    if (subsolarOrbRef.current) {
      const subsolarSurfacePos = latLonToVector3(subsolar.lat, subsolar.lon, GLOBE_RADIUS * 1.004);
      subsolarOrbRef.current.position.copy(subsolarSurfacePos);
    }
  }, [currentTime]);

  // Update Aircraft Position, Orientation, and Sun Vector Needle
  useEffect(() => {
    if (!aircraftMeshRef.current || !flightPath.length) return;

    const currentPt = currentWaypoint || flightPath[0];
    const currentIndex = flightPath.findIndex((p) => p === currentPt);
    const safeIndex = currentIndex >= 0 ? currentIndex : 0;
    const progress = Math.max(0, safeIndex / (flightPath.length - 1));
    const altOffset = 1.010 + 0.020 * Math.sin(progress * Math.PI);

    const currentPos = latLonToVector3(currentPt.location.lat, currentPt.location.lon, GLOBE_RADIUS * altOffset);
    aircraftMeshRef.current.position.copy(currentPos);

    // Calculate forward flight direction along Great Circle arc
    const nextPt = flightPath[Math.min(flightPath.length - 1, safeIndex + 1)];
    const nextPos = latLonToVector3(nextPt.location.lat, nextPt.location.lon, GLOBE_RADIUS * altOffset);

    // Local Up: outward radial normal from Earth center
    const upDir = currentPos.clone().normalize();

    // Raw forward vector to next waypoint
    let forwardDir = nextPos.clone().sub(currentPos);
    if (forwardDir.lengthSq() < 0.0001 && safeIndex > 0) {
      const prevPt = flightPath[safeIndex - 1];
      const prevPos = latLonToVector3(prevPt.location.lat, prevPt.location.lon, GLOBE_RADIUS * altOffset);
      forwardDir = currentPos.clone().sub(prevPos);
    }

    // Project forwardDir onto tangent plane perpendicular to upDir
    forwardDir = forwardDir.sub(upDir.clone().multiplyScalar(forwardDir.dot(upDir))).normalize();

    if (forwardDir.lengthSq() > 0.0001) {
      const rightDir = new THREE.Vector3().crossVectors(upDir, forwardDir).normalize();
      const trueUp = new THREE.Vector3().crossVectors(forwardDir, rightDir).normalize();

      const rotMatrix = new THREE.Matrix4().makeBasis(rightDir, trueUp, forwardDir);
      aircraftMeshRef.current.quaternion.setFromRotationMatrix(rotMatrix);
    }

    // Compact Solar Attack Angle Needle (only in daylight)
    if (sunRayLineRef.current && sunLightRef.current) {
      const isDaylight = currentPt.sunPosition.elevation > 0;
      if (isDaylight) {
        sunRayLineRef.current.visible = true;
        const sunDir = sunLightRef.current.position.clone().sub(currentPos).normalize();
        const sunTarget = currentPos.clone().add(sunDir.multiplyScalar(4.5));
        const positions = new Float32Array([
          currentPos.x, currentPos.y, currentPos.z,
          sunTarget.x, sunTarget.y, sunTarget.z,
        ]);
        sunRayLineRef.current.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      } else {
        sunRayLineRef.current.visible = false;
      }
    }

    // Auto-track camera smoothly follows aircraft
    if (isAutoTrack && cameraRef.current && controlsRef.current) {
      const camOffset = currentPos.clone().normalize().multiplyScalar(GLOBE_RADIUS * 1.95);
      cameraRef.current.position.lerp(camOffset, 0.08);
      controlsRef.current.target.lerp(currentPos, 0.1);
      controlsRef.current.update();
    }
  }, [currentWaypoint, flightPath, isAutoTrack]);

  // Frame full route view
  const handleResetRouteView = useCallback(() => {
    if (!cameraRef.current || !controlsRef.current || !flightPath.length) return;
    const depPos = latLonToVector3(departure.latitude, departure.longitude, GLOBE_RADIUS);
    const arrPos = latLonToVector3(arrival.latitude, arrival.longitude, GLOBE_RADIUS);
    const midPos = depPos.clone().add(arrPos).multiplyScalar(0.5);
    const camPos = midPos.clone().normalize().multiplyScalar(GLOBE_RADIUS * 2.1);

    cameraRef.current.position.set(camPos.x, camPos.y + 30, camPos.z);
    controlsRef.current.target.set(midPos.x * 0.2, midPos.y * 0.2, midPos.z * 0.2);
    controlsRef.current.update();
    setIsAutoTrack(false);
  }, [flightPath, departure, arrival]);

  return (
    <div className="cockpit-card rounded-2xl border border-white/10 relative overflow-hidden flex flex-col shadow-2xl bg-[#020305]">
      {/* 3D Viewport Header Bar */}
      {!hideHeader && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-zinc-950/85 backdrop-blur-md z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-emerald-400" />
            <span className="text-xs font-semibold tracking-wide text-white">
              Three.js Globe
            </span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-zinc-300 font-medium">
              {visualMode === 'animated' ? 'Cel-Shaded' : 'NASA Satellite'}
            </span>
          </div>

          {/* Action Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsAutoTrack(!isAutoTrack)}
              className={`px-3 py-1 rounded-full text-[11px] font-medium transition-all flex items-center gap-1.5 ${
                isAutoTrack
                  ? 'bg-emerald-500 text-black font-semibold shadow-lg shadow-emerald-500/20'
                  : 'bg-white/10 text-zinc-200 hover:bg-white/15'
              }`}
            >
              <IconPlane size={12} className={isAutoTrack ? 'text-black' : 'text-zinc-300'} />
              <span>{isAutoTrack ? 'Tracking' : 'Auto-Track'}</span>
            </button>

            <button
              type="button"
              onClick={handleResetRouteView}
              className="px-3 py-1 rounded-full text-[11px] font-medium bg-white/10 text-zinc-200 hover:bg-white/15 transition-colors"
            >
              Reset View
            </button>
          </div>
        </div>
      )}

      {/* Three.js Canvas + Projected 3D Labels Overlay */}
      <div className="relative w-full h-[360px] sm:h-[440px] lg:h-[480px] bg-[#020305]">
        <div
          ref={containerRef}
          className="w-full h-full cursor-grab active:cursor-grabbing"
        />

        {/* Projected 3D Geographic Labels & Jumpseat Airport Badges */}
        <div
          ref={overlayRef}
          className="absolute inset-0 pointer-events-none overflow-hidden select-none z-10"
        >
          {GLOBE_GEO_LABELS.map((lbl) => (
            <div
              key={lbl.id}
              data-geo-id={lbl.id}
              style={{ opacity: 0 }}
              className={`absolute top-0 left-0 whitespace-pre-line text-center leading-tight transition-opacity duration-100 ${
                lbl.kind === 'continent'
                  ? 'text-[10px] font-bold tracking-[0.22em] text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]'
                  : 'text-[9px] font-medium tracking-wide text-sky-200/80 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]'
              }`}
            >
              {lbl.text}
            </div>
          ))}

          {/* Departure Pill Badge */}
          <div
            data-marker="dep"
            style={{ opacity: 0 }}
            className="absolute top-0 left-0 w-8 h-8 rounded-full bg-amber-500 border-2 border-white shadow-[0_2px_10px_rgba(0,0,0,0.65)] flex items-center justify-center text-[10px] font-extrabold text-white tracking-tight"
          >
            {departure.iata}
          </div>

          {/* Arrival Pill Badge */}
          <div
            data-marker="arr"
            style={{ opacity: 0 }}
            className="absolute top-0 left-0 w-8 h-8 rounded-full bg-emerald-500 border-2 border-white shadow-[0_2px_10px_rgba(0,0,0,0.65)] flex items-center justify-center text-[10px] font-extrabold text-white tracking-tight"
          >
            {arrival.iata}
          </div>

          {/* Subsolar Zenith Badge */}
          <div
            data-marker="sun"
            style={{ opacity: 0 }}
            className="absolute top-0 left-0 px-1.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/60 backdrop-blur-sm text-[8px] font-semibold tracking-wider text-amber-200 uppercase"
          >
            Zenith
          </div>
        </div>
      </div>

      {/* Floating Minimalist Route Pill */}
      <div className="absolute bottom-3 left-3 z-20 pointer-events-none flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/65 backdrop-blur-md border border-white/10 text-[11px] shadow-lg">
        <span className="w-2 h-2 rounded-full bg-amber-500" />
        <span className="text-white font-semibold">{departure.iata}</span>
        <span className="text-zinc-500">to</span>
        <span className="w-2 h-2 rounded-full bg-emerald-500" />
        <span className="text-white font-semibold">{arrival.iata}</span>
      </div>

      <div className="absolute bottom-3 right-3 z-20 pointer-events-none">
        <div className="px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/10 text-[10px] text-zinc-400">
          Drag to orbit · Scroll to zoom
        </div>
      </div>
    </div>
  );
}
