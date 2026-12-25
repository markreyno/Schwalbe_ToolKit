export function inventoryBrowserUrl(development: boolean) {
  return development
    ? 'http://127.0.0.1:5174/tools/inventory'
    : 'http://127.0.0.1:8787/tools/inventory';
}
