// Living backdrop: a rainy city that moves between night, dawn and day with the game.
import * as THREE from 'three';
const MOODS = { // sky top, sky bottom, windows lit, rain, red wash
  lobby: ['#090b16', '#3a2230', 1, .7, 0], night: ['#03040b', '#131c3d', .8, 1, 0], day: ['#1d2436', '#9a6a4c', .35, .15, 0], trial: ['#0d0508', '#5b1420', .55, .4, 1], town: ['#24405f', '#f0a860', .2, 0, 0], mafia: ['#0a0205', '#7a0f1c', .9, .8, 1] };
export class City {
  constructor(canvas) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); this.gl.setPixelRatio(Math.min(devicePixelRatio, 1.25));
    this.sc = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(48, 1, .1, 400); this.cur = this.parse(MOODS.lobby); this.goal = this.parse(MOODS.lobby); this.flash = 0; this.mx = this.my = 0;
    this.u = { uT: { value: 0 }, uTop: { value: this.cur[0] }, uBot: { value: this.cur[1] }, uLit: { value: 1 }, uRed: { value: 0 }, uFlash: { value: 0 } };
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,1.,1.); }',
      fragmentShader: `varying vec2 v; uniform vec3 uTop,uBot; uniform float uT,uFlash; float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
       void main(){ float c=n(v*vec2(3.,6.)+uT*.02)*.6+n(v*vec2(8.,14.)-uT*.03)*.4; vec3 o=mix(uBot,uTop,smoothstep(.25,.95,v.y+c*.18)); float d=distance(v*vec2(1.7,1.),vec2(1.28,.80)); o+=vec3(1.,.9,.72)*(smoothstep(.052,.048,d)*.75+.10*exp(-d*7.)); o+=uFlash*vec3(.5,.55,.8)*(.4+c); gl_FragColor=vec4(o,1.); }` }));
    sky.frustumCulled = false; sky.renderOrder = -1; this.sc.add(sky);
    const N = 420, g = new THREE.BoxGeometry(1, 1, 1), m = new THREE.ShaderMaterial({ uniforms: this.u,
      vertexShader: 'varying vec3 w; varying vec3 n; flat varying float s; varying float d; void main(){ vec4 p=instanceMatrix*vec4(position,1.); w=p.xyz; n=normal; s=fract(sin(instanceMatrix[3].x*12.9+instanceMatrix[3].z*78.2)*43758.); vec4 q=modelViewMatrix*p; d=-q.z; gl_Position=projectionMatrix*q; }',
      fragmentShader: `varying vec3 w; varying vec3 n; flat varying float s; varying float d; uniform vec3 uBot,uTop; uniform float uLit,uT,uRed,uFlash; float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*45758.5);}
       void main(){ vec3 c=mix(vec3(.018,.02,.034),uTop*.55,.4)+uFlash*.12; if(abs(n.y)<.5){ vec2 g=vec2((abs(n.x)>.5?w.z:w.x)*2.1,w.y*1.6); vec2 i=floor(g+.001),f=fract(g+.001); float r=h(i+floor(s*97.)); float on=step(1.-.34*uLit,r)*step(.02,fract(r*91.+uT*.006*step(.97,fract(r*7.)))); float win=step(.24,f.x)*step(f.x,.76)*step(.24,f.y)*step(f.y,.8); c+=on*win*mix(vec3(1.,.66,.28),vec3(1.,.2,.16),uRed*.7)*(.12+.42*fract(r*13.))*(1.-smoothstep(45.,110.,d)); } gl_FragColor=vec4(mix(c,uBot,1.-exp(-d*d*.00013)),1.); }` });
    const im = new THREE.InstancedMesh(g, m, N), o = new THREE.Object3D();
    for (let i = 0; i < N; i++) { const z = -38 - Math.random() * 120, side = Math.random() < .5 ? -1 : 1, gap = 3 + Math.random() * (14 - z * .62), h = 7 + Math.random() ** 2 * 24; o.position.set(side * gap, h / 2 - 7, z); o.scale.set(2.5 + Math.random() * 4, h, 2.5 + Math.random() * 4); o.updateMatrix(); im.setMatrixAt(i, o.matrix); } im.frustumCulled = false; this.sc.add(im);
    const R = 1400, a = new Float32Array(R * 6); for (let i = 0; i < R; i++) { const x = (Math.random() - .5) * 44, y = Math.random() * 30 - 10, z = -3 - Math.random() * 34, l = .5 + Math.random() * .6; a.set([x, y, z, x + .05, y + l, z], i * 6); }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(a, 3)); this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: '#a9c0e8', transparent: true, opacity: .25 })); this.rain2 = this.rain.clone(); this.sc.add(this.rain, this.rain2);
    addEventListener('resize', () => this.size()); this.size(); addEventListener('pointermove', e => { this.mx = e.clientX / innerWidth - .5; this.my = e.clientY / innerHeight - .5; });
  }
  parse(m) { return [new THREE.Color(m[0]).convertLinearToSRGB(), new THREE.Color(m[1]).convertLinearToSRGB(), ...m.slice(2)]; }
  mood(k) { this.goal = this.parse(MOODS[k] || MOODS.day); }
  bolt() { this.flash = 1; }
  size() { this.gl.setSize(innerWidth, innerHeight, false); this.cam.aspect = innerWidth / innerHeight; this.cam.updateProjectionMatrix(); }
  draw(t, dt) {
    const k = 1 - Math.exp(-dt * 1.3), c = this.cur, g = this.goal; c[0].lerp(g[0], k); c[1].lerp(g[1], k); for (let i = 2; i < 5; i++) c[i] += (g[i] - c[i]) * k;
    this.flash *= Math.exp(-dt * 5); this.u.uT.value = t; this.u.uLit.value = c[2]; this.u.uRed.value = c[4]; this.u.uFlash.value = this.flash * (Math.random() < .3 ? .3 : 1);
    this.rain.material.opacity = .3 * c[3]; this.rain.position.y = -((t * 26) % 30); this.rain2.position.y = this.rain.position.y + 30; this.rain.visible = this.rain2.visible = c[3] > .02;
    this.cam.position.set(Math.sin(t * .05) * 1.6 + this.mx * 1.6, 1.2 + Math.sin(t * .07) * .5 - this.my, 4); this.cam.lookAt(this.mx * 3, 2.2, -40); this.gl.render(this.sc, this.cam);
  }
}
