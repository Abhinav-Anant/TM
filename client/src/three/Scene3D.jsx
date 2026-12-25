import React, { useEffect, useRef, useState } from 'react';
import {
  AmbientLight, BoxGeometry, BufferGeometry, CylinderGeometry, DirectionalLight, EdgesGeometry, Group, Line,
  LineBasicMaterial, LineDashedMaterial, LineSegments, Mesh, MeshStandardMaterial, ConeGeometry, PerspectiveCamera,
  Raycaster, Scene, SphereGeometry, Vector2, Vector3, WebGLRenderer, Box3,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { onThemeChange, reducedMotion, themeColor } from './theme';

// Unit shapes, shared by every scene and scaled per item.
const SHAPES = {
  box: new BoxGeometry(1, 1, 1),
  disc: new CylinderGeometry(0.5, 0.5, 1, 40),
  ball: new SphereGeometry(0.5, 32, 24),
};
const EDGES = { box: new EdgesGeometry(SHAPES.box), disc: new EdgesGeometry(SHAPES.disc, 40), ball: null };
const ARROW = new ConeGeometry(0.14, 0.34, 12);

/**
 * Draws the items and links from layouts.js. Text is HTML laid over the canvas, so it stays sharp,
 * themed and readable. It redraws only when something moves, so an idle scene costs nothing.
 */
const Scene3D = ({ scene, onPick, height = 360, label, view = [0.55, 0.75, 1] }) => {
  const host = useRef(null);
  const tags = useRef(new Map());
  const pick = useRef(onPick);
  const api = useRef(null);
  const [hover, setHover] = useState(null); // { text, x, y }
  const [failed, setFailed] = useState(false);
  useEffect(() => { pick.current = onPick; });

  // The renderer and camera live as long as the component; data changes only swap the objects.
  useEffect(() => {
    const el = host.current;
    let renderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return undefined;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    el.prepend(canvas);

    const world = new Scene();
    const camera = new PerspectiveCamera(32, 1, 0.1, 2000);
    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(6, 12, 8);
    world.add(new AmbientLight(0xffffff, 1.5), sun);
    const content = new Group();
    world.add(content);

    const controls = new OrbitControls(camera, canvas);
    controls.enableZoom = false; // the wheel must keep scrolling the page; + and - zoom instead
    controls.enablePan = false;
    controls.maxPolarAngle = Math.PI * 0.47;
    // A finger moving up or down scrolls the page, sideways turns the scene.
    canvas.style.touchAction = 'pan-y';

    const state = { renderer, world, camera, controls, content, meshes: [], labels: [], frame: 0, pulse: false, visible: true, grow: 1 };
    const point = new Vector3();

    const draw = (now = 0) => {
      state.frame = 0;
      if (state.grow < 1) {
        state.grow = Math.min(1, (now - state.began) / 650);
        const t = 1 - (1 - state.grow) ** 3;
        content.scale.y = Math.max(0.001, t);
      }
      if (state.pulse) {
        const glow = 0.25 + 0.25 * Math.sin(now / 320);
        state.meshes.forEach((m) => { if (m.userData.item.pulse) m.material.emissiveIntensity = glow; });
      }
      renderer.render(world, camera);
      const { clientWidth: w, clientHeight: h } = el;
      for (const { id, at } of state.labels) {
        const node = tags.current.get(id);
        if (!node) continue;
        point.set(at[0], at[1] * content.scale.y, at[2]).project(camera);
        node.style.transform = `translate(-50%, -100%) translate(${((point.x + 1) / 2) * w}px, ${((1 - point.y) / 2) * h}px)`;
        node.style.visibility = point.z < 1 ? 'visible' : 'hidden';
      }
      if (state.visible && (state.pulse || state.grow < 1)) state.request();
    };
    state.request = () => { if (!state.frame) state.frame = requestAnimationFrame(draw); };

    // Distance that fits the whole scene in the box, whatever its shape.
    state.fit = () => {
      const grown = content.scale.y;
      content.scale.y = 1;
      const box = new Box3().setFromObject(content);
      content.scale.y = grown;
      if (box.isEmpty()) return;
      const centre = box.getCenter(new Vector3());
      // The nearest distance at which every corner of the scene is inside the frame, with room for the labels.
      const out = new Vector3(...state.view).normalize();
      const right = new Vector3(0, 1, 0).cross(out).normalize();
      const up = out.clone().cross(right);
      const tanY = Math.tan((camera.fov * Math.PI) / 360) * (1 - 70 / Math.max(200, el.clientHeight));
      const tanX = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect * 0.9;
      let distance = 6;
      for (let i = 0; i < 8; i += 1) {
        const p = new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(centre);
        distance = Math.max(distance, p.dot(out) + Math.abs(p.dot(up)) / tanY, p.dot(out) + Math.abs(p.dot(right)) / tanX);
      }
      // Aim a little high of centre, where the labels sit.
      centre.addScaledVector(up, distance * 0.025);
      controls.target.copy(centre);
      camera.position.copy(out.multiplyScalar(distance).add(centre));
      controls.update();
    };
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      state.fit();
      state.request();
    };

    const ray = new Raycaster();
    const under = (event) => {
      const rect = canvas.getBoundingClientRect();
      ray.setFromCamera(new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2), camera);
      return ray.intersectObjects(state.meshes, false)[0]?.object.userData.item;
    };
    let down = null;
    const onDown = (e) => { down = [e.clientX, e.clientY]; };
    const onUp = (e) => {
      // A turn of the scene is not a click.
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      const item = under(e);
      if (item?.click !== undefined) pick.current?.(item.click);
    };
    const onMove = (e) => {
      const item = under(e);
      canvas.style.cursor = item?.click !== undefined ? 'pointer' : 'grab';
      const text = item?.hover || (item?.label && item?.sub ? `${item.label}: ${item.sub}` : item?.label);
      const rect = el.getBoundingClientRect();
      setHover(text ? { text, x: e.clientX - rect.left, y: e.clientY - rect.top } : null);
    };
    const onLeave = () => setHover(null);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    controls.addEventListener('change', state.request);

    const sizes = new ResizeObserver(resize);
    sizes.observe(el);
    const seen = new IntersectionObserver(([entry]) => { state.visible = entry.isIntersecting; if (state.visible) state.request(); });
    seen.observe(el);

    state.zoom = (factor) => {
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
      controls.update();
    };
    api.current = state;

    return () => {
      cancelAnimationFrame(state.frame);
      sizes.disconnect();
      seen.disconnect();
      controls.dispose();
      content.traverse((o) => {
        o.material?.dispose();
        if (o.userData.own) o.geometry.dispose();
      });
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      api.current = null;
    };
  }, []);

  // Build the objects. Again when the theme flips, because the colours are read from it.
  const viewKey = view.join();
  useEffect(() => {
    const state = api.current;
    if (!state) return undefined;
    const build = () => {
      const { content } = state;
      content.traverse((o) => {
        o.material?.dispose();
        if (o.userData.own) o.geometry.dispose();
      });
      content.clear();
      state.meshes = [];
      state.labels = [];
      state.view = viewKey.split(',').map(Number);
      for (const item of scene.items) {
        const [w, h, d] = item.size;
        const color = themeColor(item.color);
        const material = new MeshStandardMaterial({
          color, roughness: 0.35, metalness: 0.15, emissive: color, emissiveIntensity: 0.08,
          transparent: Boolean(item.faded), opacity: item.faded ? 0.28 : 1,
        });
        const mesh = new Mesh(SHAPES[item.shape], material);
        mesh.scale.set(w, h, d);
        mesh.position.set(item.at[0], item.at[1] + h / 2, item.at[2]);
        mesh.userData.item = item;
        content.add(mesh);
        state.meshes.push(mesh);
        if (EDGES[item.shape] && scene.items.length < 200) {
          const edges = new LineSegments(EDGES[item.shape], new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22 }));
          edges.scale.copy(mesh.scale);
          edges.position.copy(mesh.position);
          content.add(edges);
        }
        if (item.label) {
          const [dx, dz] = item.labelAt || [0, 0];
          state.labels.push({ id: item.id, at: [item.at[0] + dx, item.at[1] + (item.labelAt ? 0 : h + 0.15), item.at[2] + dz] });
        }
      }
      for (const link of scene.links) {
        const from = new Vector3(...link.from);
        const to = new Vector3(...link.to);
        // An arc, so paths stay visible above the blocks they join.
        const mid = from.clone().lerp(to, 0.5).setY(1.4 + from.distanceTo(to) * 0.08);
        const points = Array.from({ length: 33 }, (_, i) => {
          const t = i / 32;
          return from.clone().multiplyScalar((1 - t) ** 2).add(mid.clone().multiplyScalar(2 * t * (1 - t))).add(to.clone().multiplyScalar(t * t));
        });
        const color = themeColor(link.color);
        const line = new Line(new BufferGeometry().setFromPoints(points), link.dashed
          ? new LineDashedMaterial({ color, dashSize: 0.3, gapSize: 0.2 })
          : new LineBasicMaterial({ color }));
        line.computeLineDistances();
        line.userData.own = true;
        content.add(line);
        if (link.arrow) {
          const head = new Mesh(ARROW, new MeshStandardMaterial({ color }));
          head.position.copy(points[27]);
          head.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), points[29].clone().sub(points[25]).normalize());
          content.add(head);
        }
      }
      state.pulse = !reducedMotion() && scene.items.some((i) => i.pulse);
      // Frame the scene when what it shows changes, not on every refresh, so a turned view stays turned.
      const key = scene.items.map((i) => i.id).join();
      if (key !== state.fitted) {
        state.fitted = key;
        content.scale.y = 1;
        state.fit();
        if (!reducedMotion()) { state.grow = 0; state.began = performance.now(); content.scale.y = 0.001; }
      }
      state.request();
    };
    build();
    return onThemeChange(build);
  }, [scene, viewKey]);

  // Labels mount after the objects are built; place them.
  useEffect(() => { api.current?.request(); });

  if (failed) return <p className="text-sm text-dusk py-6">This device cannot draw 3D. The rest of the page works as usual.</p>;

  return (
    <div ref={host} role="group" aria-label={label} className="scene3d relative w-full overflow-hidden rounded-xl" style={{ height }}>
      <div aria-hidden="true">
        {scene.items.filter((i) => i.label).map((i) => (
          <span
            key={i.id}
            ref={(node) => { if (node) tags.current.set(i.id, node); else tags.current.delete(i.id); }}
            className="scene3d-tag"
          >
            <span className="block truncate font-medium text-beam">{i.label}</span>
            {i.sub && <span className="block truncate text-dusk">{i.sub}</span>}
          </span>
        ))}
        {hover && <span className="scene3d-tip" style={{ left: hover.x, top: hover.y }}>{hover.text}</span>}
      </div>
      <div className="absolute right-2 bottom-2 flex gap-1">
        <button type="button" className="btn btn-sm" aria-label="Zoom in" onClick={() => api.current?.zoom(0.8)}>+</button>
        <button type="button" className="btn btn-sm" aria-label="Zoom out" onClick={() => api.current?.zoom(1.25)}>−</button>
        <button type="button" className="btn btn-sm" onClick={() => { api.current?.fit(); api.current?.request(); }}>Reset</button>
      </div>
    </div>
  );
};

export default Scene3D;
