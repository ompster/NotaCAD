// IFC class names that do not read well when only lower-cased.
const TYPE_NAMES = { IFCBUILDINGELEMENTPROXY: 'Other building element', IFCCURTAINWALL: 'Curtain wall', IFCSANITARYTERMINAL: 'Sanitary fixture', IFCBUILDINGSTOREY: 'Storey', IFCWALLSTANDARDCASE: 'Wall', IFCFURNISHINGELEMENT: 'Furnishing', IFCOPENINGELEMENT: 'Opening', IFCSTAIRFLIGHT: 'Stair flight', IFCLIGHTFIXTURE: 'Light fixture', IFCFLOWTERMINAL: 'Flow terminal', IFCFLOWSEGMENT: 'Duct or pipe', IFCFLOWFITTING: 'Duct or pipe fitting', IFCDUCTSEGMENT: 'Duct', IFCPIPESEGMENT: 'Pipe', IFCDUCTFITTING: 'Duct fitting', IFCPIPEFITTING: 'Pipe fitting', IFCSHADINGDEVICE: 'Shading device' };

export function typeName(type) {
  const plain = type.replace(/^IFC/, '').toLowerCase();
  return TYPE_NAMES[type] ?? `${plain[0].toUpperCase()}${plain.slice(1)}`;
}

// Elements grouped by their IFC class, for example "Wall (24)". One element can be several shapes,
// such as the layers of a wall; those carry the same element number.
export function byType(object) {
  const groups = new Map();
  object.traverse((node) => {
    const { ifcType: type, entityIndex, name } = node.userData;
    if (!type) return;
    const label = typeName(type);
    if (!groups.has(label)) groups.set(label, new Map());
    const elements = groups.get(label);
    const key = entityIndex ?? node.uuid;
    if (!elements.has(key)) elements.set(key, { label: name || node.name, objects: [] });
    elements.get(key).objects.push(node);
  });
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([label, elements]) => {
    const children = [...elements.values()];
    return { label: `${label} (${children.length})`, objects: children.flatMap((c) => c.objects), children };
  });
}
