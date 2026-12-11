import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  alphaBounds,
  assertSourcesExist,
  createAtomicPackWriter,
  extractLayerAlpha,
  hasNativeAlpha,
  loadRequiredPng,
} from '../rigkit/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const PACK_ID = 'sori';
const W = 864;
const H = 1152;
const SRC_DIR = process.env.SORI_SRC_DIR || path.join(REPO_ROOT, 'assets-src', PACK_ID);
const TARGET_DIR = path.join(REPO_ROOT, 'public', 'characters', PACK_ID);

/**
 * Builds the Sori character pack from full-canvas native-RGBA part sheets.
 *
 * SRC_DIR layout (kept out of git under assets-src/):
 *   master_front.png      864x1152 front A-pose master (native RGBA)
 *   parts_spec.json       { header, parts: [{ id, name, nameZh, group, pivot, meshCols, meshRows, clipBy? }] } in draw order
 *   parts/<id>.png        one 864x1152 native-RGBA sheet per part, on the master's pixel grid
 *   avatar.png            256x256 portrait for the top-bar capsule
 *
 * Every sheet is validated (PNG signature, size, real alpha, no painted checkerboard) before
 * public/characters/sori/ is touched; the pack is then swapped in atomically.
 */
const spec = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'parts_spec.json'), 'utf-8'));
assertSourcesExist(SRC_DIR, [
  'master_front.png',
  'avatar.png',
  ...spec.parts.map((p) => path.join('parts', `${p.id}.png`)),
]);

const masterSrc = loadRequiredPng(SRC_DIR, 'master_front.png', W, H);
if (!hasNativeAlpha(masterSrc)) {
  throw new Error('master_front.png must be native RGBA');
}
const sheets = spec.parts.map((p) => {
  const src = loadRequiredPng(path.join(SRC_DIR, 'parts'), `${p.id}.png`, W, H);
  const png = extractLayerAlpha(src, { mode: 'native', label: `parts/${p.id}.png` });
  if (!alphaBounds(png, 6)) throw new Error(`parts/${p.id}.png is empty`);
  return { meta: p, png };
});
const avatar = loadRequiredPng(SRC_DIR, 'avatar.png', 256, 256);
console.log(`Validated ${sheets.length} native-RGBA part sheets in ${SRC_DIR}`);

// The atomic swap replaces the whole directory: carry the hand-written licence across.
const licensePath = path.join(TARGET_DIR, 'LICENSE.md');
const license = fs.existsSync(licensePath) ? fs.readFileSync(licensePath, 'utf-8') : null;

const writer = createAtomicPackWriter(TARGET_DIR, PACK_ID, W, H);
try {
  for (const { meta, png } of sheets) {
    writer.registerPart({
      id: meta.id,
      name: meta.name,
      nameZh: meta.nameZh,
      group: meta.group,
      png,
      pivotPx: meta.pivot,
      meshCols: meta.meshCols,
      meshRows: meta.meshRows,
      clipBy: meta.clipBy,
      includeInSanity: !/^eye_.*_(closed|starry)$|^mouth_(cavity|tongue|teeth|lip_open|pout)$/.test(meta.id),
    });
  }
  writer.writeAvatar(avatar);
  const sanityOut = process.env.SORI_SANITY_OUT || null;
  const rig = writer.commit(spec.header, sanityOut);
  if (license) fs.writeFileSync(licensePath, license);
  console.log(`Wrote ${rig.parts.length} parts to ${path.relative(REPO_ROOT, TARGET_DIR)}/rig.json`);
} catch (err) {
  writer.abort();
  throw err;
}
