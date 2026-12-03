// The side panel can be folded away to give the model the whole window.
export function createPanel() {
  const $ = (id) => document.getElementById(id);
  const set = (open, remember = true) => {
    document.body.dataset.panel = open ? 'open' : 'closed';
    $('panel-show').hidden = open;
    if (remember) try { localStorage.setItem('notacad-panel', open ? 'open' : 'closed'); } catch { /* storage can be blocked for local files */ }
  };
  let saved = true;
  try { saved = localStorage.getItem('notacad-panel') !== 'closed'; } catch { /* as above */ }
  set(saved, false);
  $('panel-hide').addEventListener('click', () => { set(false); $('panel-show').focus(); });
  $('panel-show').addEventListener('click', () => { set(true); $('panel-hide').focus(); });
  // Folding the panel away must not hide that there is something to read in it.
  const notes = () => {
    const items = [...$('issues').children].filter((li) => li.textContent !== 'Nothing reported.').length;
    $('panel-show').textContent = items ? `Show info (${items} ${items === 1 ? 'note' : 'notes'})` : 'Show info';
  };
  new MutationObserver(notes).observe($('issues'), { childList: true });
  return {
    toggle: () => set(document.body.dataset.panel === 'closed'),
    // Something in the panel needs to be seen; the saved choice is left alone.
    reveal: () => set(true, false),
  };
}
