import { describe, expect, it } from 'vitest';
import { cachedExcerpt, excerpt, plainText, renderMarkdown } from '../src/lib/markdown';

describe('renderMarkdown', () => {
  it('renders basic markdown', () => {
    const html = renderMarkdown('# Title\n\n**bold** and _it_\n\n- a\n- b');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<li>a</li>');
  });

  it('strips scripts, event handlers and javascript: links', () => {
    const html = renderMarkdown(
      '<script>alert(1)</script><img src=x onerror="alert(1)"><a href="javascript:alert(1)">x</a><iframe src="https://evil"></iframe><div style="position:fixed">s</div>',
    );
    expect(html).not.toMatch(/<script|onerror|javascript:|<iframe|style=/i);
  });

  it('keeps blob: images (pasted, not yet uploaded) but still drops other schemes', () => {
    expect(renderMarkdown('![a](blob:http://localhost/123)')).toContain('src="blob:http://localhost/123"');
    expect(renderMarkdown('[x](vbscript:msgbox) [y](data:text/html,hi)')).not.toMatch(/vbscript:|data:text/);
  });

  it('opens links in a new tab without referrer', () => {
    const html = renderMarkdown('[site](https://example.com)');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  it('handles empty input', () => {
    expect(renderMarkdown('')).toBe('');
  });

  it('keeps uploaded image links (same-origin /api/files) as images', () => {
    const html = renderMarkdown('![Plan](/api/files/123e4567-e89b-42d3-a456-426614174000)');
    expect(html).toContain('<img src="/api/files/123e4567-e89b-42d3-a456-426614174000" alt="Plan"');
    expect(html).toContain('referrerpolicy="no-referrer"');
  });

  it('wraps tables in a sideways-scrolling box', () => {
    const html = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(html.startsWith('<div class="md-table"><table>')).toBe(true);
    expect(html.trim().endsWith('</table></div>')).toBe(true);
  });
});

describe('plainText', () => {
  it('drops the markup and joins paragraphs, lists and line breaks into one line', () => {
    expect(plainText('**Goal**\n\nBuild a *robot*:\n\n- [parts](https://example.com)\n- code')).toBe('Goal Build a robot: parts code');
    expect(plainText('first  \nsecond')).toBe('first second');
  });

  it('decodes entities instead of showing them', () => {
    expect(plainText('Tom & "Jerry" < 3')).toBe('Tom & "Jerry" < 3');
  });

  it('is empty for empty text and for a lone image', () => {
    expect(plainText('')).toBe('');
    expect(plainText('![Plan](/api/files/123e4567-e89b-42d3-a456-426614174000)')).toBe('');
  });
});

describe('excerpt', () => {
  it('keeps short texts whole and shortens long ones', () => {
    expect(excerpt('**Goal**: build a robot')).toBe('Goal: build a robot');
    const long = excerpt('**Goal**: ' + 'word '.repeat(2000));
    expect(long).toMatch(/^Goal: word word .*…$/);
    expect(long.length).toBeLessThanOrEqual(301);
  });

  it('finds the text behind a long start without any', () => {
    const image = '![Plan](/api/files/123e4567-e89b-42d3-a456-426614174000)\n\n';
    expect(excerpt(image.repeat(30) + 'Build a *robot*')).toBe('Build a robot');
    expect(excerpt(`[Plan](https://example.com/${'x'.repeat(1500)}) and more`)).toBe('Plan and more');
  });

  it('gives the same result from the cache', () => {
    const cached = cachedExcerpt();
    expect([cached('*a*'), cached('*b*'), cached('*a*'), cached('')]).toEqual(['a', 'b', 'a', '']);
  });
});
