import { parseHTML } from 'linkedom';
import TurndownService from 'turndown';
import { appUrl } from './connect.ts';

function destination(href: string, base: string): URL | null {
  if (!URL.canParse(href, base))
    return null;
  const url = new URL(href, base);
  if (['www.google.com', 'google.com', 'gemini.google.com'].includes(url.hostname) &&
      url.pathname === '/url') {
    const target = url.searchParams.get('q') ?? url.searchParams.get('url');
    if (target)
      return URL.canParse(target, base) ? new URL(target, base) : null;
  }
  return url;
}

export function toMarkdown(html: string, base = appUrl) {
  const { document } = parseHTML('<html><body></body></html>');
  const root = document.body;
  root.innerHTML = html;
  root.querySelectorAll('button, [role="button"], [aria-hidden="true"], [data-hide-from-message-actions], script, style').forEach(node => node.remove());
  const docLinks = new Set<string>();
  for (const anchor of root.querySelectorAll('a[href]')) {
    const url = destination(anchor.getAttribute('href')!, base);
    if (!url || !['https:', 'http:', 'mailto:'].includes(url.protocol)) {
      anchor.removeAttribute('href');
      continue;
    }
    anchor.setAttribute('href', url.href);
    if (url.hostname === 'docs.google.com')
      docLinks.add(url.href);
  }

  const service = new TurndownService({
    headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', strongDelimiter: '**',
  });
  service.addRule('geminiTable', {
    filter: 'table',
    replacement(_content, node) {
      const rows = Array.from((node as HTMLElement).querySelectorAll('tr')).map(row =>
        Array.from(row.children).filter(cell => cell.matches('th, td')).map(cell =>
          service.turndown(cell.innerHTML).trim().replace(/(?<!\\)\|/g, '\\|').replace(/\n+/g, '<br>')));
      if (rows.length === 0)
        return '';
      const width = Math.max(...rows.map(row => row.length));
      const format = (row: string[]) =>
        '| ' + Array.from({ length: width }, (_, index) => row[index] ?? '').join(' | ') + ' |';
      const [heading, ...data] = rows;
      const separator = Array<string>(width).fill('---');
      return '\n\n' + [format(heading), format(separator), ...data.map(format)].join('\n') + '\n\n';
    },
  });
  return { markdown: service.turndown(root.innerHTML), doc_links: [...docLinks] };
}
