/**
 * The 3D picture of one loaded container.
 *
 * Plain three.js behind a small interface, so React decides what to show and this only
 * draws it. Nothing runs between changes: a frame is drawn when something moves, which is
 * what keeps a phone cool with the screen open.
 *
 * This module is the only importer of three.js and is itself loaded on demand, so nobody
 * pays for it until they open the loading view.
 *
 * Plan axes (cm): x to the doors, y across, z up. Scene axes (m): x, z, y.
 */
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide,
  EdgesGeometry, HemisphereLight, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, Sprite,
  SpriteMaterial, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const M = 0.01;
/** Outlines beyond this many cartons cost more memory than they help. */
const MAX_OUTLINED = 60_000;
const WOOD = '#b08a5a';

/** The 12 edges of a unit box, as 24 corner positions. */
const CORNERS = [
  [0, 0, 0, 1, 0, 0], [0, 1, 0, 1, 1, 0], [0, 0, 1, 1, 0, 1], [0, 1, 1, 1, 1, 1],
  [0, 0, 0, 0, 1, 0], [1, 0, 0, 1, 1, 0], [0, 0, 1, 0, 1, 1], [1, 0, 1, 1, 1, 1],
  [0, 0, 0, 0, 0, 1], [1, 0, 0, 1, 0, 1], [0, 1, 0, 0, 1, 1], [1, 1, 0, 1, 1, 1],
].flat();

const THEMES = {
  light: { line: '#3b3733', frame: '#57504a', floor: '#e2ded7', muted: '#d5d0c8', text: '#57504a' },
  dark: { line: '#100f0d', frame: '#a09890', floor: '#2b2825', muted: '#3d3935', text: '#cdc7bd' },
};

