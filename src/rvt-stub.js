// Used when scripts/build-revit.mjs has not been run.
const missing = () => { throw new Error('This build does not include Revit support.'); };
export default missing;
export const quickSummary = missing;
export const openRvtBytesWithDiagnosticsMode = missing;
export const modelToGlb = missing;
