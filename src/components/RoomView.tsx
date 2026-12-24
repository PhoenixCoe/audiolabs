'use client';

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { ROOM, clamp } from '../lib/acoustics';
import type { Vec } from '../lib/types';
import type { Copy } from '../lib/plan';

export interface RoomPart { id: string; name: string; width: number }

interface Props {
  parts: RoomPart[];
  positions: Record<string, Vec>;
  listener: Vec;
  yaw: number;
  playing: boolean;
  /** Where parts are right now while they move, kept outside React so it can change thirty times a second. */
  moving: { current: Map<string, Copy[]> };
  selected: string | null;
  /** How loud a part is right now, 0 to 1. */
  levelOf: (id: string) => number;
  onMove: (id: string, pos: Vec) => void;
  onSelect: (id: string | null) => void;
}

const INK = 0x171717, DEEP = 0x6b3511, WHITE = 0xffffff, GRID = 0xdcd6c9;
/** Block faces, [side, top, front]. White and grey while quiet, orange while playing. Never anything in between. */
const QUIET = [0xa29e94, WHITE, 0xe6e2d8] as const, LOUD = [DEEP, 0xb85c1e, 0x934a18] as const;
const BLOCK = 0.6;

interface Item {
  group: THREE.Group;
  block: THREE.Mesh;
  outline: THREE.Mesh;
  faces: THREE.MeshBasicMaterial[];
  post: THREE.Mesh;
  shadow: THREE.Mesh;
  label: HTMLButtonElement;
  level: number;
  lit: boolean;
  wide: number;
  ghosts: { group: THREE.Group; block: THREE.Mesh; outline: THREE.Mesh; post: THREE.Mesh }[];
  away: boolean;
}

const flat = (color: number, side: THREE.Side = THREE.FrontSide) => new THREE.MeshBasicMaterial({ color, side });
const box = (w: number, h: number, d: number, material: THREE.Material | THREE.Material[]) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);

