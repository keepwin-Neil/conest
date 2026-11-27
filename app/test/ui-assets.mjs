const mainUiAssets=new Set([
  'index.html','app.js','style.css','companion-figure.js','home-theme.css',
  'art/home-doorway.webp','art/home-mom.webp','art/home-dragon.webp','art/home-fish.webp'
]);

export const isMainUiAsset=file=>mainUiAssets.has(file);

export function uiContentType(file) {
  if (file.endsWith('.js')) return 'text/javascript;charset=utf-8';
  if (file.endsWith('.css')) return 'text/css;charset=utf-8';
  if (file.endsWith('.webp')) return 'image/webp';
  return 'text/html;charset=utf-8';
}
