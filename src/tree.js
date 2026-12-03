// The Objects list: layers, parts or element types, each with a show/hide box.
// A node is { label, detail?, color?, objects: [THREE.Object3D], children?: [node], open? }.

const drawable = (object) => { let found = false; object.traverse((n) => { if (n.geometry) found = true; }); return found; };

// A list built straight from the model's own hierarchy, for formats with named parts.
export function hierarchy(object) {
  const nodes = (parent) => parent.children.filter(drawable).map((child, i) => {
    let current = child;
    let name = current.userData.name || current.name;
    // Skip wrappers that add nothing.
    while (!current.geometry && current.children.filter(drawable).length === 1) {
      current = current.children.filter(drawable)[0];
      name ||= current.userData.name || current.name;
    }
    const children = current.geometry ? [] : nodes(current);
    return { label: name || `${children.length ? 'Group' : 'Part'} ${i + 1}`, objects: [child], children };
  });
  let list = nodes(object);
  while (list.length === 1 && list[0].children.length) list = list[0].children;
  return list;
}

export function createTree(viewport) {
  const $ = (id) => document.getElementById(id);
  let entries = [];
  let selected = null;

  const refresh = () => {
    for (const e of entries) {
      const on = e.node.objects.filter((o) => o.visible).length;
      e.box.checked = on === e.node.objects.length;
      e.box.indeterminate = on > 0 && !e.box.checked;
    }
  };

  function setVisible(nodes, visible) {
    for (const node of nodes) for (const object of node.objects) object.visible = visible;
    // Switching something on has to switch on whatever contains it.
    if (visible) for (const node of nodes) for (let e = entries.find((x) => x.node === node); e; e = e.parent) for (const o of e.node.objects) o.visible = true;
    refresh();
    viewport.render();
  }

  function select(entry, scroll) {
    selected?.row.classList.remove('selected');
    selected = entry === selected && !scroll ? null : entry;
    if (selected) {
      selected.row.classList.add('selected');
      for (let e = selected.parent; e; e = e.parent) e.details.open = true;
      if (scroll) selected.row.scrollIntoView({ block: 'nearest' });
    }
    $('objects-hide').disabled = !selected;
    $('objects-only').disabled = !selected;
    viewport.select(selected?.node.objects);
  }

  function build(node, parent) {
    const row = document.createElement('div');
    row.className = 'row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.setAttribute('aria-label', `Show ${node.label}`);
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'name';
    name.textContent = node.label;
    if (node.color !== undefined) {
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.backgroundColor = `#${node.color.toString(16).padStart(6, '0')}`;
      row.append(box, swatch, name);
    } else row.append(box, name);
    if (node.detail) {
      const detail = document.createElement('span');
      detail.className = 'muted';
      detail.textContent = node.detail;
      row.append(detail);
    }
    const entry = { node, parent, row, box };
    entries.push(entry);
    box.addEventListener('change', () => setVisible([node], box.checked));
    name.addEventListener('click', () => select(entry));

    const item = document.createElement('li');
    if (node.children?.length) {
      const details = document.createElement('details');
      details.open = !!node.open;
      const summary = document.createElement('summary');
      summary.append(row);
      // Clicks on the row's controls must not fold the list.
      box.addEventListener('click', (e) => e.stopPropagation());
      name.addEventListener('click', (e) => e.preventDefault());
      const list = document.createElement('ul');
      entry.details = details;
      for (const child of node.children) list.append(build(child, entry));
      details.append(summary, list);
      item.append(details);
    } else {
      row.classList.add('leaf');
      item.append(row);
    }
    return item;
  }

  function set(nodes) {
    entries = [];
    selected = null;
    $('objects-list').replaceChildren();
    const worthwhile = nodes?.length > 1 || nodes?.[0]?.children?.length > 1;
    $('objects').hidden = !worthwhile;
    if (!worthwhile) return;
    for (const node of nodes) $('objects-list').append(build(node, null));
    $('objects-hide').disabled = true;
    $('objects-only').disabled = true;
    refresh();
  }

  function hideSelected() {
    if (!selected) return;
    setVisible([selected.node], false);
    select(null, false);
  }

  $('objects-all').addEventListener('click', () => setVisible(entries.map((e) => e.node), true));
  $('objects-hide').addEventListener('click', hideSelected);
  $('objects-only').addEventListener('click', () => {
    if (!selected) return;
    const keep = selected;
    for (const e of entries) for (const o of e.node.objects) o.visible = false;
    const under = entries.filter((e) => { for (let x = e; x; x = x.parent) if (x === keep) return true; return false; });
    setVisible(under.map((e) => e.node), true);
  });

  return {
    set, hideSelected,
    // Selects the most specific entry that holds the clicked object.
    reveal(object) {
      const ancestors = new Map();
      for (let n = object, depth = 0; n; n = n.parent, depth++) ancestors.set(n, depth);
      let best = null;
      let bestDepth = Infinity;
      for (const e of entries) {
        for (const o of e.node.objects) if (ancestors.has(o) && (ancestors.get(o) < bestDepth || (ancestors.get(o) === bestDepth && e.parent))) { best = e; bestDepth = ancestors.get(o); }
      }
      if (best) select(best, true);
      else if (!object && selected) select(null, false);
    },
    clearSelection() { if (selected) select(null, false); },
  };
}
