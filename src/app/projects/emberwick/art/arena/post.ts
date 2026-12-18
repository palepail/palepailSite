/**
 * Emberwick arena — post-processing chain:
 * RenderPass -> UnrealBloomPass -> "lens" ShaderPass (tilt-shift, fringe, grade, vignette, grain)
 * -> OutputPass (ACES filmic + sRGB).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const LENS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const LENS_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uFocusY;
uniform float uFocusBand;
uniform float uBlur;
uniform float uVignette;
uniform float uSaturation;
uniform float uGrain;
uniform float uFringe;
uniform vec3 uShadowTint;
uniform vec3 uHighTint;
varying vec2 vUv;

float lHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}

void main() {
  vec2 uv = vUv;
  vec2 px = 1.0 / uResolution;
  vec3 col = texture2D( tDiffuse, uv ).rgb;
  float amt = 0.0;

  #ifdef TILT_SHIFT
    // blur grows away from a horizontal focus band: sells the miniature scale
    float dist = abs( uv.y - uFocusY );
    amt = smoothstep( uFocusBand, uFocusBand + 0.42, dist );
    float rad = amt * uBlur;
    // No early-out on purpose: texture taps inside divergent flow control upset some HLSL
    // translators (ANGLE/D3D). With rad == 0 every tap lands on the centre texel.
    float rot = lHash( gl_FragCoord.xy ) * 6.2831853;
    vec3 acc = col;
    for ( int i = 0; i < 12; i ++ ) {
      float fi = float( i ) + 0.5;
      float rr = sqrt( fi / 12.0 ) * rad;
      float th = fi * 2.39996323 + rot;
      acc += texture2D( tDiffuse, uv + vec2( cos( th ), sin( th ) ) * rr * px ).rgb;
    }
    col = acc / 13.0;
  #endif

  // very slight chromatic fringe toward the edges
  vec2 c = uv - vec2( 0.5 );
  float e = dot( c, c );
  float fr = uFringe * e;
  float fw = 0.7 * ( 1.0 - amt );
  col.r = mix( col.r, texture2D( tDiffuse, uv + c * fr ).r, fw );
  col.b = mix( col.b, texture2D( tDiffuse, uv - c * fr ).b, fw );

  // grade: saturation, then warm/cool split-tone
  float l = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
  col = mix( vec3( l ), col, uSaturation );
  float t = smoothstep( 0.0, 0.55, l );
  col *= mix( uShadowTint, uHighTint, t );

  // vignette
  float vg = smoothstep( 0.3, 1.05, length( c * vec2( 1.0, 0.9 ) ) * 1.5 );
  col *= 1.0 - uVignette * vg;

  // animated film grain (scene-linear, so keep it proportional with a tiny floor)
  float n = lHash( gl_FragCoord.xy + vec2( uTime * 61.7, uTime * 37.3 ) ) - 0.5;
  col = max( col + n * uGrain * ( 0.0035 + 0.09 * l ), vec3( 0.0 ) );

  gl_FragColor = vec4( col, 1.0 );
}
`;

export class Post {
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly lens: ShaderPass;
  private readonly renderPass: RenderPass;
  private readonly output: OutputPass;
  private readonly lensMat: THREE.ShaderMaterial;
  private samples = -1;
  private tilt = true;
  private disposed = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) {
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 0 });
    this.samples = 0;
    this.composer = new EffectComposer(renderer, rt);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.62, 1.0);
    this.composer.addPass(this.bloom);

    this.lensMat = new THREE.ShaderMaterial({
      name: 'EmberwickLens',
      defines: { TILT_SHIFT: 1 },
      uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uFocusY: { value: 0.45 },
        uFocusBand: { value: 0.16 },
        uBlur: { value: 5 },
        uVignette: { value: 0.55 },
        uSaturation: { value: 1 },
        uGrain: { value: 1 },
        uFringe: { value: 0.012 },
        uShadowTint: { value: new THREE.Color(1, 1, 1) },
        uHighTint: { value: new THREE.Color(1, 1, 1) },
      },
      vertexShader: LENS_VERT,
      fragmentShader: LENS_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.lens = new ShaderPass(this.lensMat);
    this.composer.addPass(this.lens);

    this.output = new OutputPass();
    this.composer.addPass(this.output);
  }

  get uniforms(): { [name: string]: THREE.IUniform } {
    return this.lensMat.uniforms;
  }

  setTiltShift(on: boolean): void {
    if (on === this.tilt) return;
    this.tilt = on;
    if (on) this.lensMat.defines = { TILT_SHIFT: 1 };
    else this.lensMat.defines = {};
    this.lensMat.needsUpdate = true;
  }

  /**
   * @param width CSS px
   * @param height CSS px
   * @param pixelRatio effective (already clamped) device pixel ratio
   * @param samples MSAA samples for the scene buffers (0 = off)
   * @param halfBloom render bloom at half its usual resolution
   */
  setSize(width: number, height: number, pixelRatio: number, samples: number, halfBloom: boolean): void {
    const pw = Math.max(1, Math.round(width * pixelRatio));
    const ph = Math.max(1, Math.round(height * pixelRatio));
    if (samples !== this.samples) {
      this.samples = samples;
      this.composer.reset(new THREE.WebGLRenderTarget(pw, ph, { type: THREE.HalfFloatType, samples }));
    }
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    if (halfBloom) this.bloom.setSize(Math.max(2, pw / 2), Math.max(2, ph / 2));
    (this.lensMat.uniforms['uResolution'].value as THREE.Vector2).set(pw, ph);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.bloom.dispose();
    this.lens.dispose();
    this.output.dispose();
    this.renderPass.dispose();
    this.composer.dispose();
    this.renderer.setRenderTarget(null);
  }
}
