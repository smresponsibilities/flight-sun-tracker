'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { Airport, FlightPathPoint } from '@/lib/flightCalculator';
import { getSubsolarPoint } from '@/lib/solarTerminator';
import { generateAnimatedEarthCanvas } from '@/lib/data/animatedEarthTexture';
import { GLOBE_GEO_LABELS } from '@/lib/globeLabels';
import { IconPlane } from './AviationIcons';

interface CameraSyncState {
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

interface NativeWebGLGlobeViewProps {
  departure: Airport;
  arrival: Airport;
  flightPath: FlightPathPoint[];
  currentWaypoint: FlightPathPoint | null;
  currentTime: Date;
  visualMode?: 'animated' | 'satellite';
  hideHeader?: boolean;
  onCameraChange?: (pos: CameraSyncState) => void;
  syncCamera?: CameraSyncState | null;
}

const GLOBE_RADIUS = 100;

function latLonToVec3(lat: number, lon: number, radius: number): [number, number, number] {
  const phiRad = (90 - lat) * (Math.PI / 180);
  const thetaRad = (lon + 180) * (Math.PI / 180);
  const x = -radius * Math.sin(phiRad) * Math.cos(thetaRad);
  const y = radius * Math.cos(phiRad);
  const z = radius * Math.sin(phiRad) * Math.sin(thetaRad);
  return [x, y, z];
}

type Mat4 = Float32Array;

function mat4_create(): Mat4 {
  const out = new Float32Array(16);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

function mat4_perspective(out: Mat4, fovyRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1.0 / Math.tan(fovyRad / 2);
  const nf = 1 / (near - far);
  out[0] = f / aspect;
  out[1] = 0;
  out[2] = 0;
  out[3] = 0;
  out[4] = 0;
  out[5] = f;
  out[6] = 0;
  out[7] = 0;
  out[8] = 0;
  out[9] = 0;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[12] = 0;
  out[13] = 0;
  out[14] = 2 * far * near * nf;
  out[15] = 0;
  return out;
}

function mat4_lookAt(out: Mat4, eye: [number, number, number], center: [number, number, number], up: [number, number, number]): Mat4 {
  let z0 = eye[0] - center[0];
  let z1 = eye[1] - center[1];
  let z2 = eye[2] - center[2];
  let len = Math.hypot(z0, z1, z2);
  if (len === 0) {
    z0 = 0; z1 = 0; z2 = 1;
  } else {
    z0 /= len; z1 /= len; z2 /= len;
  }

  let x0 = up[1] * z2 - up[2] * z1;
  let x1 = up[2] * z0 - up[0] * z2;
  let x2 = up[0] * z1 - up[1] * z0;
  len = Math.hypot(x0, x1, x2);
  if (len === 0) {
    x0 = 1; x1 = 0; x2 = 0;
  } else {
    x0 /= len; x1 /= len; x2 /= len;
  }

  const y0 = z1 * x2 - z2 * x1;
  const y1 = z2 * x0 - z0 * x2;
  const y2 = z0 * x1 - z1 * x0;

  out[0] = x0; out[1] = y0; out[2] = z0; out[3] = 0;
  out[4] = x1; out[5] = y1; out[6] = z1; out[7] = 0;
  out[8] = x2; out[9] = y2; out[10] = z2; out[11] = 0;
  out[12] = -(x0 * eye[0] + x1 * eye[1] + x2 * eye[2]);
  out[13] = -(y0 * eye[0] + y1 * eye[1] + y2 * eye[2]);
  out[14] = -(z0 * eye[0] + z1 * eye[1] + z2 * eye[2]);
  out[15] = 1;
  return out;
}

function mat4_multiply(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  let b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3];
  out[0] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[4]; b1 = b[5]; b2 = b[6]; b3 = b[7];
  out[4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[5] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[6] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[7] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[8]; b1 = b[9]; b2 = b[10]; b3 = b[11];
  out[8] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[9] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[10] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[11] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[12]; b1 = b[13]; b2 = b[14]; b3 = b[15];
  out[12] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[13] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[14] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[15] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
  return out;
}

function projectPoint(
  mvp: Mat4,
  pt: [number, number, number],
  width: number,
  height: number
): { x: number; y: number } {
  const cx = mvp[0] * pt[0] + mvp[4] * pt[1] + mvp[8] * pt[2] + mvp[12];
  const cy = mvp[1] * pt[0] + mvp[5] * pt[1] + mvp[9] * pt[2] + mvp[13];
  const cw = mvp[3] * pt[0] + mvp[7] * pt[1] + mvp[11] * pt[2] + mvp[15];
  const invW = cw !== 0 ? 1 / cw : 1;
  return {
    x: (cx * invW * 0.5 + 0.5) * width,
    y: (-cy * invW * 0.5 + 0.5) * height,
  };
}

function createSphereGeometry(radius: number, latBands: number, lonBands: number) {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let lat = 0; lat <= latBands; lat++) {
    const theta = (lat * Math.PI) / latBands;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);

    for (let lon = 0; lon <= lonBands; lon++) {
      const phi = (lon * 2 * Math.PI) / lonBands;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      const x = -sinTheta * cosPhi;
      const y = cosTheta;
      const z = sinTheta * sinPhi;
      const u = 1 - lon / lonBands;
      const v = 1 - lat / latBands;

      normals.push(x, y, z);
      uvs.push(u, v);
      positions.push(radius * x, radius * y, radius * z);
    }
  }

  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < lonBands; lon++) {
      const first = lat * (lonBands + 1) + lon;
      const second = first + lonBands + 1;
      indices.push(first, second, first + 1);
      indices.push(second, second + 1, first + 1);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

function createShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error('Shader compilation error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl: WebGLRenderingContext, vsSource: string, fsSource: string): WebGLProgram | null {
  const vs = createShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = createShader(gl, gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) return null;

  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);

  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error('Program link error:', gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export default function NativeWebGLGlobeView({
  departure,
  arrival,
  flightPath,
  currentWaypoint,
  currentTime,
  visualMode = 'animated',
  hideHeader = false,
  onCameraChange,
  syncCamera,
}: NativeWebGLGlobeViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [isAutoTrack, setIsAutoTrack] = useState(false);

  const cameraState = useRef({
    yaw: 0.8,
    pitch: 0.35,
    distance: 220,
    target: [0, 0, 0] as [number, number, number],
  });

  const isDragging = useRef(false);
  const lastMousePos = useRef({ x: 0, y: 0 });

  const glRef = useRef<WebGLRenderingContext | null>(null);
  const animFrameRef = useRef<number>(0);

  // Store latest dynamic props in refs so WebGL scene doesn't rebuild on every scrubber tick
  const currentWaypointRef = useRef(currentWaypoint);
  const currentTimeRef = useRef(currentTime);
  currentWaypointRef.current = currentWaypoint;
  currentTimeRef.current = currentTime;

  // Initialize WebGL Scene
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) {
      console.error('Native WebGL not supported');
      return;
    }
    glRef.current = gl;

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    const earthVS = `
      attribute vec3 aPosition;
      attribute vec3 aNormal;
      attribute vec2 aUv;

      uniform mat4 uMVP;
      uniform mat4 uModel;

      varying vec3 vNormal;
      varying vec2 vUv;

      void main() {
        vUv = aUv;
        vNormal = normalize((uModel * vec4(aNormal, 0.0)).xyz);
        gl_Position = uMVP * vec4(aPosition, 1.0);
      }
    `;

    const satFS = `
      precision mediump float;
      uniform sampler2D uDayTexture;
      uniform sampler2D uNightTexture;
      uniform vec3 uSunDirection;

      varying vec3 vNormal;
      varying vec2 vUv;

      void main() {
        vec3 n = normalize(vNormal);
        vec3 s = normalize(uSunDirection);
        float sunDot = dot(n, s);

        float dayFactor = smoothstep(-0.16, 0.14, sunDot);

        vec4 daySample = texture2D(uDayTexture, vUv);
        vec4 nightSample = texture2D(uNightTexture, vUv);

        float diffuse = clamp(sunDot, 0.0, 1.0);
        vec3 dayColor = daySample.rgb * (0.28 + 0.82 * pow(diffuse, 0.88));

        float twilight = smoothstep(-0.15, 0.0, sunDot) * (1.0 - smoothstep(0.0, 0.14, sunDot));
        vec3 twilightTint = vec3(0.85, 0.45, 0.18) * (twilight * 0.10);

        vec3 nightColor = daySample.rgb * 0.055 + nightSample.rgb * 1.35;
        vec3 finalColor = mix(nightColor, dayColor, dayFactor) + twilightTint;

        gl_FragColor = vec4(finalColor, 1.0);
      }
    `;

    const animFS = `
      precision mediump float;
      uniform sampler2D uDayTexture;
      uniform vec3 uSunDirection;

      varying vec3 vNormal;
      varying vec2 vUv;

      void main() {
        vec3 n = normalize(vNormal);
        vec3 s = normalize(uSunDirection);
        float sunDot = dot(n, s);

        float dayFactor = smoothstep(-0.15, 0.14, sunDot);

        vec4 mapSample = texture2D(uDayTexture, vUv);

        float diffuse = clamp(sunDot, 0.0, 1.0);
        vec3 dayColor = mapSample.rgb * (0.42 + 0.62 * pow(diffuse, 0.85));
        vec3 nightColor = mapSample.rgb * 0.14 + vec3(0.012, 0.022, 0.042);

        float twilight = smoothstep(-0.14, 0.0, sunDot) * (1.0 - smoothstep(0.0, 0.14, sunDot));
        vec3 twilightTint = vec3(0.75, 0.42, 0.22) * (twilight * 0.12);

        vec3 finalColor = mix(nightColor, dayColor, dayFactor) + twilightTint;
        gl_FragColor = vec4(finalColor, 1.0);
      }
    `;

    const atmoVS = `
      attribute vec3 aPosition;
      attribute vec3 aNormal;
      uniform mat4 uMVP;
      uniform mat4 uModel;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 worldPos = uModel * vec4(aPosition, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize((uModel * vec4(aNormal, 0.0)).xyz);
        gl_Position = uMVP * vec4(aPosition, 1.0);
      }
    `;

    const atmoFS = `
      precision mediump float;
      uniform vec3 uCameraPos;
      uniform vec3 uSunDirection;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 viewDir = normalize(uCameraPos - vWorldPos);
        vec3 n = normalize(vWorldNormal);
        float fresnel = pow(1.0 - max(0.0, dot(n, viewDir)), 3.6);
        float sunFacing = smoothstep(-0.25, 0.45, dot(n, normalize(uSunDirection)));
        float alpha = fresnel * (0.08 + 0.52 * sunFacing);
        gl_FragColor = vec4(0.38, 0.72, 0.98, alpha);
      }
    `;

    const earthProg = createProgram(gl, earthVS, visualMode === 'animated' ? animFS : satFS);
    const atmoProg = createProgram(gl, atmoVS, atmoFS);
    if (!earthProg || !atmoProg) return;

    const colorVS = `
      attribute vec3 aPosition;
      uniform mat4 uMVP;
      void main() {
        gl_Position = uMVP * vec4(aPosition, 1.0);
        gl_PointSize = 6.0;
      }
    `;
    const colorFS = `
      precision mediump float;
      uniform vec4 uColor;
      void main() {
        gl_FragColor = uColor;
      }
    `;
    const colorProg = createProgram(gl, colorVS, colorFS);
    if (!colorProg) return;

    // Sphere & Atmosphere Geometry
    const sphereGeo = createSphereGeometry(GLOBE_RADIUS, 64, 64);
    const atmoGeo = createSphereGeometry(GLOBE_RADIUS * 1.018, 64, 64);

    const posBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, sphereGeo.positions, gl.STATIC_DRAW);

    const normBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, sphereGeo.normals, gl.STATIC_DRAW);

    const uvBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, sphereGeo.uvs, gl.STATIC_DRAW);

    const indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sphereGeo.indices, gl.STATIC_DRAW);

    const atmoPosBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, atmoPosBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, atmoGeo.positions, gl.STATIC_DRAW);

    const atmoNormBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, atmoNormBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, atmoGeo.normals, gl.STATIC_DRAW);

    const atmoIndexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, atmoIndexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, atmoGeo.indices, gl.STATIC_DRAW);

    // Load Textures
    const dayTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, dayTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    let nightTex: WebGLTexture | null = null;

    if (visualMode === 'animated') {
      const uploadAnimCanvas = (c: HTMLCanvasElement) => {
        if (!glRef.current) return;
        gl.bindTexture(gl.TEXTURE_2D, dayTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      };
      const animCanvas = generateAnimatedEarthCanvas(() => uploadAnimCanvas(animCanvas));
      uploadAnimCanvas(animCanvas);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([10, 20, 40, 255]));

      const dayImg = new Image();
      dayImg.src = '/earth-blue-marble.jpg';
      dayImg.onload = () => {
        if (!glRef.current) return;
        gl.bindTexture(gl.TEXTURE_2D, dayTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, dayImg);
      };

      nightTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, nightTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

      const nightImg = new Image();
      nightImg.src = '/earth-night.jpg';
      nightImg.onload = () => {
        if (!glRef.current || !nightTex) return;
        gl.bindTexture(gl.TEXTURE_2D, nightTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, nightImg);
      };
    }

    // Geodesic Flight Arc Buffer
    const arcBuffer = gl.createBuffer();
    const arcPoints: number[] = [];
    flightPath.forEach((pt, idx) => {
      const progress = idx / Math.max(1, flightPath.length - 1);
      const altOffset = 1.010 + 0.020 * Math.sin(progress * Math.PI);
      const [x, y, z] = latLonToVec3(pt.location.lat, pt.location.lon, GLOBE_RADIUS * altOffset);
      arcPoints.push(x, y, z);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, arcBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arcPoints), gl.STATIC_DRAW);

    const planeBuffer = gl.createBuffer();

    // Initial camera framing
    const depPos = latLonToVec3(departure.latitude, departure.longitude, GLOBE_RADIUS);
    const arrPos = latLonToVec3(arrival.latitude, arrival.longitude, GLOBE_RADIUS);
    const midX = (depPos[0] + arrPos[0]) * 0.5;
    const midY = (depPos[1] + arrPos[1]) * 0.5;
    const midZ = (depPos[2] + arrPos[2]) * 0.5;
    cameraState.current.target = [midX * 0.2, midY * 0.2, midZ * 0.2];
    cameraState.current.yaw = Math.atan2(midX, midZ);
    cameraState.current.pitch = 0.42;

    const projMat = mat4_create();
    const viewMat = mat4_create();
    const mvpMat = mat4_create();
    const modelMat = mat4_create();

    const render = () => {
      if (!canvas || !gl) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = canvas.clientWidth || 800;
      const cssH = canvas.clientHeight || 480;
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
      gl.clearColor(0.008, 0.012, 0.02, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      const yaw = cameraState.current.yaw;
      const pitch = Math.max(-1.45, Math.min(1.45, cameraState.current.pitch));
      const dist = cameraState.current.distance;

      const eyeX = dist * Math.cos(pitch) * Math.sin(yaw);
      const eyeY = dist * Math.sin(pitch);
      const eyeZ = dist * Math.cos(pitch) * Math.cos(yaw);
      const eye: [number, number, number] = [eyeX, eyeY, eyeZ];

      mat4_perspective(projMat, (45 * Math.PI) / 180, gl.canvas.width / gl.canvas.height, 1, 3000);
      mat4_lookAt(viewMat, eye, cameraState.current.target, [0, 1, 0]);
      mat4_multiply(mvpMat, projMat, viewMat);

      const activeTime = currentTimeRef.current;
      const subsolar = getSubsolarPoint(activeTime);
      const [sunX, sunY, sunZ] = latLonToVec3(subsolar.lat, subsolar.lon, 1.0);
      const sunLen = Math.hypot(sunX, sunY, sunZ) || 1;
      const sunDir: [number, number, number] = [sunX / sunLen, sunY / sunLen, sunZ / sunLen];

      // 1. Draw Earth Sphere
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.useProgram(earthProg);

      const aPosLoc = gl.getAttribLocation(earthProg, 'aPosition');
      const aNormLoc = gl.getAttribLocation(earthProg, 'aNormal');
      const aUvLoc = gl.getAttribLocation(earthProg, 'aUv');
      const uMVPLoc = gl.getUniformLocation(earthProg, 'uMVP');
      const uModelLoc = gl.getUniformLocation(earthProg, 'uModel');
      const uSunDirLoc = gl.getUniformLocation(earthProg, 'uSunDirection');
      const uDayTexLoc = gl.getUniformLocation(earthProg, 'uDayTexture');
      const uNightTexLoc = gl.getUniformLocation(earthProg, 'uNightTexture');

      gl.enableVertexAttribArray(aPosLoc);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
      gl.vertexAttribPointer(aPosLoc, 3, gl.FLOAT, false, 0, 0);

      gl.enableVertexAttribArray(aNormLoc);
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuffer);
      gl.vertexAttribPointer(aNormLoc, 3, gl.FLOAT, false, 0, 0);

      gl.enableVertexAttribArray(aUvLoc);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
      gl.vertexAttribPointer(aUvLoc, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);

      gl.uniformMatrix4fv(uMVPLoc, false, mvpMat);
      gl.uniformMatrix4fv(uModelLoc, false, modelMat);
      gl.uniform3f(uSunDirLoc, sunDir[0], sunDir[1], sunDir[2]);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, dayTex);
      gl.uniform1i(uDayTexLoc, 0);

      if (visualMode === 'satellite' && nightTex) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, nightTex);
        gl.uniform1i(uNightTexLoc, 1);
      }

      gl.drawElements(gl.TRIANGLES, sphereGeo.indices.length, gl.UNSIGNED_SHORT, 0);

      // 2. Draw Sunlit-Weighted Atmospheric Fresnel Halo
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      gl.useProgram(atmoProg);

      const atPosLoc = gl.getAttribLocation(atmoProg, 'aPosition');
      const atNormLoc = gl.getAttribLocation(atmoProg, 'aNormal');
      gl.enableVertexAttribArray(atPosLoc);
      gl.bindBuffer(gl.ARRAY_BUFFER, atmoPosBuffer);
      gl.vertexAttribPointer(atPosLoc, 3, gl.FLOAT, false, 0, 0);

      gl.enableVertexAttribArray(atNormLoc);
      gl.bindBuffer(gl.ARRAY_BUFFER, atmoNormBuffer);
      gl.vertexAttribPointer(atNormLoc, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, atmoIndexBuffer);
      gl.uniformMatrix4fv(gl.getUniformLocation(atmoProg, 'uMVP'), false, mvpMat);
      gl.uniformMatrix4fv(gl.getUniformLocation(atmoProg, 'uModel'), false, modelMat);
      gl.uniform3f(gl.getUniformLocation(atmoProg, 'uCameraPos'), eye[0], eye[1], eye[2]);
      gl.uniform3f(gl.getUniformLocation(atmoProg, 'uSunDirection'), sunDir[0], sunDir[1], sunDir[2]);

      gl.drawElements(gl.TRIANGLES, atmoGeo.indices.length, gl.UNSIGNED_SHORT, 0);
      gl.depthMask(true);
      gl.disable(gl.BLEND);

      // 3. Draw Sleek White Great Circle Flight Arc + 3D Delta Airliner
      if (arcPoints.length >= 6) {
        gl.useProgram(colorProg);
        const cPosLoc = gl.getAttribLocation(colorProg, 'aPosition');
        const cMVPLoc = gl.getUniformLocation(colorProg, 'uMVP');
        const cColorLoc = gl.getUniformLocation(colorProg, 'uColor');

        gl.uniformMatrix4fv(cMVPLoc, false, mvpMat);
        gl.uniform4f(cColorLoc, 0.97, 0.98, 0.99, 0.92);

        gl.enableVertexAttribArray(cPosLoc);
        gl.bindBuffer(gl.ARRAY_BUFFER, arcBuffer);
        gl.vertexAttribPointer(cPosLoc, 3, gl.FLOAT, false, 0, 0);
        gl.lineWidth(2.0);
        gl.drawArrays(gl.LINE_STRIP, 0, arcPoints.length / 3);

        // 4. Low-Poly 3D Delta Supersonic Airliner oriented along Great Circle tangent
        const currentPt = currentWaypointRef.current || flightPath[0];
        if (currentPt) {
          const idx = Math.max(0, flightPath.findIndex((p) => p === currentPt));
          const progress = idx / Math.max(1, flightPath.length - 1);
          const altOffset = 1.012 + 0.020 * Math.sin(progress * Math.PI);
          const pos = latLonToVec3(currentPt.location.lat, currentPt.location.lon, GLOBE_RADIUS * altOffset);

          const nextPt = flightPath[Math.min(flightPath.length - 1, idx + 1)];
          const nextPos = latLonToVec3(nextPt.location.lat, nextPt.location.lon, GLOBE_RADIUS * altOffset);

          const upLen = Math.hypot(pos[0], pos[1], pos[2]) || 1;
          const up: [number, number, number] = [pos[0] / upLen, pos[1] / upLen, pos[2] / upLen];

          let fx = nextPos[0] - pos[0];
          let fy = nextPos[1] - pos[1];
          let fz = nextPos[2] - pos[2];
          if (Math.hypot(fx, fy, fz) < 0.001 && idx > 0) {
            const prevPt = flightPath[idx - 1];
            const prevPos = latLonToVec3(prevPt.location.lat, prevPt.location.lon, GLOBE_RADIUS * altOffset);
            fx = pos[0] - prevPos[0];
            fy = pos[1] - prevPos[1];
            fz = pos[2] - prevPos[2];
          }
          const fDotUp = fx * up[0] + fy * up[1] + fz * up[2];
          fx -= up[0] * fDotUp;
          fy -= up[1] * fDotUp;
          fz -= up[2] * fDotUp;
          const fLen = Math.hypot(fx, fy, fz) || 1;
          const fwd: [number, number, number] = [fx / fLen, fy / fLen, fz / fLen];

          // right = fwd x up
          const rx = fwd[1] * up[2] - fwd[2] * up[1];
          const ry = fwd[2] * up[0] - fwd[0] * up[2];
          const rz = fwd[0] * up[1] - fwd[1] * up[0];
          const rLen = Math.hypot(rx, ry, rz) || 1;
          const right: [number, number, number] = [rx / rLen, ry / rLen, rz / rLen];

          const ptLocal = (r: number, u: number, f: number): [number, number, number] => [
            pos[0] + right[0] * r + up[0] * u + fwd[0] * f,
            pos[1] + right[1] * r + up[1] * u + fwd[1] * f,
            pos[2] + right[2] * r + up[2] * u + fwd[2] * f,
          ];

          const nose = ptLocal(0, 0.2, 2.8);
          const tailC = ptLocal(0, 0.2, -1.8);
          const wingL = ptLocal(-2.4, 0.0, -1.6);
          const wingR = ptLocal(2.4, 0.0, -1.6);
          const finTop = ptLocal(0, 1.3, -1.9);
          const finBase = ptLocal(0, 0.2, -0.6);

          const planeVerts = new Float32Array([
            ...nose, ...wingL, ...tailC,
            ...nose, ...tailC, ...wingR,
            ...finBase, ...tailC, ...finTop,
          ]);

          gl.bindBuffer(gl.ARRAY_BUFFER, planeBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, planeVerts, gl.DYNAMIC_DRAW);
          gl.vertexAttribPointer(cPosLoc, 3, gl.FLOAT, false, 0, 0);
          gl.uniform4f(cColorLoc, 1.0, 1.0, 1.0, 1.0);
          gl.drawArrays(gl.TRIANGLES, 0, 9);
        }
      }

      // 5. Project 3D Geographic Labels & Circular Airport Badges onto Overlay
      const overlay = overlayRef.current;
      if (overlay) {
        const ow = overlay.clientWidth;
        const oh = overlay.clientHeight;
        if (ow > 0 && oh > 0) {
          const calcFacing = (pt: [number, number, number]) => {
            const pLen = Math.hypot(pt[0], pt[1], pt[2]) || 1;
            const nx = pt[0] / pLen, ny = pt[1] / pLen, nz = pt[2] / pLen;
            const cx = eye[0] - pt[0], cy = eye[1] - pt[1], cz = eye[2] - pt[2];
            const cLen = Math.hypot(cx, cy, cz) || 1;
            return (nx * cx + ny * cy + nz * cz) / cLen;
          };

          for (let i = 0; i < GLOBE_GEO_LABELS.length; i++) {
            const lbl = GLOBE_GEO_LABELS[i];
            const el = overlay.querySelector<HTMLElement>(`[data-geo-id="${lbl.id}"]`);
            if (!el) continue;
            const pt = latLonToVec3(lbl.lat, lbl.lon, GLOBE_RADIUS * 1.005);
            const facing = calcFacing(pt);
            if (facing <= 0.15) {
              el.style.opacity = '0';
            } else {
              const { x, y } = projectPoint(mvpMat, pt, ow, oh);
              const alpha = Math.min(1, (facing - 0.15) / 0.3);
              el.style.opacity = String(alpha * (lbl.kind === 'continent' ? 0.72 : 0.48));
              el.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
            }
          }

          const depPt = latLonToVec3(departure.latitude, departure.longitude, GLOBE_RADIUS * 1.012);
          const depEl = overlay.querySelector<HTMLElement>('[data-marker="dep"]');
          if (depEl) {
            const facing = calcFacing(depPt);
            const { x, y } = projectPoint(mvpMat, depPt, ow, oh);
            depEl.style.opacity = facing > 0.05 ? '1' : '0';
            depEl.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          }

          const arrPt = latLonToVec3(arrival.latitude, arrival.longitude, GLOBE_RADIUS * 1.012);
          const arrEl = overlay.querySelector<HTMLElement>('[data-marker="arr"]');
          if (arrEl) {
            const facing = calcFacing(arrPt);
            const { x, y } = projectPoint(mvpMat, arrPt, ow, oh);
            arrEl.style.opacity = facing > 0.05 ? '1' : '0';
            arrEl.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          }

          const sunPt = latLonToVec3(subsolar.lat, subsolar.lon, GLOBE_RADIUS * 1.012);
          const sunEl = overlay.querySelector<HTMLElement>('[data-marker="sun"]');
          if (sunEl) {
            const facing = calcFacing(sunPt);
            const { x, y } = projectPoint(mvpMat, sunPt, ow, oh);
            sunEl.style.opacity = facing > 0.08 ? '1' : '0';
            sunEl.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          }
        }
      }

      animFrameRef.current = requestAnimationFrame(render);
    };

    animFrameRef.current = requestAnimationFrame(render);

    const handleMouseDown = (e: MouseEvent) => {
      isDragging.current = true;
      lastMousePos.current = { x: e.clientX, y: e.clientY };
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging.current) return;
      const dx = e.clientX - lastMousePos.current.x;
      const dy = e.clientY - lastMousePos.current.y;
      lastMousePos.current = { x: e.clientX, y: e.clientY };

      cameraState.current.yaw += dx * 0.007;
      cameraState.current.pitch += dy * 0.007;

      if (onCameraChange) {
        const yaw = cameraState.current.yaw;
        const pitch = cameraState.current.pitch;
        const dist = cameraState.current.distance;
        onCameraChange({
          x: dist * Math.cos(pitch) * Math.sin(yaw),
          y: dist * Math.sin(pitch),
          z: dist * Math.cos(pitch) * Math.cos(yaw),
          targetX: cameraState.current.target[0],
          targetY: cameraState.current.target[1],
          targetZ: cameraState.current.target[2],
        });
      }
    };

    const handleMouseUp = () => {
      isDragging.current = false;
    };

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      cameraState.current.distance = Math.max(110, Math.min(450, cameraState.current.distance + e.deltaY * 0.15));

      if (onCameraChange) {
        const yaw = cameraState.current.yaw;
        const pitch = cameraState.current.pitch;
        const dist = cameraState.current.distance;
        onCameraChange({
          x: dist * Math.cos(pitch) * Math.sin(yaw),
          y: dist * Math.sin(pitch),
          z: dist * Math.cos(pitch) * Math.cos(yaw),
          targetX: cameraState.current.target[0],
          targetY: cameraState.current.target[1],
          targetZ: cameraState.current.target[2],
        });
      }
    };

    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      cancelAnimationFrame(animFrameRef.current);
      canvas.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      canvas.removeEventListener('wheel', handleWheel);

      gl.deleteBuffer(posBuffer);
      gl.deleteBuffer(normBuffer);
      gl.deleteBuffer(uvBuffer);
      gl.deleteBuffer(indexBuffer);
      gl.deleteBuffer(atmoPosBuffer);
      gl.deleteBuffer(atmoNormBuffer);
      gl.deleteBuffer(atmoIndexBuffer);
      gl.deleteBuffer(arcBuffer);
      gl.deleteBuffer(planeBuffer);
      gl.deleteTexture(dayTex);
      if (nightTex) gl.deleteTexture(nightTex);
      gl.deleteProgram(earthProg);
      gl.deleteProgram(atmoProg);
      gl.deleteProgram(colorProg);
    };
  }, [departure, arrival, flightPath, visualMode, onCameraChange]);

  useEffect(() => {
    if (!syncCamera) return;
    const dist = Math.hypot(syncCamera.x, syncCamera.y, syncCamera.z);
    if (dist > 10) {
      cameraState.current.distance = dist;
      cameraState.current.pitch = Math.asin(Math.max(-1, Math.min(1, syncCamera.y / dist)));
      cameraState.current.yaw = Math.atan2(syncCamera.x, syncCamera.z);
      cameraState.current.target = [syncCamera.targetX, syncCamera.targetY, syncCamera.targetZ];
    }
  }, [syncCamera]);

  const handleResetRoute = useCallback(() => {
    const depPos = latLonToVec3(departure.latitude, departure.longitude, GLOBE_RADIUS);
    const arrPos = latLonToVec3(arrival.latitude, arrival.longitude, GLOBE_RADIUS);
    const midX = (depPos[0] + arrPos[0]) * 0.5;
    const midY = (depPos[1] + arrPos[1]) * 0.5;
    const midZ = (depPos[2] + arrPos[2]) * 0.5;

    cameraState.current.target = [midX * 0.2, midY * 0.2, midZ * 0.2];
    cameraState.current.distance = GLOBE_RADIUS * 2.1;
    cameraState.current.yaw = Math.atan2(midX, midZ);
    cameraState.current.pitch = 0.42;
    setIsAutoTrack(false);
  }, [departure, arrival]);

  return (
    <div className="cockpit-card rounded-2xl border border-white/10 relative overflow-hidden flex flex-col shadow-2xl bg-[#020305]">
      {!hideHeader && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-zinc-950/85 backdrop-blur-md z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-sky-400" />
            <span className="text-xs font-semibold tracking-wide text-white">
              Native WebGL Globe
            </span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-zinc-300 font-medium">
              {visualMode === 'animated' ? 'Cel-Shaded' : 'NASA Satellite'}
            </span>
          </div>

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
              onClick={handleResetRoute}
              className="px-3 py-1 rounded-full text-[11px] font-medium bg-white/10 text-zinc-200 hover:bg-white/15 transition-colors"
            >
              Reset View
            </button>
          </div>
        </div>
      )}

      {/* WebGL Canvas + Projected 3D Labels Overlay */}
      <div className="relative w-full h-[360px] sm:h-[440px] lg:h-[480px] bg-[#020305]">
        <canvas
          ref={canvasRef}
          className="w-full h-full block cursor-grab active:cursor-grabbing"
        />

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

          <div
            data-marker="dep"
            style={{ opacity: 0 }}
            className="absolute top-0 left-0 w-8 h-8 rounded-full bg-amber-500 border-2 border-white shadow-[0_2px_10px_rgba(0,0,0,0.65)] flex items-center justify-center text-[10px] font-extrabold text-white tracking-tight"
          >
            {departure.iata}
          </div>

          <div
            data-marker="arr"
            style={{ opacity: 0 }}
            className="absolute top-0 left-0 w-8 h-8 rounded-full bg-emerald-500 border-2 border-white shadow-[0_2px_10px_rgba(0,0,0,0.65)] flex items-center justify-center text-[10px] font-extrabold text-white tracking-tight"
          >
            {arrival.iata}
          </div>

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
          Direct GL · Drag to orbit
        </div>
      </div>
    </div>
  );
}
