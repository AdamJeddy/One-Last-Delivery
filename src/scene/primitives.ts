import * as THREE from 'three';
import type { DisposableBag } from './utils';

export interface StandardMaterialOptions {
  roughness?: number;
  metalness?: number;
  flatShading?: boolean;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  depthWrite?: boolean;
}

export interface BasicMaterialOptions {
  transparent?: boolean;
  opacity?: number;
  depthWrite?: boolean;
  side?: THREE.Side;
  toneMapped?: boolean;
}

export interface MeshFlags {
  castShadow?: boolean;
  receiveShadow?: boolean;
}

type StandardMeshOptions = StandardMaterialOptions & MeshFlags;

/**
 * Small cache-backed factory for primitive geometry and shared materials. The
 * whole scene is built from boxes, cylinders, cones, spheres, toruses, planes and
 * circles so it stays dependency-free and cheap to render.
 */
export class PrimitiveFactory {
  private readonly bag: DisposableBag;
  private readonly geometryCache = new Map<string, THREE.BufferGeometry>();
  private readonly standardCache = new Map<string, THREE.MeshStandardMaterial>();
  private readonly basicCache = new Map<string, THREE.MeshBasicMaterial>();

  constructor(bag: DisposableBag) {
    this.bag = bag;
  }

  private cachedGeometry(key: string, create: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let geometry = this.geometryCache.get(key);
    if (!geometry) {
      geometry = create();
      this.geometryCache.set(key, geometry);
      this.bag.add(geometry);
    }
    return geometry;
  }

  boxGeometry(width: number, height: number, depth: number): THREE.BoxGeometry {
    return this.cachedGeometry(
      `box:${width}:${height}:${depth}`,
      () => new THREE.BoxGeometry(width, height, depth),
    ) as THREE.BoxGeometry;
  }

