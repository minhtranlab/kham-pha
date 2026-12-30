# python3 tools/body-skin.py out.json – the outer layer of the human body (ticket #16), made in code.
# A smooth, faceless, neutral mannequin fitted to the BodyParts3D skeleton (metres, y up, facing +z, feet at y ≈ −0.07):
# rounded shapes (ellipsoids, tapered capsules) joined with a smooth union, turned into a mesh with marching cubes.
# No face, no genitals: the hips are one smooth rounded shape. Each triangle goes to the body part whose shape is
# nearest (head, neck, chest, back, tummy, hips, shoulder/arm/elbow/hand L/R, leg/knee/foot L/R). Needs numpy + scikit-image.
# #18: hands (palm, 4 fingers, thumb) and feet (heel, arch, flat sole, 5 toes) are made on their own finer grid
# (2 mm) so fingers and toes show; the coarse body is cut at the wrist / ankle and the fine pieces overlap it by 6 mm.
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

SHAPES = []  # (part, sdf, blend, fine)
def add(part, f, k=0.035, fine=False): SHAPES.append((part, f, k, fine))
add('head', ellipsoid([0, 1.548, 0.088], [0.086, 0.112, 0.108]), 0.02)
add('neck', cone([0, 1.365, 0.062], [0, 1.47, 0.07], 0.058, 0.05), 0.03)
add('chest', ellipsoid([0, 1.235, 0.10], [0.165, 0.175, 0.118]), 0.05)
for s in (-1, 1):
    add('shoulder_' + ('L' if s > 0 else 'R'), ellipsoid([s * 0.15, 1.335, 0.075], [0.07, 0.055, 0.062]), 0.05)   # shoulder
add('tummy', ellipsoid([0, 1.03, 0.10], [0.138, 0.17, 0.108]), 0.11)
add('hips', ellipsoid([0, 0.87, 0.08], [0.165, 0.12, 0.108]), 0.1)
for s, side in ((-1, 'R'), (1, 'L')):   # figure's right is −x (seen from the front)
    sh, el, wr = [s * 0.178, 1.318, 0.075], [s * 0.212, 1.062, 0.066], [s * 0.247, 0.83, 0.112]
    add('arm_' + side, cone(sh, el, 0.052, 0.041), 0.04)
    add('arm_' + side, cone(el, wr, 0.041, 0.03), 0.03)
    # hand, palm forward, thumb outwards: palm + 4 slightly curled fingers + thumb (small blends keep the gaps)
    add('hand_' + side, ellipsoid([s * 0.256, 0.772, 0.126], [0.037, 0.046, 0.0155]), 0.02, fine=True)
    for dx, ln in ((-0.027, 0.058), (-0.009, 0.072), (0.009, 0.078), (0.027, 0.071)):   # little … index (index outwards)
        x0 = s * (0.256 + dx); add('hand_' + side, cone([x0, 0.738, 0.127], [x0 + s * dx * 0.12, 0.738 - ln * 0.62, 0.131], 0.0088, 0.0079), 0.004, fine=True)
        add('hand_' + side, cone([x0 + s * dx * 0.12, 0.738 - ln * 0.62, 0.131], [x0 + s * dx * 0.2, 0.738 - ln, 0.141], 0.0079, 0.0068), 0.003, fine=True)
    add('hand_' + side, cone([s * 0.282, 0.776, 0.128], [s * 0.298, 0.742, 0.142], 0.0125, 0.0095), 0.008, fine=True)   # thumb
    add('hand_' + side, cone([s * 0.298, 0.742, 0.142], [s * 0.302, 0.718, 0.152], 0.0095, 0.0082), 0.003, fine=True)
    hip, kn, an = [s * 0.093, 0.80, 0.08], [s * 0.088, 0.45, 0.088], [s * 0.08, 0.04, 0.072]
    add('leg_' + side, cone(hip, kn, 0.078, 0.05), 0.04)
    add('leg_' + side, cone(kn, an, 0.05, 0.033), 0.03)
    # foot: heel, instep, arch, ball, 5 toes (big toe inside), cut flat at the sole (y = −0.068)
    add('foot_' + side, ellipsoid([s * 0.084, -0.038, 0.05], [0.034, 0.032, 0.042]), 0.02, fine=True)
    add('foot_' + side, ellipsoid([s * 0.088, -0.016, 0.092], [0.036, 0.036, 0.055]), 0.025, fine=True)
    add('foot_' + side, ellipsoid([s * 0.095, -0.044, 0.125], [0.042, 0.026, 0.072]), 0.025, fine=True)
    add('foot_' + side, ellipsoid([s * 0.1, -0.052, 0.178], [0.047, 0.018, 0.032]), 0.02, fine=True)
    for dx, dz, r in ((0.072, 0.214, (0.0135, 0.0125, 0.019)), (0.094, 0.21, (0.0085, 0.009, 0.013)), (0.108, 0.203, (0.008, 0.0085, 0.012)),
                      (0.12, 0.195, (0.0075, 0.008, 0.011)), (0.131, 0.185, (0.0068, 0.0072, 0.0095))):
        add('foot_' + side, ellipsoid([s * dx, -0.056, dz], list(r)), 0.004, fine=True)

LUNGS = []
for s, side in ((-1, 'r'), (1, 'l')):   # figure's right lung at −x
    LUNGS.append(('lung_' + side, [ellipsoid([s * 0.085, 1.21, 0.098], [0.048, 0.135, 0.06]), ellipsoid([s * 0.088, 1.115, 0.095], [0.053, 0.07, 0.07])]))
