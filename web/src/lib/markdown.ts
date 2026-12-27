import DOMPurify from 'dompurify';
import { marked } from 'marked';

let hooked = false;

/**
 * The ONLY way to turn user-provided Markdown into HTML in this app. Output is sanitised with DOMPurify;
 * links open in a new tab without referrer. Use via <Markdown source=... />, never {@html} directly.
 */
export function renderMarkdown(source: string): string {
  if (!hooked) {
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer nofollow');
      } else if (node.tagName === 'IMG') {
        // External https images are allowed by the CSP (img-src); never leak the page URL to their host.
        node.setAttribute('referrerpolicy', 'no-referrer');
        node.setAttribute('loading', 'lazy');
      }
    });
    hooked = true;
  }
  const html = marked.parse(source ?? '', { async: false, gfm: true, breaks: true }) as string;
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'button', 'textarea', 'select'],
    FORBID_ATTR: ['style'],
    // DOMPurify's default list plus blob: (same-origin only; pasted images shown before they are uploaded).
    ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  });
  // Wide tables scroll sideways inside their own box on phones (the table itself keeps full width).
  return clean.replace(/<table(\s[^>]*)?>/g, '<div class="md-table"><table$1>').replace(/<\/table>/g, '</table></div>');
}

/** The text of a Markdown source without its formatting and images, on one line: for previews in lists. */
export function plainText(source: string): string {
  const html = renderMarkdown(source).replace(/<br\s*\/?>/g, ' ');
  return (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** How much of a text a preview in a list needs at most, and how much Markdown is rendered to get it. */
const EXCERPT_CHARS = 300;
const EXCERPT_SOURCE_CHARS = 1000;

/**
 * The beginning of a Markdown source as plain text. Rendering is slow for long descriptions, so only their start is
 * rendered, unless it holds little text (e.g. only images or long links).
 */
export function excerpt(source: string): string {
  const shorten = (text: string) => (text.length > EXCERPT_CHARS ? text.slice(0, EXCERPT_CHARS).trimEnd() + '…' : text);
  if (source.length > EXCERPT_SOURCE_CHARS) {
    // Cut between words, so that no link address is cut in half.
    const start = plainText(source.slice(0, EXCERPT_SOURCE_CHARS + 1).replace(/\S*$/, ''));
    if (start.length > EXCERPT_CHARS) return shorten(start);
  }
  return shorten(plainText(source));
}

/** `excerpt` that remembers its results, for lists that are drawn again after every change. Freed with its owner. */
export function cachedExcerpt(): (source: string) => string {
  const known = new Map<string, string>();
  return (source) => {
    let text = known.get(source);
    if (text === undefined) known.set(source, (text = excerpt(source)));
    return text;
  };
}
