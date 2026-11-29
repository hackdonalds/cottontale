// Draws the world around the table (see world.ts): a sky dome, the ring of land out to the
// horizon, and for the sea its water. Three draw calls at most, no textures, nothing per frame:
// the dome follows the camera in its vertex shader, and the rest is rebuilt only when the world,
// the season or the sky changes.
import * as THREE from 'three';
import { RING, buildRing, waterColour, type Season, type WorldId } from './world';

const DOME = {
  vertexShader: `
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
    }`,
  fragmentShader: `
    uniform vec3 uTop, uHorizon, uSun, uSunDir;
    uniform float uSunK;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      vec3 c = mix(uHorizon, uTop, pow(smoothstep(0.0, 1.0, d.y), 0.55));
      float s = max(dot(d, uSunDir), 0.0);
      c += uSun * (pow(s, 400.0) * 1.5 + pow(s, 14.0) * 0.14) * uSunK;
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

/**
 * Haze thins with distance: up to `HAZE_BEND` cells from the eye it is as the table's haze says,
 * and beyond that every cell counts for only `HAZE_THIN` of one. One curve for everything drawn
 * (it replaces three.js's own), so far things always fade in order of distance, and land a few
 * hundred cells off is hazy rather than gone. `hazeDepth` is the same curve, for setting the
 * haze's ends: a haze set in real distances ends where it always did.
 */
export const HAZE_BEND = 90, HAZE_THIN = 0.3;
export const hazeDepth = (d: number): number => (d < HAZE_BEND ? d : HAZE_BEND + (d - HAZE_BEND) * HAZE_THIN);
THREE.ShaderChunk.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = -mvPosition.z;
  if (vFogDepth > ${HAZE_BEND.toFixed(1)}) vFogDepth = ${HAZE_BEND.toFixed(1)} + (vFogDepth - ${HAZE_BEND.toFixed(1)}) * ${HAZE_THIN.toFixed(3)};
#endif`;

/** The very edge of the land, and of the sea, fades into the horizon whatever the haze, so the ring never shows where it ends against the sky. */
function farFog(m: THREE.Material): void {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uR = { value: new THREE.Vector2(RING.outer * 0.7, RING.outer * 0.97) };
    sh.vertexShader = 'varying float vRingR;\n' + sh.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
      vRingR = length((modelMatrix * vec4(transformed, 1.0)).xz);`);
    sh.fragmentShader = 'uniform vec2 uR; varying float vRingR;\n' + sh.fragmentShader.replace('#include <fog_fragment>', `
      #ifdef USE_FOG
        float fogFactor = max(smoothstep(fogNear, fogFar, vFogDepth), smoothstep(uR.x, uR.y, vRingR));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
      #endif`);
  };
}

export class WorldView {
  readonly group = new THREE.Group();
  private dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private land: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private water: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  private sig = '';

  constructor(sunDir: THREE.Vector3) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(400, 32, 16),
      new THREE.ShaderMaterial({
        ...DOME,
        uniforms: {
          uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSun: { value: new THREE.Color() },
          uSunDir: { value: sunDir.clone().normalize() }, uSunK: { value: 1 },
        },
        side: THREE.BackSide, depthWrite: false,
      }),
    );
    this.dome.frustumCulled = false; // it is wherever the camera is
    this.dome.renderOrder = -10;
    const land = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    farFog(land);
    this.land = new THREE.Mesh(new THREE.BufferGeometry(), land);
    this.land.visible = false;
    const water = new THREE.MeshStandardMaterial({ color: '#2b6f8c', roughness: 0.18, metalness: 0.05 });
    farFog(water);
    this.water = new THREE.Mesh(new THREE.CircleGeometry(RING.outer, 96).rotateX(-Math.PI / 2), water);
    this.water.position.y = -0.35;
    this.water.visible = false;
    this.group.add(this.dome, this.land, this.water);
  }

  /** The sky's colours: overhead, at the horizon, and the sun's (none in a cave or a room). */
  setSky(top: string, horizon: string, sun: string, sunK: number): void {
    const u = this.dome.material.uniforms;
    u.uTop.value.set(top);
    u.uHorizon.value.set(horizon);
    u.uSun.value.set(sun);
    u.uSunK.value = sunK;
  }

  /** Lay the land around the table again, if the world or the season has changed. */
  setWorld(w: WorldId, season: Season, seed = 1): void {
    const sig = `${w}|${season}|${seed}`;
    if (sig === this.sig) return;
    this.sig = sig;
    const ring = buildRing(w, season, seed);
    this.land.geometry.dispose();
    const g = new THREE.BufferGeometry();
    if (ring) {
      g.setAttribute('position', new THREE.BufferAttribute(ring.positions, 3));
      // The ring's colours are written as sRGB; the renderer works in linear light.
      const c = ring.colors, col = new THREE.Color();
      for (let i = 0; i < c.length; i += 3) { col.setRGB(c[i], c[i + 1], c[i + 2], THREE.SRGBColorSpace); c[i] = col.r; c[i + 1] = col.g; c[i + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.setIndex(new THREE.BufferAttribute(ring.index, 1));
      g.computeVertexNormals();
      g.computeBoundingSphere();
    }
    this.land.geometry = g;
    this.land.visible = !!ring;
    const water = waterColour(w);
    this.water.visible = !!water;
    if (water) this.water.material.color.set(water);
  }
}
