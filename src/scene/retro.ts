import * as THREE from 'three';
import type { DisposableBag } from './utils';

// Project in model space before batching. The grain stays attached to moving
// vehicles, and a wall retains its mortar courses after rotation and merging.
export function prepareSurfaces(scene: THREE.Scene, dynamic = false) {
  scene.traverse(node => {
    if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)) return;
    const g = node.geometry as THREE.BufferGeometry;
    if (g.hasAttribute('harbourUV')) return;
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    if (!n || !p) return;
    const uv = new Float32Array(p.count * 3);
    const box = g instanceof THREE.BoxGeometry ? g.parameters : null;
    const wall = box && box.height >= 1.65 && Math.max(box.width,box.depth) >= 2;
    const timber = box && Math.max(box.width,box.depth) > .6 && Math.min(box.width,box.depth)<.6;
    const roof = box && box.height < .45 && Math.max(box.width,box.depth) >= 2 && Math.abs(node.rotation.x)+Math.abs(node.rotation.z) > .15;
    const surface = dynamic ? 5 : node.name === 'harbour-sea' ? 4 : node.name === 'harbour-road' ? 2 :
      node.name === 'timber-deck' ? 1 : roof ? 3 : wall ? 0 : timber ? 1 : 5;
    for(let i=0;i<p.count;i++){
      const x = Math.abs(n.getX(i)), y = Math.abs(n.getY(i)), z = Math.abs(n.getZ(i));
      const top = y > x && y > z;
      uv[i*3] = !top && x>z ? p.getZ(i) : p.getX(i);
      uv[i*3+1] = top ? -p.getZ(i) : p.getY(i);
      uv[i*3+2] = surface;
    }
    g.setAttribute('harbourUV',new THREE.BufferAttribute(uv,3));
  });
}

const grain = `
if (retroOn > 0.5) {
  float id = floor(vHarbour.z + .5);
  vec2 st = vHarbour.xy;
  float strength = 1.;
  if (id == 4.) {
    st *= vec2(.14, .78);
    st.x += sin(st.y*.9+harbourTime)*.06;
    st.y += harbourTime*.065;
    diffuseColor.rgb = vec3(.065,.15,.26);
    id = 2.;
    strength = 2.25;
  } else if (id == 5.) {
    st *= 1.35;
    id = 2.;
    strength = .67;
  } else {
    st *= id == 1. ? .5 : .29;
    if (id == 2.) diffuseColor.rgb *= vec3(1.04,.92,.94);
  }
  // Sample cell centres, keeping derivatives continuous through tile seams.
  vec2 atlas = vec2(mod(id,2.),1.-floor(id*.5));
  vec2 cell = (floor(fract(st)*96.)+.5)/96.;
  float texel = textureGrad(harbourMap, (atlas+cell)*.5, dFdx(st)*.5,dFdy(st)*.5).r;
  if(vHarbour.z>3.5 && vHarbour.z<4.5){
    vec2 ripple=floor(st*vec2(24.,12.));
    float wave=fract(sin(dot(ripple,vec2(73.3,9.31)))*479.7);
    float nearWater = 1.-smoothstep(8.,48.,length(vViewPosition));
    texel+=nearWater*(.09*(wave-.5)+.16*smoothstep(.95,1.,wave));
  }
  float detail = clamp(1.+(texel-.39)*strength*3.3,.26,1.85);
  diffuseColor.rgb *= detail;
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.3,.59,.11))),.14);
}
`;

export function harbourLook(scene: THREE.Scene, bag: DisposableBag, room: THREE.Scene) {
  prepareSurfaces(room);
  prepareSurfaces(scene,true);
  const loader = new THREE.TextureLoader();
  const enabled = {value:0}, clock = {value:0};
  const tiles = bag.add(loader.load(new URL('./harbour.png',import.meta.url).href));
  tiles.minFilter = THREE.LinearMipMapLinearFilter;
  const sky = bag.add(loader.load(new URL('./sky.png',import.meta.url).href));
  sky.colorSpace = THREE.SRGBColorSpace;
  sky.wrapS = THREE.MirroredRepeatWrapping;
  const done = new Set<THREE.Material>();
  for (const space of [scene,room]) space.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || done.has(obj.material)) return;
    const mat = obj.material;
    if (obj.name === 'harbour-sky' && mat instanceof THREE.MeshBasicMaterial) {
      mat.customProgramCacheKey=()=> 'harbour-sky';
      mat.onBeforeCompile = shader => {
        shader.uniforms.retroOn=enabled;
        shader.uniforms.cloudMap={value:sky};
        shader.vertexShader='varying vec3 dome;\n'+shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ndome = position;');
        shader.fragmentShader='varying vec3 dome; uniform float retroOn; uniform sampler2D cloudMap;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
          vec3 dir = normalize(dome);
          vec2 skyUV = vec2(atan(dir.z,dir.x)*.63662,clamp(.10+dir.y*1.85,.01,.99));
          skyUV.x += .28 + dir.y*.11;
          vec3 clouds = textureLod(cloudMap,skyUV,1.6).rgb;
          vec3 overlay = textureLod(cloudMap,vec2(skyUV.x*1.5+.35,skyUV.y),1.8).rgb;
          clouds = mix(clouds,overlay,.5);
          clouds = mix(vec3(.68,.45,.43),clouds,smoothstep(-.02,.12,dir.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, clouds * mix(diffuse,vec3(1.),.52) * vec3(.85,.95,1.08) * min(1.,diffuse.r*2.2),retroOn);
        `);
      };
    } else if (mat instanceof THREE.MeshStandardMaterial && obj.geometry.hasAttribute('harbourUV')) {
      mat.customProgramCacheKey=()=> 'harbour-finish';
      mat.onBeforeCompile = shader => {
        shader.uniforms.retroOn=enabled;
        shader.uniforms.harbourTime=clock;
        shader.uniforms.harbourMap={value:tiles};
        shader.vertexShader='attribute vec3 harbourUV; varying vec3 vHarbour;\n'+shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvHarbour=harbourUV;');
        shader.fragmentShader='varying vec3 vHarbour; uniform float retroOn, harbourTime; uniform sampler2D harbourMap;\n'+shader.fragmentShader
          .replace('#include <color_fragment>', '#include <color_fragment>\n'+grain)
          .replace('#include <fog_fragment>',`#include <fog_fragment>
            if (retroOn > .5) {
              vec3 c=gl_FragColor.rgb;
              if(vHarbour.z>3.5 && vHarbour.z<4.5){
                c = mix(c,diffuseColor.rgb*1.3,.66);
                c += vec3(.19,.16,.13)*smoothstep(.28,.5,diffuseColor.b);
              }
              c += vec3(.085,.068,.125)*pow(1.-clamp(c,0.,1.),vec3(2.));
              float pattern=mod(dot(mod(floor(gl_FragCoord.xy),2.),vec2(.5,.75)),1.);
              gl_FragColor.rgb=floor(c*48.+pattern)/48.;
            }`);
      };
    }
    done.add(mat);
  });
  const fog=scene.fog instanceof THREE.Fog ? scene.fog : null;
  const near=fog?.near, far=fog?.far;
  return (retro:boolean, seconds:number) => {
    enabled.value=retro && tiles.image && sky.image ? 1 : 0;
    clock.value=seconds;
    if(fog){
      fog.near = retro ? 19 : near!;
      fog.far = retro ? 115 : far!;
      if(retro) fog.color.lerp(haze,.52);
    }
  };
}
const haze = new THREE.Color(0x9789a6);
