import { Type, type Schema } from '@google/genai';
import {
  GeminiUpstreamError,
  generateMultimodalStructuredJson,
} from './geminiClient.ts';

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

export interface BlueprintPartRaw {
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

export interface GeneratedModel3DBlueprint {
  modelName: string;
  category: 'character' | 'creature' | 'vehicle' | 'prop' | 'architecture' | 'object';
  detectedSubject: string;
  symmetry: 'bilateral' | 'radial' | 'asymmetric';
  targetHeightMeters: number;
  subjectAspectRatio: number;
  recommendedEngineScale: number;
  parts: BlueprintPartRaw[];
  modelUsed: string;
  generatedAt: string;
}

const VALID_SHAPES = new Set<Model3DPartShape>([
  'ellipsoid',
  'capsule',
  'cylinder',
  'cone',
  'box',
  'torus',
  'lathe',
  'extrude',
  'tube',
]);

const VALID_CATEGORIES = new Set<GeneratedModel3DBlueprint['category']>([
  'character',
  'creature',
  'vehicle',
  'prop',
  'architecture',
  'object',
]);

const MODEL_3D_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    modelName: { type: Type.STRING },
    category: { type: Type.STRING },
    detectedSubject: { type: Type.STRING },
    symmetry: { type: Type.STRING },
    targetHeightMeters: { type: Type.NUMBER },
    subjectAspectRatio: { type: Type.NUMBER },
    parts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          parent: { type: Type.STRING },
          shape: { type: Type.STRING },
          position: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          rotationDeg: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          scale: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          dimensions: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          profilePoints2D: {
            type: Type.ARRAY,
            items: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          },
          curvePoints3D: {
            type: Type.ARRAY,
            items: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          },
          tubeRadius: { type: Type.NUMBER },
          extrudeDepth: { type: Type.NUMBER },
          colorHex: { type: Type.STRING },
          roughness: { type: Type.NUMBER },
          metalness: { type: Type.NUMBER },
          emissiveHex: { type: Type.STRING },
          uvMode: { type: Type.STRING },
        },
        required: ['name', 'shape', 'position', 'dimensions', 'colorHex'],
      },
    },
  },
  required: ['modelName', 'category', 'detectedSubject', 'parts'],
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeHexColor(raw: unknown, fallback = '#94a3b8'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.split('');
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function sanitizeName(raw: unknown, index: number): string {
  const base = String(raw ?? `Part_${index + 1}`)
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base ? base.slice(0, 40) : `Part_${index + 1}`;
}

function sanitizeVec3(
  raw: unknown,
  min: number,
  max: number,
  fallback: [number, number, number]
): [number, number, number] {
  if (!Array.isArray(raw) || raw.length < 3) return fallback;
  return [
    clampNum(raw[0], min, max, fallback[0]),
    clampNum(raw[1], min, max, fallback[1]),
    clampNum(raw[2], min, max, fallback[2]),
  ];
}

export function stripDataUrlPrefix(rawBase64: string): {
  base64Data: string;
  detectedMime?: string;
} {
  const trimmed = rawBase64.trim();
  const match = trimmed.match(/^data:([^;]+);base64,([\s\S]+)$/i);
  if (match) {
    return {
      detectedMime: match[1].trim(),
      base64Data: match[2].replace(/\s+/g, ''),
    };
  }
  return { base64Data: trimmed.replace(/\s+/g, '') };
}

export async function generate3DModelBlueprint(input: {
  imageBase64: string;
  mimeType: string;
  prompt?: string;
  detailLevel?: 'standard' | 'high';
}): Promise<GeneratedModel3DBlueprint> {
  const { base64Data, detectedMime } = stripDataUrlPrefix(input.imageBase64);
  if (!base64Data || base64Data.length < 40) {
    throw new GeminiUpstreamError('Reference image data is empty or invalid.', 400, 'INVALID_IMAGE');
  }

  const mimeType = (detectedMime || input.mimeType || 'image/png').toLowerCase();
  const detailLevel = input.detailLevel === 'high' ? 'high' : 'standard';
  const targetPartRange = detailLevel === 'high' ? '16 to 28' : '11 to 20';

  const systemInstruction = `You are a senior 3D character/asset technical artist and spatial geometry reconstructor.
Given a 2D reference image, reconstruct an accurate, game-engine-ready multi-part 3D model blueprint matching the EXACT subject, silhouette, pose, proportions, accessories, clothing/armor/fur layers, facial features, and palette seen in the picture.

CRITICAL COORDINATE & GEOMETRY RULES:
- Use Right-Handed Y-Up meters: +Y is UP, +Z faces the viewer (front of subject), +X is viewer-right / subject-left.
- Ground the lowest point near y = 0. Center horizontally around x = 0, z = 0. Typical character total height ~ 1.6 to 2.0m (or realistic scale for props/objects).
- Generate ${targetPartRange} distinct, well-named overlapping or cleanly joined sub-parts ("Head", "Torso", "UpperArm_L", "UpperArm_R", "Boot_L", "Helmet_Visor", etc.) forming a cohesive articulated hierarchy — NEVER return a single primitive or floating disconnected blobs. Ensure limbs connect seamlessly into torso sockets and feet touch near y = 0.
- Available part shapes:
  1. "ellipsoid": Organic rounded volumes (heads, torsos, muscles, fruits, shells). dimensions=[widthX, heightY, depthZ].
  2. "capsule": Limbs, arms, legs, fingers, tails, rounded barrels. dimensions=[radius, lengthY, radius].
  3. "cylinder": Straight cylindrical shafts, hats, cups, necks, wheels, pillars. dimensions=[topRadius, heightY, bottomRadius].
  4. "cone": Spikes, horns, beaks, skirts, roofs, flames. dimensions=[bottomRadius, heightY, topRadius].
  5. "box": Angular armor plates, backpacks, blocks, blades, crates, glasses frames. dimensions=[widthX, heightY, depthZ].
  6. "torus": Rings, collars, belts, tires, headphones band, halo. dimensions=[majorRadius, tubeRadius, radialScale].
  7. "lathe": Symmetric turned forms (vases, bottles, helmets, skirts, chess pieces, bells). Provide 5-10 2D profilePoints2D [[r, y], ...] where r>=0.01 and y is local vertical offset; dimensions=[scaleX, 1, scaleZ].
  8. "extrude": Flat shaped silhouettes extruded to depth (wings, blades, ears, crests, emblems, capes, shields, sunglasses lenses). Provide 5-12 2D polygon points profilePoints2D [[x, y], ...] + extrudeDepth (0.02-0.4).
  9. "tube": Curved hoses, tails, horns, hair strands, straps, cables, tentacles. Provide 3-7 curvePoints3D [[x, y, z], ...] + tubeRadius (0.02-0.25).
- Match the EXACT pose, head tilt, limb angles, glasses/hat/ears/tail/weapon/wings/wheels visible in the image!
- Extract exact hex colors (colorHex), realistic PBR roughness (0.08..0.95) & metalness (0.0..1.0), and subtle emissiveHex only for glowing eyes/screens/lights.
- Set uvMode to "front_projected" for primary visible body/face/front parts that map directly to the picture artwork, and "planar_auto" for metallic/uniform trim if desired.
- Output strictly valid JSON matching the schema.`;

  const userPrompt = [
    'Reconstruct a faithful multi-part 3D model blueprint directly from this reference image.',
    input.prompt?.trim()
      ? `Additional artist direction: ${input.prompt.trim()}`
      : 'Match the exact character/object shape, proportions, accessories, pose, and surface colors shown in the picture.',
  ].join('\n');

  const { data, model } = await generateMultimodalStructuredJson<{
    modelName?: string;
    category?: string;
    detectedSubject?: string;
    symmetry?: string;
    targetHeightMeters?: number;
    subjectAspectRatio?: number;
    parts?: BlueprintPartRaw[];
  }>({
    systemInstruction,
    userPrompt,
    imageBase64: base64Data,
    mimeType,
    responseSchema: MODEL_3D_SCHEMA,
    deadlineMs: 48000,
  });

  const rawParts = Array.isArray(data.parts) ? data.parts : [];
  if (rawParts.length === 0) {
    throw new GeminiUpstreamError(
      'Could not extract 3D geometry parts from the provided image. Try a clearer image with a visible subject.',
      422,
      'MODEL3D_EMPTY_BLUEPRINT'
    );
  }

  const usedNames = new Set<string>();
  const normalizedParts: BlueprintPartRaw[] = rawParts.slice(0, 32).map((part, idx) => {
    let name = sanitizeName(part.name, idx);
    while (usedNames.has(name)) {
      name = `${name}_${idx + 1}`;
    }
    usedNames.add(name);

    const rawShape = String(part.shape ?? 'ellipsoid').toLowerCase() as Model3DPartShape;
    const shape: Model3DPartShape = VALID_SHAPES.has(rawShape) ? rawShape : 'ellipsoid';
    const position = sanitizeVec3(part.position, -8, 8, [0, 0.5, 0]);
    const rotationDeg = sanitizeVec3(part.rotationDeg, -180, 180, [0, 0, 0]);
    const scale = sanitizeVec3(part.scale, 0.05, 5, [1, 1, 1]);
    const dimensions = sanitizeVec3(part.dimensions, 0.015, 6, [0.3, 0.3, 0.3]);

    const cleanProfile = Array.isArray(part.profilePoints2D)
      ? part.profilePoints2D
          .filter((pt) => Array.isArray(pt) && pt.length >= 2)
          .slice(0, 16)
          .map((pt) => [clampNum(pt[0], -3, 3, 0), clampNum(pt[1], -3, 3, 0)] as [number, number])
      : undefined;

    const cleanCurve = Array.isArray(part.curvePoints3D)
      ? part.curvePoints3D
          .filter((pt) => Array.isArray(pt) && pt.length >= 3)
          .slice(0, 12)
          .map(
            (pt) =>
              [
                clampNum(pt[0], -4, 4, 0),
                clampNum(pt[1], -4, 4, 0),
                clampNum(pt[2], -4, 4, 0),
              ] as [number, number, number]
          )
      : undefined;

    return {
      name,
      parent: part.parent ? sanitizeName(part.parent, idx) : 'Root',
      shape,
      position,
      rotationDeg,
      scale,
      dimensions,
      profilePoints2D: cleanProfile && cleanProfile.length >= 3 ? cleanProfile : undefined,
      curvePoints3D: cleanCurve && cleanCurve.length >= 2 ? cleanCurve : undefined,
      tubeRadius:
        part.tubeRadius !== undefined ? clampNum(part.tubeRadius, 0.01, 0.6, 0.05) : undefined,
      extrudeDepth:
        part.extrudeDepth !== undefined ? clampNum(part.extrudeDepth, 0.01, 1.5, 0.08) : undefined,
      colorHex: sanitizeHexColor(part.colorHex, '#94a3b8'),
      roughness: clampNum(part.roughness, 0.06, 0.98, 0.55),
      metalness: clampNum(part.metalness, 0, 1, 0.08),
      emissiveHex: part.emissiveHex ? sanitizeHexColor(part.emissiveHex, '#000000') : undefined,
      uvMode: part.uvMode === 'planar_auto' ? 'planar_auto' : 'front_projected',
    };
  });

  const rawCategory = String(data.category ?? 'object').toLowerCase() as GeneratedModel3DBlueprint['category'];
  const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'object';
  const rawSymmetry = String(data.symmetry ?? 'bilateral').toLowerCase();
  const symmetry: GeneratedModel3DBlueprint['symmetry'] =
    rawSymmetry === 'radial' || rawSymmetry === 'asymmetric' ? rawSymmetry : 'bilateral';

  const safeModelName =
    String(data.modelName ?? 'Generated_Model')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'Generated_Model';

  return {
    modelName: safeModelName,
    category,
    detectedSubject:
      typeof data.detectedSubject === 'string' && data.detectedSubject.trim()
        ? data.detectedSubject.trim()
        : safeModelName.replace(/_/g, ' '),
    symmetry,
    targetHeightMeters: clampNum(data.targetHeightMeters, 0.3, 5, 1.75),
    subjectAspectRatio: clampNum(data.subjectAspectRatio, 0.2, 4, 0.85),
    recommendedEngineScale: 1,
    parts: normalizedParts,
    modelUsed: model,
    generatedAt: new Date().toISOString(),
  };
}
