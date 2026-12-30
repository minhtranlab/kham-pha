# python3 tools/body-skin.py out.json – the outer layer of the human body (ticket #16), made in code.
# A smooth, faceless, neutral mannequin fitted to the BodyParts3D skeleton (metres, y up, facing +z, feet at y ≈ −0.07):
# rounded shapes (ellipsoids, tapered capsules) joined with a smooth union, turned into a mesh with marching cubes.
# No face, no genitals: the hips are one smooth rounded shape. Each triangle goes to the body part whose shape is
# nearest (head, neck, chest, tummy, hips, arm/hand L/R, leg/foot L/R). Needs numpy + scikit-image.
import json, sys
import numpy as np
from skimage import measure

def ellipsoid(c, r):
    c, r = np.array(c), np.array(r)
    def f(p):
        q = (p - c) / r
        k0 = np.linalg.norm(q, axis=-1)
        k1 = np.linalg.norm(q / r, axis=-1)
        return k0 * (k0 - 1) / np.maximum(k1, 1e-9)  # iq's ellipsoid bound
    return f

def cone(a, b, ra, rb):  # capsule whose radius goes from ra (at a) to rb (at b)
    a, b = np.array(a), np.array(b)
    ab = b - a; L2 = ab @ ab
    def f(p):
        t = np.clip(((p - a) @ ab) / L2, 0, 1)
        return np.linalg.norm(p - (a + t[..., None] * ab), axis=-1) - (ra + (rb - ra) * t)
    return f

def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)

SHAPES = []  # (part, sdf, blend)
def add(part, f, k=0.035): SHAPES.append((part, f, k))
add('head', ellipsoid([0, 1.548, 0.088], [0.086, 0.112, 0.108]), 0.02)
add('neck', cone([0, 1.365, 0.062], [0, 1.47, 0.07], 0.058, 0.05), 0.03)
add('chest', ellipsoid([0, 1.235, 0.10], [0.165, 0.175, 0.118]), 0.05)
for s in (-1, 1):
    add('chest', ellipsoid([s * 0.15, 1.335, 0.075], [0.07, 0.055, 0.062]), 0.05)   # shoulder
add('tummy', ellipsoid([0, 1.03, 0.10], [0.138, 0.17, 0.108]), 0.11)
add('hips', ellipsoid([0, 0.87, 0.08], [0.165, 0.12, 0.108]), 0.1)
for s, side in ((-1, 'R'), (1, 'L')):   # figure's right is −x (seen from the front)
    sh, el, wr = [s * 0.178, 1.318, 0.075], [s * 0.212, 1.062, 0.066], [s * 0.247, 0.83, 0.112]
    add('arm_' + side, cone(sh, el, 0.052, 0.041), 0.04)
    add('arm_' + side, cone(el, wr, 0.041, 0.03), 0.03)
    add('hand_' + side, ellipsoid([s * 0.262, 0.745, 0.138], [0.032, 0.07, 0.022]), 0.03)
    hip, kn, an = [s * 0.093, 0.80, 0.08], [s * 0.088, 0.45, 0.088], [s * 0.08, 0.04, 0.072]
    add('leg_' + side, cone(hip, kn, 0.078, 0.05), 0.04)
    add('leg_' + side, cone(kn, an, 0.05, 0.033), 0.03)
    add('foot_' + side, ellipsoid([s * 0.1, -0.035, 0.125], [0.047, 0.036, 0.112]), 0.03)

LUNGS = []
for s, side in ((-1, 'r'), (1, 'l')):   # figure's right lung at −x
    LUNGS.append(('lung_' + side, [ellipsoid([s * 0.085, 1.21, 0.098], [0.048, 0.135, 0.06]), ellipsoid([s * 0.088, 1.115, 0.095], [0.053, 0.07, 0.07])]))
HEART = ellipsoid([0.022, 1.215, 0.135], [0.07, 0.07, 0.07])

def lung_field(fs, left, p):
    d = smin(fs[0](p), fs[1](p), 0.05)
    if left:  # the heart's notch: a smooth hollow where the heart sits
        d = -smin(-d, HEART(p), 0.02)  # smooth max(lung, −heart)
    return d

def field(p):
    d = None
    for _, f, k in SHAPES:
        v = f(p)
        d = v if d is None else smin(d, v, k)
    return d

H = 0.006
lo, hi = np.array([-0.36, -0.10, -0.08]), np.array([0.36, 1.69, 0.30])
xs, ys, zs = [np.arange(lo[i], hi[i] + H, H) for i in range(3)]
G = np.stack(np.meshgrid(xs, ys, zs, indexing='ij'), -1)
D = field(G.reshape(-1, 3)).reshape(G.shape[:3])
verts, faces, _, _ = measure.marching_cubes(D, 0, spacing=(H, H, H))
verts += lo
# normals from the field's gradient (smooth)
e = 1e-4
nrm = np.stack([field(verts + np.eye(3)[i] * e) - field(verts - np.eye(3)[i] * e) for i in range(3)], -1)
nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
# skimage winding: make triangles face outwards (along the normals)
tri = verts[faces]
fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
if (np.einsum('ij,ij->i', fn, nrm[faces].mean(1)) < 0).mean() > 0.5:
    faces = faces[:, ::-1]
# part of each triangle: the nearest shape at its centre
cen = tri.mean(1)
names = sorted({s[0] for s in SHAPES})
best = np.full(len(cen), np.inf); part = np.zeros(len(cen), int)
for name, f, _ in SHAPES:
    v = f(cen); i = names.index(name)
    m = v < best; best[m] = v[m]; part[m] = i
out = {'parts': {}}
for i, name in enumerate(names):
    fi = faces[part == i]
    used, inv = np.unique(fi, return_inverse=True)
    out['parts'][name] = {'pos': verts[used].round(5).ravel().tolist(), 'nor': nrm[used].round(4).ravel().tolist(), 'idx': inv.ravel().tolist()}
    print(name, len(fi), 'triangles')
Hl = 0.004
for name, fs in LUNGS:
    lo2, hi2 = np.array([-0.16, 0.98, -0.01]), np.array([0.16, 1.38, 0.22])
    g = np.stack(np.meshgrid(*[np.arange(lo2[i], hi2[i] + Hl, Hl) for i in range(3)], indexing='ij'), -1)
    left = name.endswith('l')
    Dl = lung_field(fs, left, g.reshape(-1, 3)).reshape(g.shape[:3])
    v, fc, _, _ = measure.marching_cubes(Dl, 0, spacing=(Hl, Hl, Hl)); v += lo2
    nl = np.stack([lung_field(fs, left, v + np.eye(3)[i] * e) - lung_field(fs, left, v - np.eye(3)[i] * e) for i in range(3)], -1)
    nl /= np.linalg.norm(nl, axis=1, keepdims=True)
    t2 = v[fc]; f2 = np.cross(t2[:, 1] - t2[:, 0], t2[:, 2] - t2[:, 0])
    if (np.einsum('ij,ij->i', f2, nl[fc].mean(1)) < 0).mean() > 0.5: fc = fc[:, ::-1]
    out.setdefault('organs', {})[name] = {'pos': v.round(5).ravel().tolist(), 'nor': nl.round(4).ravel().tolist(), 'idx': fc.ravel().tolist()}
    print(name, len(fc), 'triangles')
json.dump(out, open(sys.argv[1], 'w'))
