import * as THREE from 'three';
import type {
  BuiltModelStats,
  Model3DBlueprint,
  Model3DBlueprintPart,
  Model3DTextureMode,
} from './types';

export interface PhotoSurfaceData {
  texture: THREE.CanvasTexture;
  sampleRgbAtUv: (u: number, v: number) => [number, number, number];
  aspectRatio: number;
}

export async function loadPhotoSurfaceData(dataUrl: string): Promise<PhotoSurfaceData> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to decode reference image for 3D UV projection.'));
    el.src = dataUrl;
  });

  const maxDim = 1024;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 512, img.naturalHeight || 512));
  const width = Math.max(64, Math.round((img.naturalWidth || 512) * scale));
  const height = Math.max(64, Math.round((img.naturalHeight || 512) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context for texture projection.');
  }
  ctx.drawImage(img, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  const pixels = imageData.data;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  const sampleRgbAtUv = (u: number, v: number): [number, number, number] => {
    const cu = Math.max(0.02, Math.min(0.98, u));
    const cv = Math.max(0.02, Math.min(0.98, v));
    const px = Math.min(width - 1, Math.max(0, Math.round(cu * (width - 1))));
    const py = Math.min(height - 1, Math.max(0, Math.round((1 - cv) * (height - 1))));
    const idx = (py * width + px) * 4;
    return [
      pixels[idx] / 255,
      pixels[idx + 1] / 255,
      pixels[idx + 2] / 255,
    ];
  };

  return {
    texture,
    sampleRgbAtUv,
    aspectRatio: width / height,
  };
}

function createGeometryForPart(
  part: Model3DBlueprintPart,
  detailLevel: 'standard' | 'high'
): THREE.BufferGeometry {
  const seg = detailLevel === 'high' ? 28 : 20;
  const [dx, dy, dz] = part.dimensions;

  switch (part.shape) {
    case 'capsule': {
      const radius = Math.max(0.02, dx * 0.5);
      const length = Math.max(0.02, dy - radius * 2);
      return new THREE.CapsuleGeometry(radius, length, detailLevel === 'high' ? 10 : 6, seg);
    }
    case 'cylinder': {
      const topR = Math.max(0.015, dx * 0.5);
      const botR = Math.max(0.015, dz * 0.5);
      return new THREE.CylinderGeometry(topR, botR, Math.max(0.02, dy), seg, 2);
    }
    case 'cone': {
      const botR = Math.max(0.02, dx * 0.5);
      const topR = Math.max(0.002, dz * 0.15);
      return new THREE.CylinderGeometry(topR, botR, Math.max(0.02, dy), seg, 2);
    }
    case 'box': {
      return new THREE.BoxGeometry(Math.max(0.02, dx), Math.max(0.02, dy), Math.max(0.02, dz), 2, 2, 2);
    }
    case 'torus': {
      const major = Math.max(0.04, dx * 0.5);
      const tube = Math.max(0.012, Math.min(major * 0.48, dy * 0.5));
      return new THREE.TorusGeometry(major, tube, detailLevel === 'high' ? 16 : 12, seg);
    }
    case 'lathe': {
      const pts = (part.profilePoints2D && part.profilePoints2D.length >= 3
        ? part.profilePoints2D
        : [
            [0.01, -dy * 0.5],
            [dx * 0.48, -dy * 0.45],
            [dx * 0.52, 0],
            [dx * 0.36, dy * 0.45],
            [0.01, dy * 0.5],
          ]
      ).map(([r, y]) => new THREE.Vector2(Math.max(0.005, Math.abs(r)), y));
      const geo = new THREE.LatheGeometry(pts, seg);
      geo.scale(1, 1, dz > 0 && dx > 0 ? Math.max(0.25, Math.min(3, dz / dx)) : 1);
      return geo;
    }
    case 'extrude': {
      const rawPts =
        part.profilePoints2D && part.profilePoints2D.length >= 3
          ? part.profilePoints2D
          : [
              [-dx * 0.5, -dy * 0.5],
              [dx * 0.5, -dy * 0.5],
              [dx * 0.35, dy * 0.5],
              [-dx * 0.35, dy * 0.5],
            ];
      const shape = new THREE.Shape();
      shape.moveTo(rawPts[0][0], rawPts[0][1]);
      for (let i = 1; i < rawPts.length; i += 1) {
        shape.lineTo(rawPts[i][0], rawPts[i][1]);
      }
      shape.closePath();
      const depth = Math.max(0.015, part.extrudeDepth ?? dz);
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelThickness: Math.min(0.025, depth * 0.25),
        bevelSize: Math.min(0.025, Math.max(dx, dy) * 0.08),
        bevelSegments: 2,
      });
      geo.translate(0, 0, -depth * 0.5);
      return geo;
    }
    case 'tube': {
      const pts =
        part.curvePoints3D && part.curvePoints3D.length >= 2
          ? part.curvePoints3D.map(([x, y, z]) => new THREE.Vector3(x, y, z))
          : [
              new THREE.Vector3(0, -dy * 0.5, 0),
              new THREE.Vector3(dx * 0.25, 0, dz * 0.25),
              new THREE.Vector3(0, dy * 0.5, 0),
            ];
      const curve = new THREE.CatmullRomCurve3(pts);
      const radius = Math.max(0.012, part.tubeRadius ?? Math.min(dx, dz) * 0.22);
      return new THREE.TubeGeometry(curve, detailLevel === 'high' ? 24 : 16, radius, 12, false);
    }
    case 'ellipsoid':
    default: {
      const geo = new THREE.SphereGeometry(0.5, seg, detailLevel === 'high' ? 20 : 14);
      geo.scale(Math.max(0.02, dx), Math.max(0.02, dy), Math.max(0.02, dz));
      return geo;
    }
  }
}

