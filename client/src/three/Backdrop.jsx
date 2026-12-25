import React, { useEffect, useRef } from 'react';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, Group, IcosahedronGeometry, LineBasicMaterial, LineSegments,
  Mesh, MeshBasicMaterial, NormalBlending, PerspectiveCamera, Points, PointsMaterial, Scene, WebGLRenderer,
} from 'three';
import { onThemeChange, reducedMotion, themeColor } from './theme';

const FRAME_MS = 1000 / 30;

/**
 * The moving network behind every screen: points and the links between near ones, with a few wireframe
 * solids, drifting and leaning towards the pointer. `hero` is the bigger, brighter one on the sign-in screen.
 * It sits behind the page, takes no clicks, runs at 30 frames a second and stops when the tab is hidden.
 */
const Backdrop = ({ hero = false }) => {
  const host = useRef(null);

  useEffect(() => {
    const el = host.current;
    let renderer;
    try {
      renderer = new WebGLRenderer({ antialias: hero, alpha: true, powerPreference: 'low-power' });
    } catch {
      return undefined; // the CSS light behind the page is still there
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, hero ? 2 : 1.25));
    el.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(55, 1, 0.1, 200);
    camera.position.z = hero ? 30 : 38;

    const small = window.innerWidth < 768;
    const count = (hero ? 170 : 90) / (small ? 2 : 1) | 0;
    const spread = hero ? [44, 34, 22] : [90, 56, 30];
    const nodes = Array.from({ length: count }, () => spread.map((s) => (Math.random() - 0.5) * s));
    const joins = [];
    const reach = hero ? 8 : 13;
    nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => {
      if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < reach) joins.push(...a, ...b);
    }));

    const net = new Group();
    const dots = new BufferGeometry();
    dots.setAttribute('position', new BufferAttribute(new Float32Array(nodes.flat()), 3));
    const lines = new BufferGeometry();
    lines.setAttribute('position', new BufferAttribute(new Float32Array(joins), 3));
    const dotMaterial = new PointsMaterial({ size: hero ? 0.32 : 0.34, transparent: true });
    const lineMaterial = new LineBasicMaterial({ transparent: true });
    net.add(new Points(dots, dotMaterial), new LineSegments(lines, lineMaterial));

    const solid = new IcosahedronGeometry(1, 0);
    const shapes = (hero ? [[0, 0, 0, 7.5], [-13, 8, -6, 2.2], [12, -9, 2, 1.8]] : [[30, 14, -12, 5], [-34, -16, -8, 3.5], [8, -22, -16, 4]])
      .map(([x, y, z, size], i) => {
        const mesh = new Mesh(solid, new MeshBasicMaterial({ wireframe: true, transparent: true }));
        mesh.position.set(x, y, z);
        mesh.scale.setScalar(size);
        mesh.userData.speed = (i % 2 ? -1 : 1) * (0.00006 + i * 0.00003);
        net.add(mesh);
        return mesh;
      });
    scene.add(net);

    const paint = () => {
      const light = document.documentElement.dataset.theme === 'light';
      const blending = light ? NormalBlending : AdditiveBlending;
      const set = (material, name, opacity) => {
        material.color = new Color(themeColor(name));
        material.opacity = opacity * (light ? 0.8 : 1);
        material.blending = blending;
        material.depthWrite = false;
        material.needsUpdate = true;
      };
      set(dotMaterial, 'ice', hero ? 0.95 : 0.6);
      set(lineMaterial, 'ice', hero ? 0.22 : 0.1);
      shapes.forEach((m, i) => set(m.material, ['signal', 'pending', 'ice'][i % 3], hero ? (i ? 0.45 : 0.3) : 0.13));
    };

    const pointer = { x: 0, y: 0 };
    const still = reducedMotion();
    let frame = 0;
    let last = 0;
    const draw = (now = 0) => {
      frame = still ? 0 : requestAnimationFrame(draw);
      if (!still && now - last < FRAME_MS) return;
      last = now;
      net.rotation.y = still ? 0.2 : Math.sin(now * 0.00004) * 0.5 + pointer.x * 0.22;
      net.rotation.x = still ? 0.05 : Math.sin(now * 0.000027) * 0.14 + pointer.y * 0.14;
      shapes.forEach((m) => { m.rotation.x = now * m.userData.speed; m.rotation.y = now * m.userData.speed * 1.6; });
      renderer.render(scene, camera);
    };
    const redraw = () => { if (still) draw(); };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      redraw();
    };
    const onMove = (e) => {
      pointer.x = e.clientX / window.innerWidth - 0.5;
      pointer.y = e.clientY / window.innerHeight - 0.5;
    };
    const onHidden = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!document.hidden) draw(performance.now());
    };

    paint();
    const sizes = new ResizeObserver(resize);
    sizes.observe(el);
    const stopTheme = onThemeChange(() => { paint(); redraw(); });
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('visibilitychange', onHidden);
    draw(performance.now());

    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      stopTheme();
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', onHidden);
      [dots, lines, solid].forEach((g) => g.dispose());
      [dotMaterial, lineMaterial, ...shapes.map((m) => m.material)].forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [hero]);

  return <div ref={host} aria-hidden="true" className={hero ? 'backdrop3d-hero' : 'backdrop3d'} />;
};

export default Backdrop;
