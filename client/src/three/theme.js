// The scenes take their colours from the same CSS variables as the rest of the app, in both themes.
export const themeColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim() || '#888888';

/** Calls back whenever the theme toggle flips <html data-theme>. Returns the way to stop. */
export const onThemeChange = (callback) => {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
};

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const webglAvailable = () => {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
};
