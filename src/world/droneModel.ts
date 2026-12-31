/**
 * Spherical exploration drone model, used for remote players.
 *
 * Compact sphere body in the player's colour, a camera lens on the -Z
 * (looking) side so facing is readable, small thruster nozzles, an accent
 * ring, and a floating name label. Local player is first-person and does
 * not render their own drone.
 */

import * as THREE from 'three';

export function createDroneModel(color: number, name: string): THREE.Group {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.SphereGeometry(0.35, 28, 20),
    new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.35 }),
  );
  group.add(body);

  // Camera lens: dark cylinder + glass disc pointing -Z (looking dir).
  const lensBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.13, 0.16, 0.16, 20),
    new THREE.MeshStandardMaterial({ color: 0x1a2027, roughness: 0.4, metalness: 0.6 }),
  );
  lensBarrel.rotation.x = Math.PI / 2;
  lensBarrel.position.z = -0.36;
  group.add(lensBarrel);
  const lensGlass = new THREE.Mesh(
    new THREE.CircleGeometry(0.1, 20),
    new THREE.MeshBasicMaterial({ color: 0x7fd8ff }),
  );
  lensGlass.position.z = -0.445;
  lensGlass.rotation.y = Math.PI;
  group.add(lensGlass);

  // Thruster nozzles: back (+Z) main, plus four side pods.
  const nozzleMaterial = new THREE.MeshStandardMaterial({
    color: 0x39424d,
    roughness: 0.5,
    metalness: 0.7,
  });
  const addNozzle = (x: number, y: number, z: number, rx: number, rz: number) => {
    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.075, 0.14, 12),
      nozzleMaterial,
    );
    nozzle.position.set(x, y, z);
    nozzle.rotation.set(rx, 0, rz);
    group.add(nozzle);
  };
  addNozzle(0, 0, 0.38, Math.PI / 2, 0);
  addNozzle(0.36, 0, 0, 0, -Math.PI / 2);
  addNozzle(-0.36, 0, 0, 0, Math.PI / 2);
  addNozzle(0, 0.36, 0, 0, 0);
  addNozzle(0, -0.36, 0, Math.PI, 0);

  // Accent equator ring (in the XZ plane, so head direction reads too).
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.355, 0.022, 8, 40),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  ring.rotation.x = Math.PI / 2;
  group.add(ring);

  // Head marker: small white dome light toward local +Y.
  const headLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.05, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  headLight.position.y = 0.35;
  group.add(headLight);

  group.add(createNameSprite(name, color));
  // In-view highlight ring (billboarded + pulsed by the app, hidden
  // when the friend is out of view and the edge arrow takes over).
  const highlight = new THREE.Mesh(
    new THREE.RingGeometry(0.52, 0.6, 40),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  highlight.name = 'highlight-ring';
  highlight.visible = false;
  group.add(highlight);
  return group;
}

function createNameSprite(name: string, color: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(6,10,16,0.72)';
    const w = Math.min(250, 24 + name.length * 15);
    ctx.beginPath();
    ctx.roundRect((256 - w) / 2, 10, w, 44, 10);
    ctx.fill();
    ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
    ctx.beginPath();
    ctx.arc((256 - w) / 2 + 20, 32, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#eef3f8';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, (256 - w) / 2 + 38, 34);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }),
  );
  sprite.scale.set(1.7, 0.425, 1);
  sprite.position.y = 0.72;
  sprite.renderOrder = 10;
  return sprite;
}
