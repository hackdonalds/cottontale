// Draws a panorama round the table (see panorama.ts): one mesh, a sphere whose lower half is
// pressed onto the ground, coloured from the picture by the direction each point looks in from
// the sphere's centre. Its ground carries the table's grid; the table's shadows fall on it
// through a see-through plane the board keeps on top. The same picture, blurred, lights the
// scene (`environment`). One draw call; nothing per frame; the picture loads once a panorama
// is picked, and until then its measured colours stand in for it.
import * as THREE from 'three';
import { groundedSphere, type Panorama } from './panorama';

/** How far the sphere reaches (the camera's far plane must take it in from wherever the camera can go). */
export const PANO_RADIUS = 320;
/** The sphere's ground lies a hair under the table's, so the two never fight over the same pixels. */
const SINK = 0.02;

const SHADER = {
  vertexShader: `
    varying vec3 vWorld;
    void main() {
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: `
    #include <common>
    uniform sampler2D map, tile;
    uniform float uLoaded, uHeight, uExposure, uGrid, uTiled, uTileSize;
    uniform vec2 uTurn;
    uniform vec3 uSky, uHorizon, uGround;
    varying vec3 vWorld;
    vec2 equirect(vec3 d) { return vec2(atan(d.z, d.x) * RECIPROCAL_PI2 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5); }
    void main() {
      vec3 d = normalize(vWorld - vec3(0.0, uHeight - ${SINK.toFixed(3)}, 0.0));
      d = vec3(d.x * uTurn.x - d.z * uTurn.y, d.y, d.x * uTurn.y + d.z * uTurn.x);
      vec3 col;
      if (uLoaded > 0.5) {
        vec2 uv = equirect(d);
        // Where the picture wraps round, the step in u would ask for its smallest mip: take the
        // slope from u shifted half a turn there instead, so no seam shows.
        vec2 u2 = vec2(fract(uv.x + 0.5), uv.y);
        vec2 dx = dFdx(uv), dy = dFdy(uv), dx2 = dFdx(u2), dy2 = dFdy(u2);
        if (abs(dx2.x) + abs(dy2.x) < abs(dx.x) + abs(dy.x)) { dx = dx2; dy = dy2; }
        col = textureGrad(map, uv, dx, dy).rgb;
        // Under and round the table, the panorama looks almost straight down, where it has few pixels and
        // smears: there the photo's own ground seen from above gives the detail, and the panorama, blurred,
        // the colour of each part of the field. Further out it is the panorama alone.
        float near = 1.0 - smoothstep(uGrid * 0.55, uGrid * 1.3, length(vWorld.xz));
        if (uTiled > 0.5 && d.y < 0.0 && near > 0.0) {
          vec3 broad = mix(textureGrad(map, uv, dx * 40.0, dy * 40.0).rgb, uGround * uExposure, 0.45);
          vec2 t = vWorld.xz / uTileSize;
          // Two layers of the tile, one turned and larger, so its repeats do not line up.
          vec3 fine = texture(tile, t).rgb * 0.6 + texture(tile, mat2(0.8, -0.6, 0.6, 0.8) * t * 0.43 + 0.37).rgb * 0.4;
          vec3 mean = max(textureLod(tile, vec2(0.5), 12.0).rgb, vec3(0.03));
          col = mix(col, broad * fine / mean, near);
        }
      } else {
        col = d.y > 0.0 ? mix(uHorizon, uSky, pow(d.y, 0.6)) : mix(uHorizon, uGround, pow(-d.y, 0.35));
      }
      col *= uExposure;
      // The grid, pressed lightly into the ground under the table; it fades out where it would only be noise.
      if (vWorld.y < 0.0 && max(abs(vWorld.x), abs(vWorld.z)) < uGrid) {
        vec2 f = abs(fract(vWorld.xz) - 0.5), w = fwidth(vWorld.xz);
        float g = max(smoothstep(0.5 - 1.6 * w.x, 0.5, f.x), smoothstep(0.5 - 1.6 * w.y, 0.5, f.y));
        g *= 1.0 - smoothstep(0.12, 0.35, max(w.x, w.y));
        col *= 1.0 - 0.2 * g;
      }
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }`,
};

export class WorldView {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** The lighting made from the picture, for `scene.environment` (null until it has loaded, or on a device that does without). */
  env: THREE.Texture | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private tex: THREE.Texture | null = null;
  private url = '';
  private tileTex: THREE.Texture | null = null;
  private tileUrl = '';
  private height = -1;
  private loader = new THREE.TextureLoader();

  /** `lit`: make lighting from the picture too (not on the weakest devices). `onChange` asks for a redraw once the picture is in. */
  constructor(private renderer: THREE.WebGLRenderer, private lit: boolean, grid: number, private onChange: () => void) {
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        ...SHADER,
        uniforms: {
          map: { value: null }, tile: { value: null }, uTiled: { value: 0 }, uTileSize: { value: 2.5 }, uLoaded: { value: 0 }, uHeight: { value: 14 }, uExposure: { value: 1 }, uGrid: { value: grid },
          uTurn: { value: new THREE.Vector2(1, 0) },
          uSky: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
        },
        side: THREE.DoubleSide,
        toneMapped: false, // the picture is already a finished photograph
      }),
    );
    this.mesh.position.y = -SINK;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.visible = false;
  }

  /** Show a panorama (its picture at `url` and its ground tile at `tile`, once they have loaded), or nothing (null). */
  show(p: Panorama | null, url: string | null, tile: string | null = null): void {
    this.mesh.visible = !!p;
    if (!p) return;
    const u = this.mesh.material.uniforms, a = (p.turn * Math.PI) / 180;
    u.uTurn.value.set(Math.cos(a), Math.sin(a));
    u.uExposure.value = p.exposure;
    u.uSky.value.set(p.sky);
    u.uHorizon.value.set(p.horizon);
    u.uGround.value.set(p.ground);
    u.uTileSize.value = p.tileSize;
    if (tile !== this.tileUrl) this.loadTile(tile);
    if (p.height !== this.height) {
      this.height = p.height;
      u.uHeight.value = p.height;
      const g = groundedSphere(PANO_RADIUS, p.height), geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
      geo.setIndex(new THREE.BufferAttribute(g.index, 1));
      this.mesh.geometry.dispose();
      this.mesh.geometry = geo;
    }
    if (url && url !== this.url) this.load(url);
  }

  private load(url: string): void {
    this.url = url;
    this.mesh.material.uniforms.uLoaded.value = 0;
    this.loader.load(url, (tex) => {
      if (url !== this.url) { tex.dispose(); return; } // another was picked meanwhile
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
      this.tex?.dispose();
      this.tex = tex;
      const u = this.mesh.material.uniforms;
      u.map.value = tex;
      u.uLoaded.value = 1;
      if (this.lit) {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.envTarget?.dispose();
        this.envTarget = pmrem.fromEquirectangular(tex);
        this.env = this.envTarget.texture;
        pmrem.dispose();
      }
      this.onChange();
    }, undefined, () => { if (url === this.url) this.url = ''; });
  }

  private loadTile(url: string | null): void {
    this.tileUrl = url ?? '';
    const u = this.mesh.material.uniforms;
    u.uTiled.value = 0;
    if (!url) return;
    this.loader.load(url, (tex) => {
      if (url !== this.tileUrl) { tex.dispose(); return; }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = tex.wrapT = THREE.MirroredRepeatWrapping; // mirrored, so its edges always meet
      tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      this.tileTex?.dispose();
      this.tileTex = tex;
      u.tile.value = tex;
      u.uTiled.value = 1;
      this.onChange();
    }, undefined, () => { if (url === this.tileUrl) this.tileUrl = ''; });
  }

  /** Is the picture of this url showing? (The make-your-own page asks before it lets an old one go.) */
  showing(url: string): boolean { return this.url === url && this.mesh.material.uniforms.uLoaded.value > 0.5; }
}
