// Shared by desktop, web and the phone PWA. Keep the default focus on Cancel
// so a scanner's Enter suffix cannot confirm a removal.
export function confirmRemoval(scan, part) {
  const pending = !part;
  const dialog = document.createElement('dialog');
  dialog.className = 'inv-remove-dialog';
  dialog.setAttribute('aria-labelledby', 'inv-remove-title');
  dialog.setAttribute('aria-describedby', 'inv-remove-summary');
  const add = (parent, tag, text, className = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    parent.append(node);
    return node;
  };
  add(dialog, 'h2', pending ? 'Remove rejected scan?' : 'Remove scan?').id = 'inv-remove-title';
  add(dialog, 'p', pending ? 'This removes the rejected scan from this device only.'
    : 'This will subtract ' + scan.packages * scan.pieces + (scan.packages * scan.pieces === 1 ? ' piece' : ' pieces') + ' from the count.').id = 'inv-remove-summary';
  const detail = add(dialog, 'div', '', 'inv-remove-detail');
  add(detail, 'strong', part || scan.part_number || scan.code);
  add(detail, 'span', scan.area.replace('_', ' ') + ' · Bay ' + (scan.bay || scan.code));
  if (scan.counter_name) add(detail, 'span', scan.counter_name);
  if (scan.scanned_at) add(detail, 'span', new Date(scan.scanned_at).toLocaleString());
  const actions = add(dialog, 'nav', '', 'inv-actions');
  const cancel = add(actions, 'button', 'Cancel', 'inv-secondary');
  const remove = add(actions, 'button', 'Remove scan', 'inv-primary primary');
  cancel.autofocus = true;
  cancel.onclick = () => dialog.close();
  remove.onclick = () => dialog.close('remove');
  dialog.addEventListener('keydown', event => event.stopPropagation());
  return new Promise(resolve => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'remove');
    };
    (document.querySelector('.phone-inventory') || document.body).append(dialog);
    dialog.showModal();
  });
}
