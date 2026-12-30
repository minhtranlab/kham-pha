// Shared glTF-Transform setup for the model scripts (fix-car.mjs, build-rover.mjs).
// The packages are NOT installed in this repo: GT_DIR must point at a folder whose node_modules has
// @gltf-transform/{core,extensions,functions}, meshoptimizer, draco3dgltf and sharp
// (on Minh's Mac: research/tools, default below).
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const DIR = process.env.GT_DIR || join(dirname(fileURLToPath(import.meta.url)), '../../research/tools');
const req = createRequire(join(DIR, 'package.json'));
const imp = async n => import(pathToFileURL(req.resolve(n)).href);

export const core = await imp('@gltf-transform/core');
export const ext = await imp('@gltf-transform/extensions');
export const fn = await imp('@gltf-transform/functions');
const mo = await imp('meshoptimizer');
export const { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } = mo.default?.MeshoptDecoder ? mo.default : mo;
export const sharp = (await imp('sharp')).default;
const draco3d = (await imp('draco3dgltf')).default;

export async function makeIO() {
  await MeshoptDecoder.ready; await MeshoptEncoder.ready;
  return new core.NodeIO().registerExtensions(ext.ALL_EXTENSIONS).registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder,
  });
}
