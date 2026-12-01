import * as THREE from 'three';
import type { BuiltModelStats } from './types';

function colorDistSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

export async function buildVolumetricReliefModelFromImage(
  dataUrl: string,
  modelName: string
): Promise<{
  group: THREE.Group;
  stats: BuiltModelStats;
  photoTexture: THREE.CanvasTexture;
}> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode uploaded reference image.'));
    el.src = dataUrl;
  });

  const natW = Math.max(16, img.naturalWidth || 512);
  const natH = Math.max(16, img.naturalHeight || 512);
  const aspect = natW / natH;

  // High-res CanvasTexture for GLB embedded albedo
  const texMax = 1024;
  const texScale = Math.min(1, texMax / Math.max(natW, natH));
  const texW = Math.max(64, Math.round(natW * texScale));
  const texH = Math.max(64, Math.round(natH * texScale));
  const texCanvas = document.createElement('canvas');
  texCanvas.width = texW;
  texCanvas.height = texH;
  const texCtx = texCanvas.getContext('2d');
  if (!texCtx) {
    throw new Error('Could not acquire 2D canvas context for 3D texture.');
  }
  texCtx.drawImage(img, 0, 0, texW, texH);

  const photoTexture = new THREE.CanvasTexture(texCanvas);
  photoTexture.colorSpace = THREE.SRGBColorSpace;
  photoTexture.wrapS = THREE.ClampToEdgeWrapping;
  photoTexture.wrapT = THREE.ClampToEdgeWrapping;
  photoTexture.needsUpdate = true;

  // Sample depth/silhouette grid
  const maxGrid = 72;
  const gw = aspect >= 1 ? maxGrid : Math.max(24, Math.round(maxGrid * aspect));
  const gh = aspect >= 1 ? Math.max(24, Math.round(maxGrid / aspect)) : maxGrid;

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = gw;
  sampleCanvas.height = gh;
  const sCtx = sampleCanvas.getContext('2d');
  if (!sCtx) {
    throw new Error('Could not acquire 2D canvas context for geometry sampling.');
  }
  sCtx.drawImage(img, 0, 0, gw, gh);
  const px = sCtx.getImageData(0, 0, gw, gh).data;

  // Estimate background color from outer border pixels
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgAlphaLowCount = 0;
  let borderSamples = 0;

  for (let x = 0; x < gw; x += 1) {
    for (const y of [0, gh - 1]) {
      const idx = (y * gw + x) * 4;
      if (px[idx + 3] < 32) bgAlphaLowCount += 1;
      bgR += px[idx];
      bgG += px[idx + 1];
      bgB += px[idx + 2];
      borderSamples += 1;
    }
  }
  for (let y = 1; y < gh - 1; y += 1) {
    for (const x of [0, gw - 1]) {
      const idx = (y * gw + x) * 4;
      if (px[idx + 3] < 32) bgAlphaLowCount += 1;
      bgR += px[idx];
      bgG += px[idx + 1];
      bgB += px[idx + 2];
      borderSamples += 1;
    }
  }
  bgR /= Math.max(1, borderSamples);
  bgG /= Math.max(1, borderSamples);
  bgB /= Math.max(1, borderSamples);
  const hasTransparency = bgAlphaLowCount > borderSamples * 0.25;

  // Build foreground mask per cell (gw - 1) x (gh - 1)
  const cw = gw - 1;
  const ch = gh - 1;
  const mask = new Uint8Array(cw * ch);
  let activeCells = 0;

  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      const idx = (y * gw + x) * 4;
      const r = px[idx];
      const g = px[idx + 1];
      const b = px[idx + 2];
      const a = px[idx + 3];

      let isFg = false;
      if (hasTransparency) {
        isFg = a >= 40;
      } else {
        const dist = Math.sqrt(colorDistSq(r, g, b, bgR, bgG, bgB));
        const nx = (x / Math.max(1, cw - 1)) * 2 - 1;
        const ny = (y / Math.max(1, ch - 1)) * 2 - 1;
        const radial = Math.sqrt(nx * nx + ny * ny);
        if (dist > 34 || (radial < 0.72 && dist > 18)) {
          isFg = true;
        }
      }
      mask[y * cw + x] = isFg ? 1 : 0;
      if (isFg) activeCells += 1;
    }
  }

  // If segmentation was too sparse (<12% foreground, e.g. noisy photo background), use smooth oval portrait/subject cutout
  if (activeCells < cw * ch * 0.12) {
    for (let y = 0; y < ch; y += 1) {
      for (let x = 0; x < cw; x += 1) {
        const nx = (x / Math.max(1, cw - 1)) * 2 - 1;
        const ny = (y / Math.max(1, ch - 1)) * 2 - 1;
        mask[y * cw + x] = nx * nx + ny * ny <= 0.92 ? 1 : 0;
      }
    }
  }

  // Compute Euclidean-like Manhattan distance transform to silhouette boundary for smooth volumetric inflation
  const distField = new Float32Array(gw * gh);
  const INF = 9999;
  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      const onBorder = x === 0 || y === 0 || x === gw - 1 || y === gh - 1;
      const cellHere =
        !onBorder &&
        (mask[y * cw + x] ||
          mask[y * cw + (x - 1)] ||
          mask[(y - 1) * cw + x] ||
          mask[(y - 1) * cw + (x - 1)]);
      distField[y * gw + x] = cellHere ? INF : 0;
    }
  }

  for (let y = 1; y < gh - 1; y += 1) {
    for (let x = 1; x < gw - 1; x += 1) {
      const i = y * gw + x;
      if (distField[i] > 0) {
        distField[i] = Math.min(
          distField[i],
          distField[(y - 1) * gw + x] + 1,
          distField[y * gw + (x - 1)] + 1
        );
      }
    }
  }
  for (let y = gh - 2; y >= 1; y -= 1) {
    for (let x = gw - 2; x >= 1; x -= 1) {
      const i = y * gw + x;
      if (distField[i] > 0) {
        distField[i] = Math.min(
          distField[i],
          distField[(y + 1) * gw + x] + 1,
          distField[y * gw + (x + 1)] + 1
        );
      }
    }
  }

  let maxDist = 1;
  for (let i = 0; i < distField.length; i += 1) {
    if (distField[i] < INF && distField[i] > maxDist) {
      maxDist = distField[i];
    }
  }

  // Smooth depth heightmap per vertex
  const targetHeight = 1.75;
  const targetWidth = targetHeight * aspect;
  const maxHalfDepth = Math.min(0.32, Math.max(0.14, targetWidth * 0.24));

  const depthZ = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x;
      const d = Math.min(1, distField[i] / maxDist);
      if (d <= 0) {
        depthZ[i] = 0;
        continue;
      }
      const pIdx = i * 4;
      const lum = (0.299 * px[pIdx] + 0.587 * px[pIdx + 1] + 0.114 * px[pIdx + 2]) / 255;
      // Spherical/organic dome curve from silhouette edge + subtle luminance relief
      const baseBulge = Math.sqrt(Math.max(0, 1 - (1 - d) * (1 - d)));
      const relief = 0.8 + 0.2 * lum;
      depthZ[i] = maxHalfDepth * baseBulge * relief;
    }
  }

  // Build front vertices, back vertices, and boundary rim triangles
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const frontIndex = new Int32Array(gw * gh).fill(-1);
  const backIndex = new Int32Array(gw * gh).fill(-1);

  const ensureVertex = (gx: number, gy: number, isFront: boolean): number => {
    const gridIdx = gy * gw + gx;
    const table = isFront ? frontIndex : backIndex;
    if (table[gridIdx] !== -1) return table[gridIdx];

    const u = gx / (gw - 1);
    const v = 1 - gy / (gh - 1);
    const xPos = (u - 0.5) * targetWidth;
    const yPos = v * targetHeight;
    const zPos = isFront ? depthZ[gridIdx] : -depthZ[gridIdx] * 0.82;

    const pIdx = gridIdx * 4;
    const r = px[pIdx] / 255;
    const g = px[pIdx + 1] / 255;
    const b = px[pIdx + 2] / 255;

    const vertId = positions.length / 3;
    positions.push(xPos, yPos, zPos);
    uvs.push(u, v);
    colors.push(r, g, b);
    table[gridIdx] = vertId;
    return vertId;
  };

  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      if (!mask[y * cw + x]) continue;

      // Front quad (+Z, CCW looking from +Z)
      const fTL = ensureVertex(x, y, true);
      const fTR = ensureVertex(x + 1, y, true);
      const fBL = ensureVertex(x, y + 1, true);
      const fBR = ensureVertex(x + 1, y + 1, true);
      indices.push(fTL, fBL, fTR, fTR, fBL, fBR);

      // Back quad (-Z, CCW looking from -Z)
      const bTL = ensureVertex(x, y, false);
      const bTR = ensureVertex(x + 1, y, false);
      const bBL = ensureVertex(x, y + 1, false);
      const bBR = ensureVertex(x + 1, y + 1, false);
      indices.push(bTL, bTR, bBL, bTR, bBR, bBL);

      // Stitch exposed silhouette boundary rim walls so mesh is watertight
      const stitchEdge = (
        ax: number,
        ay: number,
        bx: number,
        by: number
      ) => {
        const fa = ensureVertex(ax, ay, true);
        const fb = ensureVertex(bx, by, true);
        const ba = ensureVertex(ax, ay, false);
        const bb = ensureVertex(bx, by, false);
        indices.push(fa, fb, ba, fb, bb, ba);
      };

      if (y === 0 || !mask[(y - 1) * cw + x]) stitchEdge(x + 1, y, x, y);
      if (y === ch - 1 || !mask[(y + 1) * cw + x]) stitchEdge(x, y + 1, x + 1, y + 1);
      if (x === 0 || !mask[y * cw + (x - 1)]) stitchEdge(x, y, x, y + 1);
      if (x === cw - 1 || !mask[y * cw + (x + 1)]) stitchEdge(x + 1, y + 1, x + 1, y);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.normalizeNormals();

  const material = new THREE.MeshStandardMaterial({
    name: `${modelName}_Material`,
    color: new THREE.Color(0xffffff),
    map: photoTexture,
    roughness: 0.55,
    metalness: 0.05,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `${modelName}_Mesh`;

  const group = new THREE.Group();
  group.name = modelName;
  group.add(mesh);

  // Ground bottom flush at y = 0 and center x/z = 0
  const box = new THREE.Box3().setFromObject(group);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  group.position.set(-center.x, -box.min.y, -center.z);
  group.updateMatrixWorld(true);

  return {
    group,
    photoTexture,
    stats: {
      partCount: 1,
      vertexCount: positions.length / 3,
      triangleCount: Math.round(indices.length / 3),
      boundsSize: [
        Math.round(size.x * 100) / 100,
        Math.round(size.y * 100) / 100,
        Math.round(size.z * 100) / 100,
      ],
    },
  };
}
