export type Model3DPartShape =
  | 'ellipsoid'
  | 'capsule'
  | 'cylinder'
  | 'cone'
  | 'box'
  | 'torus'
  | 'lathe'
  | 'extrude'
  | 'tube';

export interface Model3DBlueprintPart {
  name: string;
  parent?: string;
  shape: Model3DPartShape;
  position: [number, number, number];
  rotationDeg?: [number, number, number];
  scale?: [number, number, number];
  dimensions: [number, number, number];
  profilePoints2D?: Array<[number, number]>;
  curvePoints3D?: Array<[number, number, number]>;
  tubeRadius?: number;
  extrudeDepth?: number;
  colorHex: string;
  roughness?: number;
  metalness?: number;
  emissiveHex?: string;
  uvMode?: 'front_projected' | 'planar_auto';
}

export interface Model3DBlueprint {
  modelName: string;
  category: 'character' | 'creature' | 'vehicle' | 'prop' | 'architecture' | 'object';
  detectedSubject: string;
  symmetry: 'bilateral' | 'radial' | 'asymmetric';
  targetHeightMeters: number;
  subjectAspectRatio: number;
  recommendedEngineScale: number;
  parts: Model3DBlueprintPart[];
  modelUsed: string;
  generatedAt: string;
}

export type Model3DExportFormat = 'glb' | 'fbx' | 'usd' | 'obj';

export type Model3DTextureMode = 'photo' | 'pbr';

export interface BuiltModelStats {
  partCount: number;
  vertexCount: number;
  triangleCount: number;
  boundsSize: [number, number, number];
}
