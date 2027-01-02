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
  const shell = new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.55 });
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x232b34, roughness: 0.42, metalness: 0.75,
  });
  const accent = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const glow = new THREE.MeshBasicMaterial({ color: 0x9fe8ff });

  // Core body with segmented shell panels (gaps read as panel lines).
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.3, 28, 20), darkMetal);
  group.add(core);
  for (let i = 0; i < 6; i++) {
    const panel = new THREE.Mesh(
      new THREE.SphereGeometry(0.35, 12, 14, (i * Math.PI) / 3 + 0.05, Math.PI / 3 - 0.1, 0.35, Math.PI - 0.7),
      shell,
    );
    group.add(panel);
  }
  const capTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.35, 24, 8, 0, Math.PI * 2, 0, 0.38), shell,
  );
  const capBottom = new THREE.Mesh(
    new THREE.SphereGeometry(0.35, 24, 8, 0, Math.PI * 2, Math.PI - 0.38, 0.38), shell,
  );
  group.add(capTop, capBottom);

  // Gimbal rings around the body, slightly tilted for character.
  const ringOuter = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.028, 10, 48), darkMetal);
  ringOuter.rotation.set(Math.PI / 2.35, 0.25, 0);
  const ringGlow = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.01, 8, 48), glow);
  ringGlow.rotation.copy(ringOuter.rotation);
  const ringInner = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.018, 8, 44), shell);
  ringInner.rotation.set(0.4, Math.PI / 2.2, 0.3);
  group.add(ringOuter, ringGlow, ringInner);
  // Ring pivot knobs.
  for (const side of [-1, 1]) {
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), darkMetal);
    knob.position.set(side * 0.44, 0.12, 0);
    group.add(knob);
  }

  // Eye: housing, iris, pupil, glint — facing -Z (looking direction).
  const eyeHousing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.2, 0.18, 24), darkMetal,
  );
  eyeHousing.rotation.x = Math.PI / 2;
  eyeHousing.position.z = -0.34;
  const iris = new THREE.Mesh(new THREE.CircleGeometry(0.125, 24), glow);
  iris.position.z = -0.435;
  iris.rotation.y = Math.PI;
  const pupil = new THREE.Mesh(
    new THREE.CircleGeometry(0.055, 20),
    new THREE.MeshBasicMaterial({ color: 0x06121c }),
  );
  pupil.position.z = -0.44;
  pupil.rotation.y = Math.PI;
  const glint = new THREE.Mesh(new THREE.CircleGeometry(0.022, 12), accent);
  glint.position.set(0.045, 0.05, -0.445);
  glint.rotation.y = Math.PI;
  const eyeRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.02, 8, 32), shell);
  eyeRing.position.z = -0.42;
  group.add(eyeHousing, iris, pupil, glint, eyeRing);

  // Thruster pods: tapered nozzles with glow discs, back + four sides.
  const addPod = (x: number, y: number, z: number, rx: number, rz: number) => {
    const pod = new THREE.Group();
    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.095, 0.18, 14), darkMetal,
    );
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.016, 8, 20), shell);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -0.09;
    const flame = new THREE.Mesh(new THREE.CircleGeometry(0.062, 16), glow);
    flame.rotation.x = Math.PI / 2;
    flame.position.y = -0.095;
    pod.add(nozzle, rim, flame);
    pod.position.set(x, y, z);
    pod.rotation.set(rx, 0, rz);
    group.add(pod);
  };
  addPod(0, 0, 0.4, -Math.PI / 2, 0);
  addPod(0.4, 0, 0, 0, Math.PI / 2);
  addPod(-0.4, 0, 0, 0, -Math.PI / 2);
  addPod(0, 0.4, 0, 0, 0);
  addPod(0, -0.4, 0, Math.PI, 0);

  // Antenna with glowing tip + small fins toward the back.
  const antenna = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8), darkMetal,
  );
  antenna.position.set(0.16, 0.48, 0.1);
  antenna.rotation.z = -0.35;
  const antennaTip = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), glow);
  antennaTip.position.set(0.22, 0.64, 0.1);
  group.add(antenna, antennaTip);
  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.22, 0.3), shell);
    fin.position.set(side * 0.34, -0.08, 0.22);
    fin.rotation.set(0.3, side * 0.5, side * 0.4);
    group.add(fin);
  }

  // Head dome light + belly light so orientation reads from any side.
  const headLight = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), accent);
  headLight.position.y = 0.36;
  const bellyLight = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), glow);
  bellyLight.position.y = -0.36;
  group.add(headLight, bellyLight);

  group.add(createNameSprite(name, color));
  const highlight = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.7, 40),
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