HEART = ellipsoid([0.022, 1.215, 0.135], [0.07, 0.07, 0.07])

def lung_field(fs, left, p):
    d = smin(fs[0](p), fs[1](p), 0.05)
    if left:  # the heart's notch: a smooth hollow where the heart sits
        d = -smin(-d, HEART(p), 0.02)  # smooth max(lung, −heart)
    return d

SOLE = -0.068
def field(p):
    d = None
    for _, f, k, _f in SHAPES:
        v = f(p)
        d = v if d is None else smin(d, v, k)
    return np.maximum(d, SOLE - p[..., 1])  # flat soles

def surface(fld, lo, hi, H):
    """marching cubes of fld in the box lo…hi (step H): vertices, outward faces, smooth normals (field gradient)"""
    xs, ys, zs = [np.arange(lo[i], hi[i] + H, H) for i in range(3)]
    G = np.stack(np.meshgrid(xs, ys, zs, indexing='ij'), -1)
    D = fld(G.reshape(-1, 3)).reshape(G.shape[:3])
    v, f, _, _ = measure.marching_cubes(D, 0, spacing=(H, H, H))
    v += lo
    e = 1e-4
    n = np.stack([fld(v + np.eye(3)[i] * e) - fld(v - np.eye(3)[i] * e) for i in range(3)], -1)
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    t = v[f]; fn = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    if (np.einsum('ij,ij->i', fn, n[f].mean(1)) < 0).mean() > 0.5:  # skimage winding: make triangles face outwards
        f = f[:, ::-1]
    return v, f, n

# coarse body (6 mm) without the hands and feet below the cuts; fine hands and feet (2 mm) overlapping by 6 mm
WRIST, ANKLE, OVER = 0.80, 0.012, 0.006
v0, f0, n0 = surface(field, np.array([-0.36, -0.10, -0.08]), np.array([0.36, 1.69, 0.30]), 0.006)
c0 = v0[f0].mean(1)
keep = ~(((c0[:, 1] < WRIST) & (np.abs(c0[:, 0]) > 0.2)) | (c0[:, 1] < ANKLE))
pieces = [(v0, f0[keep], n0, None)]
for side, sx in (('L', 1), ('R', -1)):
    lo, hi = np.array([0.2, 0.62, 0.07]), np.array([0.33, WRIST + 0.03, 0.19])
    if sx < 0: lo, hi = np.array([-hi[0], lo[1], lo[2]]), np.array([-lo[0], hi[1], hi[2]])
    v, f, n = surface(field, lo, hi, 0.002)
    c = v[f].mean(1); pieces.append((v, f[c[:, 1] < WRIST + OVER], n, 'hand_' + side))
    lo, hi = np.array([0.03, -0.08, -0.01]), np.array([0.16, ANKLE + 0.03, 0.24])
    if sx < 0: lo, hi = np.array([-hi[0], lo[1], lo[2]]), np.array([-lo[0], hi[1], hi[2]])
    v, f, n = surface(field, lo, hi, 0.002)
    c = v[f].mean(1); pieces.append((v, f[c[:, 1] < ANKLE + OVER], n, 'foot_' + side))

# part of each triangle: the nearest shape at its centre (coarse body: no hand/foot shapes); then the everyday
# names on top: elbow and knee (round zones on the arm / leg), back (chest + tummy facing backwards)
JOINTS = {'elbow_L': ([0.212, 1.062, 0.066], 0.064, 'arm_L'), 'elbow_R': ([-0.212, 1.062, 0.066], 0.064, 'arm_R'),
          'knee_L': ([0.088, 0.45, 0.088], 0.065, 'leg_L'), 'knee_R': ([-0.088, 0.45, 0.088], 0.065, 'leg_R')}
names = sorted({sh[0] for sh in SHAPES} | set(JOINTS) | {'back'})
groups = {nm: [] for nm in names}
coarse = [sh for sh in SHAPES if not sh[3]]
for v, f, n, fixed in pieces:
    if fixed:
        groups[fixed].append((v, f, n)); continue
    cen = v[f].mean(1); nz = n[f].mean(1)[:, 2]
    best = np.full(len(cen), np.inf); part = np.empty(len(cen), object)
    for name, fs, _, _ in coarse:
        d = fs(cen); m = d < best; best[m] = d[m]; part[m] = name
    for j, (c, r, on) in JOINTS.items():
        part[(part == on) & (np.linalg.norm(cen - np.array(c), axis=1) < r)] = j
    part[np.isin(part, ['chest', 'tummy']) & (nz < -0.3)] = 'back'
    for nm in names:
        if (part == nm).any(): groups[nm].append((v, f[part == nm], n))
out = {'parts': {}}
for nm in names:
    P, N, I, off = [], [], [], 0
    for v, f, n in groups[nm]:
        used, inv = np.unique(f, return_inverse=True)
        P.append(v[used]); N.append(n[used]); I.append(inv.reshape(-1) + off); off += len(used)
    if not P: continue
    out['parts'][nm] = {'pos': np.concatenate(P).round(5).ravel().tolist(), 'nor': np.concatenate(N).round(4).ravel().tolist(), 'idx': np.concatenate(I).tolist()}
    print(nm, len(out['parts'][nm]['idx']) // 3, 'triangles')
e = 1e-4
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