export class LoadScene {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{dark?: boolean, onPick?: (carton: object|null) => void}} [opts]
   * @throws When the browser has no WebGL. The caller shows the plan as text instead.
   */
  constructor(canvas, { dark = false, onPick = null } = {}) {
    this.theme = dark ? THEMES.dark : THEMES.light;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(32, 1, 0.1, 200);
    this.scene.add(new HemisphereLight('#ffffff', '#b9b2a8', 2.1));
    // Travels with the viewer, so the faces in view are always told apart.
    const lamp = new DirectionalLight('#ffffff', 1.5);
    lamp.position.set(-0.6, 1, 0.8);
    this.camera.add(lamp);
    this.scene.add(this.camera);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.maxPolarAngle = Math.PI / 2; // never from under the floor
    this.controls.addEventListener('change', () => this.draw());
    // Once turned by hand, a resize must not snap the view back.
    this.controls.addEventListener('start', () => { this.moved = true; });

    this.content = [];
    this.cartons = [];
    this.colors = new Map();
    this.highlighted = null;
    this.onPick = onPick;

    /* A tap picks a carton; a drag turns the view. */
    let down = null;
    this.onDown = (e) => { down = [e.clientX, e.clientY]; };
    this.onUp = (e) => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.pick(e);
      down = null;
    };
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointerup', this.onUp);
    this.canvas = canvas;
  }

  draw() {
    this.renderer.render(this.scene, this.camera);
  }

  resize(width, height) {
    if (!(width > 0 && height > 0)) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.bin && !this.moved) this.view(this.lastView || 'corner');
    else this.draw();
  }

  clear() {
    for (const object of this.content) {
      this.scene.remove(object);
      object.geometry?.dispose();
      object.material?.map?.dispose();
      object.material?.dispose();
      object.dispose?.();
    }
    this.content = [];
    this.mesh = this.outline = this.baseMesh = null;
  }

  add(object) {
    this.scene.add(object);
    this.content.push(object);
    return object;
  }

  /**
   * Show a container's contents.
   *
   * @param {{l: number, w: number, h: number}} bin
   * @param {{cartons: object[], bases: object[]}} contents - In loading order.
   * @param {Map<string, string>} colors - Shipment line → colour.
   */
  show(bin, { cartons, bases }, colors) {
    const firstTime = !this.bin || this.bin.l !== bin.l || this.bin.h !== bin.h || this.bin.w !== bin.w;
    this.clear();
    this.bin = bin;
    this.cartons = cartons;
    this.bases = bases;
    this.colors = colors;
    const [L, W, H] = [bin.l * M, bin.w * M, bin.h * M];

    /* ── The container: floor, closed end, and edges ── */
    const floor = this.add(
      new Mesh(new BoxGeometry(L, 0.04, W), new MeshLambertMaterial({ color: this.theme.floor }))
    );
    floor.position.set(L / 2, -0.025, W / 2);
    const back = this.add(
      new Mesh(
        new PlaneGeometry(W, H),
        new MeshBasicMaterial({ color: this.theme.frame, transparent: true, opacity: 0.14, side: DoubleSide, depthWrite: false })
      )
    );
    back.rotation.y = Math.PI / 2;
    back.position.set(0, H / 2, W / 2);
    const shell = new BoxGeometry(L, H, W);
    const frame = this.add(
      new LineSegments(new EdgesGeometry(shell), new LineBasicMaterial({ color: this.theme.frame }))
    );
    shell.dispose();
    frame.position.set(L / 2, H / 2, W / 2);
    this.add(this.label('DOORS', L + 0.45, 0.12, W / 2));

    /* ── Cargo ── */
    this.mesh = this.boxes(cartons, new Color('#ffffff'));
    this.baseMesh = bases.length > 0 ? this.boxes(bases, new Color(WOOD)) : null;
    if (cartons.length <= MAX_OUTLINED) this.outline = this.add(this.outlines(cartons));
    this.paint();
    this.setStep(Infinity, false);
    if (firstTime) {
      this.moved = false;
      this.view('corner');
    } else {
      this.draw();
    }
  }

  /** One instanced mesh for a list of boxes. */
  boxes(list, color) {
    const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), Math.max(1, list.length));
    const at = new Matrix4();
    list.forEach((b, i) => {
      at.makeScale(b.l * M, b.h * M, b.w * M);
      at.setPosition((b.x + b.l / 2) * M, (b.z + b.h / 2) * M, (b.y + b.w / 2) * M);
      mesh.setMatrixAt(i, at);
      mesh.setColorAt(i, color);
    });
    mesh.frustumCulled = false;
    return this.add(mesh);
  }

  outlines(list) {
    const points = new Float32Array(list.length * CORNERS.length);
    list.forEach((b, i) => {
      for (let c = 0; c < CORNERS.length; c += 3) {
        const o = i * CORNERS.length + c;
        points[o] = (b.x + CORNERS[c] * b.l) * M;
        points[o + 1] = (b.z + CORNERS[c + 1] * b.h) * M;
        points[o + 2] = (b.y + CORNERS[c + 2] * b.w) * M;
      }
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(points, 3));
    const lines = new LineSegments(geometry, new LineBasicMaterial({ color: this.theme.line }));
    lines.frustumCulled = false;
    return lines;
  }

  label(text, x, y, z) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.font = 'bold 40px "Inter Variable", sans-serif';
    ctx.fillStyle = this.theme.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 34);
    const sprite = new Sprite(new SpriteMaterial({ map: new CanvasTexture(canvas), depthTest: false }));
    sprite.scale.set(1.2, 0.3, 1);
    sprite.position.set(x, y, z);
    return sprite;
  }

  /** Colour every carton, greying the rest when one line is singled out. */
  paint() {
    const color = new Color();
    this.cartons.forEach((c, i) => {
      const faded = this.highlighted !== null && c.key !== this.highlighted;
      this.mesh.setColorAt(i, color.set(faded ? this.theme.muted : this.colors.get(c.key)));
    });
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  highlight(key) {
    this.highlighted = key;
    if (!this.mesh) return;
    this.paint();
    this.draw();
  }

  /** Show only what is loaded after this many steps. */
  setStep(steps, redraw = true) {
    if (!this.mesh) return;
    const upTo = (list) => {
      const i = list.findIndex((b) => b.step >= steps);
      return i === -1 ? list.length : i;
    };
    const n = upTo(this.cartons);
    this.mesh.count = n;
    this.outline?.geometry.setDrawRange(0, n * 24);
    if (this.baseMesh) this.baseMesh.count = upTo(this.bases);
    if (redraw) this.draw();
  }

  /** Stand back far enough to see the whole container from one of the set directions. */
  view(name) {
    const { l, w, h } = this.bin;
    const centre = new Vector3(l / 2, h / 2, w / 2).multiplyScalar(M);
    const direction = {
      corner: new Vector3(0.75, 0.62, 1),
      side: new Vector3(0, 0.02, 1),
      top: new Vector3(0, 1, 0.001),
      doors: new Vector3(1, 0.12, 0.0001),
    }[name].normalize();

    /* Measured by projecting the corners, not from a bounding sphere: a 12 m container is
       five times longer than it is wide, and a sphere leaves it a thin strip. */
    this.camera.position.copy(centre).add(direction);
    this.camera.lookAt(centre);
    this.camera.updateMatrixWorld();
    const inverse = this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * this.camera.aspect;
    let back = 0;
    for (const x of [0, l + 60]) for (const y of [0, h]) for (const z of [0, w]) {
      const p = new Vector3(x, y, z).multiplyScalar(M).applyMatrix4(inverse);
      back = Math.max(back, Math.abs(p.x) / tanH + p.z, Math.abs(p.y) / tanV + p.z);
    }
    this.camera.position.copy(centre).addScaledVector(direction, 1 + back * 1.06);
    this.controls.target.copy(centre);
    this.lastView = name;
    this.moved = false;
    this.controls.update();
    this.draw();
  }

  pick(e) {
    if (!this.onPick || !this.mesh) return;
    const r = this.canvas.getBoundingClientRect();
    const at = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    const ray = new Raycaster();
    ray.setFromCamera(at, this.camera);
    this.mesh.computeBoundingSphere();
    const hit = ray.intersectObject(this.mesh)[0];
    this.onPick(hit ? this.cartons[hit.instanceId] : null);
  }

  /** The current picture as a PNG on a plain background. */
  async picture(background) {
    this.draw();
    const { width, height } = this.canvas;
    const flat = document.createElement('canvas');
    flat.width = width;
    flat.height = height;
    const ctx = flat.getContext('2d');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(this.canvas, 0, 0);
    return new Promise((resolve) => flat.toBlob(resolve, 'image/png'));
  }

  dispose() {
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.controls.dispose();
    this.clear();
    this.renderer.dispose();
  }
}
