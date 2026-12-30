import { describe, expect, it } from 'vitest';
import {
  orientationBasis,
  quatFromAxisAngle,
  quatIdentity,
  quatMultiply,
  quatNormalize,
  quatRotateVec,
} from '../src/core/quaternion';
import { cross, dot, length, vec3 } from '../src/core/vec3';

describe('quaternion orientation', () => {
  it('identity basis matches the local-axis convention', () => {
    const basis = orientationBasis(quatIdentity());
    expect(basis.right).toEqual(vec3(1, 0, 0));
    expect(basis.head).toEqual(vec3(0, 1, 0));
    expect(basis.forward).toEqual(vec3(0, 0, -1));
  });

  it('basis stays orthonormal under arbitrary local rotations', () => {
    let q = quatIdentity();
    // A long sequence of local yaw/pitch/roll — the kind of path that
    // would gimbal-lock an Euler representation.
    for (let i = 0; i < 200; i++) {
      q = quatNormalize(
        quatMultiply(q, quatFromAxisAngle(vec3(0, 1, 0), 0.37)),
      );
      q = quatNormalize(
        quatMultiply(q, quatFromAxisAngle(vec3(1, 0, 0), -0.53)),
      );
      q = quatNormalize(
        quatMultiply(q, quatFromAxisAngle(vec3(0, 0, 1), 0.21)),
      );
    }
    const { right, head, forward } = orientationBasis(q);
    for (const v of [right, head, forward]) expect(length(v)).toBeCloseTo(1, 9);
    expect(dot(right, head)).toBeCloseTo(0, 9);
    expect(dot(right, forward)).toBeCloseTo(0, 9);
    expect(dot(head, forward)).toBeCloseTo(0, 9);
    // Right-handed: right × head = backward = -forward.
    const backward = cross(right, head);
    expect(backward.x).toBeCloseTo(-forward.x, 9);
    expect(backward.y).toBeCloseTo(-forward.y, 9);
    expect(backward.z).toBeCloseTo(-forward.z, 9);
  });

  it('rotating a vector preserves its length', () => {
    const q = quatNormalize(
      quatMultiply(
        quatFromAxisAngle(vec3(0, 1, 0), 1.1),
        quatFromAxisAngle(vec3(1, 0, 0), -0.4),
      ),
    );
    const v = vec3(1.5, -2.5, 3.5);
    expect(length(quatRotateVec(q, v))).toBeCloseTo(length(v), 9);
  });
});
