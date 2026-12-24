import { useEffect } from 'react';

/** The components of the IDE are dark when the page has this class. */
export function useDarkClass(): void {
  useEffect(() => {
    const update = () => {
      const { classList } = document.body;
      const light = classList.contains('vscode-light') || classList.contains('vscode-high-contrast-light');
      document.documentElement.classList.toggle('dark', !light);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
}