  cylinderGeometry(radiusTop: number, radiusBottom: number, height: number, segments: number): THREE.CylinderGeometry {
    return this.cachedGeometry(
      `cyl:${radiusTop}:${radiusBottom}:${height}:${segments}`,
      () => new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments),
    ) as THREE.CylinderGeometry;
  }

  coneGeometry(radius: number, height: number, segments: number): THREE.ConeGeometry {
    return this.cachedGeometry(
      `cone:${radius}:${height}:${segments}`,
      () => new THREE.ConeGeometry(radius, height, segments),
    ) as THREE.ConeGeometry;
  }

  sphereGeometry(radius: number, widthSegments: number, heightSegments: number): THREE.SphereGeometry {
    return this.cachedGeometry(
      `sphere:${radius}:${widthSegments}:${heightSegments}`,
      () => new THREE.SphereGeometry(radius, widthSegments, heightSegments),
    ) as THREE.SphereGeometry;
  }

  octahedronGeometry(radius: number): THREE.OctahedronGeometry {
    return this.cachedGeometry(`octa:${radius}`, () => new THREE.OctahedronGeometry(radius, 0)) as THREE.OctahedronGeometry;
  }

  icosahedronGeometry(radius: number): THREE.IcosahedronGeometry {
    return this.cachedGeometry(`ico:${radius}`, () => new THREE.IcosahedronGeometry(radius, 0)) as THREE.IcosahedronGeometry;
  }

  torusGeometry(radius: number, tube: number): THREE.TorusGeometry {
    return this.cachedGeometry(
      `torus:${radius}:${tube}`,
      () => new THREE.TorusGeometry(radius, tube, 8, 30),
    ) as THREE.TorusGeometry;
  }

  circleGeometry(radius: number, segments: number): THREE.CircleGeometry {
    return this.cachedGeometry(
      `circle:${radius}:${segments}`,
      () => new THREE.CircleGeometry(radius, segments),
    ) as THREE.CircleGeometry;
  }

  planeGeometry(width: number, height: number): THREE.PlaneGeometry {
    return this.cachedGeometry(
      `plane:${width}:${height}`,
      () => new THREE.PlaneGeometry(width, height),
    ) as THREE.PlaneGeometry;
  }

  standard(color: number, options: StandardMaterialOptions = {}): THREE.MeshStandardMaterial {
    const key = [
      color,
      options.roughness ?? 0.85,
      options.metalness ?? 0,
      options.flatShading ? 1 : 0,
      options.emissive ?? -1,
      options.emissiveIntensity ?? 1,
      options.transparent ? 1 : 0,
      options.opacity ?? 1,
      options.depthWrite === false ? 0 : 1,
    ].join('|');

    let material = this.standardCache.get(key);
    if (!material) {
      material = new THREE.MeshStandardMaterial({
        color,
        roughness: options.roughness ?? 0.85,
        metalness: options.metalness ?? 0,
        flatShading: options.flatShading ?? false,
        transparent: options.transparent ?? false,
        opacity: options.opacity ?? 1,
        depthWrite: options.depthWrite ?? true,
      });
      if (options.emissive !== undefined) {
        material.emissive = new THREE.Color(options.emissive);
        material.emissiveIntensity = options.emissiveIntensity ?? 1;
      }
      this.standardCache.set(key, material);
      this.bag.add(material);
    }
    return material;
  }

  basic(color: number, options: BasicMaterialOptions = {}): THREE.MeshBasicMaterial {
    const key = [
      color,
      options.transparent ? 1 : 0,
      options.opacity ?? 1,
      options.depthWrite === false ? 0 : 1,
      options.side ?? THREE.FrontSide,
      options.toneMapped === false ? 0 : 1,
    ].join('|');

    let material = this.basicCache.get(key);
    if (!material) {
      material = new THREE.MeshBasicMaterial({
        color,
        transparent: options.transparent ?? false,
        opacity: options.opacity ?? 1,
        depthWrite: options.depthWrite ?? true,
        side: options.side ?? THREE.FrontSide,
        toneMapped: options.toneMapped ?? true,
      });
      this.basicCache.set(key, material);
      this.bag.add(material);
    }
    return material;
  }

  mesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    flags: MeshFlags = {},
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = flags.castShadow ?? true;
    mesh.receiveShadow = flags.receiveShadow ?? true;
    return mesh;
  }

  box(width: number, height: number, depth: number, color: number, options: StandardMeshOptions = {}): THREE.Mesh {
    return this.mesh(this.boxGeometry(width, height, depth), this.standard(color, options), options);
  }

  cylinder(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    segments: number,
    color: number,
    options: StandardMeshOptions = {},
  ): THREE.Mesh {
    return this.mesh(
      this.cylinderGeometry(radiusTop, radiusBottom, height, segments),
      this.standard(color, options),
      options,
    );
  }

  cone(radius: number, height: number, segments: number, color: number, options: StandardMeshOptions = {}): THREE.Mesh {
    return this.mesh(this.coneGeometry(radius, height, segments), this.standard(color, options), options);
  }

  sphere(
    radius: number,
    widthSegments: number,
    heightSegments: number,
    color: number,
    options: StandardMeshOptions = {},
  ): THREE.Mesh {
    return this.mesh(
      this.sphereGeometry(radius, widthSegments, heightSegments),
      this.standard(color, options),
      options,
    );
  }

  icosahedron(radius: number, color: number, options: StandardMeshOptions = {}): THREE.Mesh {
    return this.mesh(this.icosahedronGeometry(radius), this.standard(color, options), options);
  }

  octahedron(radius: number, color: number, options: StandardMeshOptions = {}): THREE.Mesh {
    return this.mesh(this.octahedronGeometry(radius), this.standard(color, options), options);
  }

  torus(radius: number, tube: number, color: number, options: BasicMaterialOptions = {}): THREE.Mesh {
    const mesh = new THREE.Mesh(this.torusGeometry(radius, tube), this.basic(color, options));
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
  }

  /** Flat circle lying on the ground (XZ plane). */
  groundCircle(radius: number, segments: number, color: number, options: BasicMaterialOptions = {}): THREE.Mesh {
    const geometry = this.circleGeometry(radius, segments);
    const mesh = new THREE.Mesh(geometry, this.basic(color, options));
    mesh.rotation.x = -Math.PI / 2;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
  }

  plane(width: number, height: number, material: THREE.Material, flags: MeshFlags = {}): THREE.Mesh {
    return this.mesh(this.planeGeometry(width, height), material, flags);
  }
}