export function buildModelGroupFromBlueprint(params: {
  blueprint: Model3DBlueprint;
  photoSurface: PhotoSurfaceData | null;
  textureMode: Model3DTextureMode;
  wireframe: boolean;
  detailLevel: 'standard' | 'high';
}): { group: THREE.Group; stats: BuiltModelStats } {
  const { blueprint, photoSurface, textureMode, wireframe, detailLevel } = params;
  const root = new THREE.Group();
  root.name = blueprint.modelName || 'Generated_Model';

  const meshes: Array<{ mesh: THREE.Mesh; part: Model3DBlueprintPart }> = [];

  for (const part of blueprint.parts) {
    const geometry = createGeometryForPart(part, detailLevel);
    geometry.computeVertexNormals();
    geometry.normalizeNormals();

    const baseColor = new THREE.Color(part.colorHex || '#94a3b8');
    const emissiveColor =
      part.emissiveHex && part.emissiveHex !== '#000000'
        ? new THREE.Color(part.emissiveHex)
        : new THREE.Color(0x000000);

    const usePhotoMap =
      textureMode === 'photo' &&
      photoSurface !== null &&
      part.uvMode !== 'planar_auto';

    const material = new THREE.MeshStandardMaterial({
      name: `${part.name}_Mat`,
      color: usePhotoMap ? new THREE.Color(0xffffff) : baseColor,
      map: usePhotoMap ? photoSurface.texture : null,
      roughness: part.roughness ?? 0.55,
      metalness: part.metalness ?? 0.08,
      emissive: emissiveColor,
      emissiveIntensity: part.emissiveHex && part.emissiveHex !== '#000000' ? 0.65 : 0,
      wireframe,
      side: THREE.FrontSide,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = part.name;
    mesh.position.set(part.position[0], part.position[1], part.position[2]);

    const rot = part.rotationDeg ?? [0, 0, 0];
    mesh.rotation.set(
      THREE.MathUtils.degToRad(rot[0]),
      THREE.MathUtils.degToRad(rot[1]),
      THREE.MathUtils.degToRad(rot[2])
    );

    const scl = part.scale ?? [1, 1, 1];
    mesh.scale.set(scl[0], scl[1], scl[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    root.add(mesh);
    meshes.push({ mesh, part });
  }

  root.updateMatrixWorld(true);

  // Measure full bounding box so we can ground at y = 0, center x/z = 0, and project image UVs cleanly.
  const rawBox = new THREE.Box3().setFromObject(root);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBox.getSize(rawSize);
  rawBox.getCenter(rawCenter);

  const safeHeight = Math.max(0.25, rawSize.y);
  const targetHeight = blueprint.targetHeightMeters || 1.75;
  const uniformScale = targetHeight / safeHeight;

  root.scale.setScalar(uniformScale);
  root.position.set(
    -rawCenter.x * uniformScale,
    -rawBox.min.y * uniformScale,
    -rawCenter.z * uniformScale
  );
  root.updateMatrixWorld(true);

  const finalBox = new THREE.Box3().setFromObject(root);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);

  const minX = finalBox.min.x;
  const maxX = finalBox.max.x;
  const minY = finalBox.min.y;
  const maxY = finalBox.max.y;
  const spanX = Math.max(0.1, maxX - minX);
  const spanY = Math.max(0.1, maxY - minY);

  let totalVertices = 0;
  let totalTriangles = 0;
  const worldVec = new THREE.Vector3();
  const baseColor = new THREE.Color();

  for (const { mesh, part } of meshes) {
    const geo = mesh.geometry as THREE.BufferGeometry;
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
    const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const colors = new Float32Array(posAttr.count * 3);
    baseColor.set(part.colorHex || '#94a3b8');

    const projUv = new Float32Array(posAttr.count * 2);
    for (let i = 0; i < posAttr.count; i += 1) {
      worldVec.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
      // Map normalized XY silhouette into [0.06..0.94] image coordinates to avoid background fringe clipping
      const rawU = (worldVec.x - minX) / spanX;
      const rawV = (worldVec.y - minY) / spanY;
      const u = Math.max(0.02, Math.min(0.98, 0.06 + rawU * 0.88));
      const v = Math.max(0.02, Math.min(0.98, 0.05 + rawV * 0.9));

      if (part.uvMode !== 'planar_auto' || !uvAttr) {
        projUv[i * 2] = u;
        projUv[i * 2 + 1] = v;
      } else {
        projUv[i * 2] = uvAttr.getX(i);
        projUv[i * 2 + 1] = uvAttr.getY(i);
      }

      if (photoSurface && textureMode === 'photo' && part.uvMode !== 'planar_auto') {
        const [r, g, b] = photoSurface.sampleRgbAtUv(u, v);
        colors[i * 3] = r;
        colors[i * 3 + 1] = g;
        colors[i * 3 + 2] = b;
      } else {
        colors[i * 3] = baseColor.r;
        colors[i * 3 + 1] = baseColor.g;
        colors[i * 3 + 2] = baseColor.b;
      }
    }

    geo.setAttribute('uv', new THREE.BufferAttribute(projUv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    totalVertices += posAttr.count;
    totalTriangles += geo.index ? geo.index.count / 3 : posAttr.count / 3;
  }

  return {
    group: root,
    stats: {
      partCount: meshes.length,
      vertexCount: totalVertices,
      triangleCount: Math.round(totalTriangles),
      boundsSize: [
        Math.round(finalSize.x * 100) / 100,
        Math.round(finalSize.y * 100) / 100,
        Math.round(finalSize.z * 100) / 100,
      ],
    },
  };
}

export function disposeModelGroup(group: THREE.Group | null): void {
  if (!group) return;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of materials) {
        mat.dispose();
      }
    }
  });
}
