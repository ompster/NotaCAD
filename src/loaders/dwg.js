// DWG: decoded in the worker by LibreDWG, drawn by drawing.js.
import { buildDrawing } from './drawing.js';
import { runJob } from '../worker-job.js';
import { UserError, asText, listCounts, nextPaint } from '../util.js';

const VERSIONS = { AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018' };

export async function loadDwg(file, report, onProgress) {
  const magic = asText(file.bytes.subarray(0, 6));
  if (!/^AC\d{4}$/.test(magic)) throw new UserError('This is not a DWG file: it does not start with a DWG version code. It may be damaged or renamed.');
  report.info('DWG version', VERSIONS[magic] ? `${VERSIONS[magic]} (${magic})` : magic);
  const { drawing } = await runJob({ job: 'dwg', bytes: file.bytes.slice() }, 'dwg-wasm', onProgress);
  onProgress('Drawing the model');
  await nextPaint();
  const { solids, notes, missing, scene } = drawing;
  const settings = Object.entries(scene).map(([kind, n]) => `${n} ${kind}${n > 1 ? 's' : ''}`);
  if (settings.length) report.info('Scene settings, not drawn', settings.join(', '));
  const lost = new Map(Object.entries(missing));
  if (lost.size) report.issue(`Not displayed (types the DWG reader does not decode): ${listCounts(lost)}.`);
  if (notes.length) report.issue(`The DWG reader reported: ${notes.join(', ')}. Some content may be missing.`);
  if (solids.total) {
    report.issue('3D solids are rebuilt by this viewer from their ACIS data. Shapes are approximate: check anything important in CAD.');
    if (solids.unreadable) report.issue(`${solids.unreadable} solids could not be read and are missing.`);
    const failed = new Map(Object.entries(solids.failed));
    if (failed.size) report.issue(`Faces of 3D solids that are not filled (outlines only): ${listCounts(failed)}.`);
    if (solids.approximate) report.issue(`${solids.approximate} curved edges or free-form faces are approximated.`);
  }
  return buildDrawing(drawing, report);
}