export default function RoomView(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  live.current = props;
  const api = useRef<{ sync: () => void; loop: (on: boolean) => void } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const labels = document.createElement('div');
    labels.className = 'labels';
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      el.innerHTML = '<p class="no3d">This browser cannot draw the 3D room. The parts list still works.</p>';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0xfbf6ec);
    el.append(renderer.domElement, labels);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);
    const w = ROOM.x1 - ROOM.x0, d = ROOM.z1 - ROOM.z0;

    // The room: a white floor with metre squares, and a low ink frame for the walls.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), flat(WHITE));
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);
    const lines: number[] = [];
    for (let x = ROOM.x0 + 1; x < ROOM.x1; x++) lines.push(x, 0.005, ROOM.z0, x, 0.005, ROOM.z1);
    for (let z = ROOM.z0 + 1; z < ROOM.z1; z++) lines.push(ROOM.x0, 0.005, z, ROOM.x1, 0.005, z);
    const grid = new THREE.BufferGeometry();
    grid.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    scene.add(new THREE.LineSegments(grid, new THREE.LineBasicMaterial({ color: GRID })));
    const wall = (sx: number, sy: number, sz: number, x: number, z: number, color: number) => {
      const mesh = box(sx, sy, sz, flat(color));
      mesh.position.set(x, sy / 2, z);
      scene.add(mesh);
    };
    wall(w + 0.2, 0.5, 0.1, 0, ROOM.z0 - 0.05, DEEP);
    wall(w + 0.2, 0.09, 0.1, 0, ROOM.z1 + 0.05, INK);
    wall(0.1, 0.09, d + 0.2, ROOM.x0 - 0.05, 0, INK);
    wall(0.1, 0.09, d + 0.2, ROOM.x1 + 0.05, 0, INK);
    const front = document.createElement('span');
    front.className = 'wall-name';
    front.textContent = 'Front';
    labels.append(front);

    // You: an ink block with a pointer showing which way you face.
    const me = new THREE.Group();
    const body = box(0.5, 0.3, 0.5, flat(INK));
    body.position.y = 0.15;
    const tri = new THREE.Shape();
    tri.moveTo(-0.32, 0.24);
    tri.lineTo(0.32, 0.24);
    tri.lineTo(0, 0.85);
    const nose = new THREE.Mesh(new THREE.ShapeGeometry(tri), flat(INK, THREE.DoubleSide));
    nose.rotation.x = -Math.PI / 2;
    nose.position.y = 0.02;
    me.add(body, nose);
    scene.add(me);
    const you = document.createElement('span');
    you.className = 'you';
    you.textContent = 'You';
    labels.append(you);

    const items = new Map<string, Item>();
    let width = 1, height = 1, frame = 0, timer = 0;

    const screen = (p: THREE.Vector3) => {
      const q = p.clone().project(camera);
      return { x: ((q.x + 1) / 2) * width, y: ((1 - q.y) / 2) * height };
    };

    /** Backs the camera off until the whole room is in view, whatever the shape of the window. */
    const fit = () => {
      width = el.clientWidth || 1;
      height = el.clientHeight || 1;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      const tall = width / height < 0.95;
      const tilt = ((tall ? 72 : 63) * Math.PI) / 180;
      camera.clearViewOffset();
      const target = new THREE.Vector3(0, 0.5, 0.2);
      // Room for the floor, and for names above the blocks nearest the front wall.
      const corners = [ROOM.x0, ROOM.x1].flatMap((x) => [new THREE.Vector3(x, 0, ROOM.z0), new THREE.Vector3(x, 0, ROOM.z1), new THREE.Vector3(x, 2.4, ROOM.z0)]);
      let near = 5, far = 90;
      for (let i = 0; i < 18; i++) {
        const mid = (near + far) / 2;
        camera.position.set(0, target.y + Math.sin(tilt) * mid, target.z + Math.cos(tilt) * mid);
        camera.lookAt(target);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        const at = corners.map((c) => c.clone().project(camera));
        const tallest = Math.max(...at.map((q) => q.y)) - Math.min(...at.map((q) => q.y));
        const inside = at.every((q) => Math.abs(q.x) < 0.95) && tallest < 1.9;
        if (inside) far = mid; else near = mid;
      }
      // Then slide the picture so the room sits in the middle.
      camera.position.set(0, target.y + Math.sin(tilt) * far, target.z + Math.cos(tilt) * far);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const ys = corners.map((c) => c.clone().project(camera).y);
      camera.setViewOffset(width, height, 0, (-(Math.max(...ys) + Math.min(...ys)) / 2) * (height / 2), width, height);
    };

    const draw = () => {
      frame = 0;
      const p = live.current;
      for (const [id, item] of items) {
        const target = p.playing ? p.levelOf(id) : 0;
        item.level += (target - item.level) * (target > item.level ? 0.6 : 0.25);
        if (item.level < 0.005) item.level = 0;
        // Two levels for on and off, so a note dying away does not flicker.
        if (item.level > 0.14) item.lit = true;
        else if (item.level < 0.06) item.lit = false;
        const [side, top, face] = item.lit ? LOUD : QUIET;
        // Box faces in order: right, left, top, bottom, back, front.
        [side, side, top, side, face, face].forEach((color, i) => item.faces[i].color.setHex(color));
        const grow = 1 + item.level * 0.3;
        const mv = p.moving.current.get(id);
        if (mv || item.away) {
          const home = p.positions[id];
          const spots = mv ?? (home ? [{ pos: home, gain: 1, size: 1 }] : []);
          item.away = !!mv;
          spots.forEach((c, k) => {
            const turn = Math.atan2(-(c.pos.x - p.listener.x), -(c.pos.z - p.listener.z));
            let g = item;
            if (k > 0) {
              let ghost = item.ghosts[k - 1];
              if (!ghost) {
                const block = new THREE.Mesh(item.block.geometry, item.faces);
                const outline = new THREE.Mesh(item.outline.geometry, item.outline.material);
                const post = new THREE.Mesh(item.post.geometry, item.post.material);
                const group = new THREE.Group();
                group.add(outline, block, post);
                scene.add(group);
                ghost = { group, block, outline, post };
                item.ghosts.push(ghost);
              }
              ghost.group.visible = true;
              g = { ...item, group: ghost.group, block: ghost.block, outline: ghost.outline, post: ghost.post };
            }
            const size = c.size > 0 ? c.size : 1;
            g.group.position.set(c.pos.x, 0, c.pos.z);
            g.group.rotation.y = turn;
            g.block.position.y = g.outline.position.y = c.pos.y;
            const stem = Math.max(0.01, c.pos.y - BLOCK / 2);
            g.post.scale.y = stem;
            g.post.position.y = stem / 2;
            g.block.scale.set(size, grow * size, size);
            g.outline.scale.set(size, grow * size, size);
            if (k === 0) { item.shadow.position.set(c.pos.x + 0.14, 0.012, c.pos.z + 0.14); item.shadow.rotation.y = turn; }
          });
          item.ghosts.forEach((ghost, k) => { ghost.group.visible = k + 1 < spots.length; });
        } else {
          item.block.scale.set(1, grow, 1);
          item.outline.scale.set(1, grow, 1);
        }
      }
      renderer.render(scene, camera);

      const place = (node: HTMLElement, x: number, y: number) => { node.style.transform = `translate(-50%,-100%) translate(${Math.round(x)}px,${Math.round(y)}px)`; };
      const taken: { x: number; y: number; w: number; h: number }[] = [];
      scene.updateMatrixWorld();
      const corner = new THREE.Vector3();
      const spots = [...items.values()].map((item) => {
        // The name goes above the highest corner of the block as it appears on screen.
        let top = Infinity, mid = 0;
        for (let i = 0; i < 8; i++) {
          corner.set((i & 1 ? 0.5 : -0.5) * item.wide, i & 2 ? BLOCK / 2 : -BLOCK / 2, i & 4 ? BLOCK / 2 : -BLOCK / 2);
          const q = screen(corner.applyMatrix4(item.outline.matrixWorld));
          top = Math.min(top, q.y);
          mid += q.x / 8;
        }
        return { item, at: { x: mid, y: top } };
      }).sort((a, b) => b.at.y - a.at.y);
      for (const { item, at } of spots) {
        const w2 = item.label.offsetWidth, h2 = item.label.offsetHeight;
        const x = clamp(at.x, w2 / 2 + 2, width - w2 / 2 - 2);
        let y = Math.max(h2 + 2, at.y - 4);
        // Names never sit on top of each other: move up until clear.
        for (let n = 0; n < 12; n++) {
          const hit = taken.find((t) => Math.abs(t.x - x) < (t.w + w2) / 2 + 3 && Math.abs(t.y - y) < h2 + 3);
          if (!hit) break;
          y = hit.y - h2 - 4;
        }
        taken.push({ x, y, w: w2, h: h2 });
        place(item.label, x, y);
      }
      const f = screen(new THREE.Vector3(0, 0.5, ROOM.z0 - 0.05));
      place(front, f.x, f.y - 3);
      const u = screen(new THREE.Vector3(p.listener.x, 0, p.listener.z + 0.3));
      place(you, u.x, u.y + you.offsetHeight + 5);
    };
    const redraw = () => { if (!frame) frame = requestAnimationFrame(draw); };

    // Dragging, by the block or by its name.
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let drag: { id: string; dx: number; dz: number; y: number; pointerId: number } | null = null;
    const aim = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
    };
    const onPlane = (y: number) => ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    const hitId = () => {
      const hit = ray.intersectObjects([...items.values()].map((i) => i.outline), false)[0];
      return hit ? (hit.object.userData.id as string) : null;
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      aim(e);
      const fromLabel = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      const id = fromLabel ?? hitId();
      if (!id) { live.current.onSelect(null); return; }
      const pos = live.current.positions[id];
      const point = onPlane(pos.y);
      if (!point) return;
      e.preventDefault();
      drag = { id, y: pos.y, dx: pos.x - point.x, dz: pos.z - point.z, pointerId: e.pointerId };
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
      live.current.onSelect(id);
    };
    const move = (e: PointerEvent) => {
      if (!drag) {
        if (e.pointerType === 'mouse') { aim(e); el.classList.toggle('over', !!hitId()); }
        return;
      }
      if (e.pointerId !== drag.pointerId) return;
      aim(e);
      const point = onPlane(drag.y);
      if (point) live.current.onMove(drag.id, { x: point.x + drag.dx, y: drag.y, z: point.z + drag.dz });
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag = null;
      el.classList.remove('dragging');
    };
    // Touch: only a touch on an instrument blocks the page from scrolling.
    const touch = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      if ((e.target as HTMLElement).closest('[data-id]')) { e.preventDefault(); return; }
      aim(t as unknown as PointerEvent);
      if (hitId()) e.preventDefault();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('touchstart', touch, { passive: false });

    const sync = () => {
      const p = live.current;
      for (const [id, item] of items) {
        if (p.parts.some((x) => x.id === id)) continue;
        scene.remove(item.group, item.shadow);
        item.label.remove();
        items.delete(id);
      }
      for (const part of p.parts) {
        const wide = Math.max(BLOCK, part.width);
        let item = items.get(part.id);
        if (!item) {
          const faces = Array.from({ length: 6 }, () => flat(WHITE));
          const block = box(wide, BLOCK, BLOCK, faces);
          const outline = box(wide + 0.11, BLOCK + 0.11, BLOCK + 0.11, flat(INK, THREE.BackSide));
          outline.userData.id = part.id;
          const post = box(0.09, 1, 0.09, flat(INK));
          const group = new THREE.Group();
          group.add(outline, block, post);
          const shadow = new THREE.Mesh(new THREE.PlaneGeometry(wide, BLOCK), flat(DEEP));
          shadow.rotation.order = 'YXZ';
          shadow.rotation.x = -Math.PI / 2;
          const label = document.createElement('button');
          label.type = 'button';
          label.className = 'tag';
          label.tabIndex = -1;
          label.dataset.id = part.id;
          labels.append(label);
          scene.add(group, shadow);
          item = { group, block, outline, faces, post, shadow, label, level: 0, lit: false, wide, ghosts: [], away: false };
          items.set(part.id, item);
        }
        item.label.textContent = part.name;
        item.label.classList.toggle('on', p.selected === part.id);
        const pos = p.positions[part.id];
        const turn = Math.atan2(-(pos.x - p.listener.x), -(pos.z - p.listener.z));
        item.group.position.set(pos.x, 0, pos.z);
        item.group.rotation.y = turn;
        item.block.position.y = item.outline.position.y = pos.y;
        const stem = Math.max(0.01, pos.y - BLOCK / 2);
        item.post.scale.y = stem;
        item.post.position.y = stem / 2;
        item.shadow.position.set(pos.x + 0.14, 0.012, pos.z + 0.14);
        item.shadow.rotation.y = turn;
      }
      me.position.set(p.listener.x, 0, p.listener.z);
      me.rotation.y = -p.yaw;
      redraw();
    };

    const loop = (on: boolean) => {
      if (timer) window.clearInterval(timer);
      timer = 0;
      // Thirty pictures a second is plenty for lights, and leaves the computer free for the sound.
      if (on) timer = window.setInterval(redraw, 33);
      else {
        let n = 0;
        const settle = window.setInterval(() => { redraw(); if (++n > 12) window.clearInterval(settle); }, 33);
      }
    };

    const observer = new ResizeObserver(() => { fit(); redraw(); });
    observer.observe(el);
    fit();
    api.current = { sync, loop };
    sync();
    void document.fonts?.ready.then(redraw);

    return () => {
      api.current = null;
      observer.disconnect();
      window.clearInterval(timer);
      cancelAnimationFrame(frame);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('touchstart', touch);
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        const m = mesh.material;
        if (m) (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
      });
      renderer.dispose();
      renderer.domElement.remove();
      labels.remove();
    };
  }, []);

  useEffect(() => { api.current?.sync(); }, [props.parts, props.positions, props.listener, props.yaw, props.selected]);
  useEffect(() => { api.current?.loop(props.playing); }, [props.playing]);

  return <div ref={host} className="view" aria-hidden="true" />;
}
