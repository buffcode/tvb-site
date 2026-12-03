import { emptyStore, newsSchema, type ContentStore } from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import { highlightCard } from '../src/lib/home.ts';
import { siteMenu } from '../src/lib/navigation.ts';
import {
  isPreviewBuild,
  publishedStore,
  scheduledBadge,
  scheduledOnlyMedia,
} from '../src/lib/schedule.ts';

const post = (id: string, publishAt?: string) => ({
  ...newsSchema.parse({ title: id, date: '2026-12-01', ...(publishAt ? { publishAt } : {}) }),
  id,
  body: 'Text',
});

function store(partial: Partial<ContentStore>): ContentStore {
  return { ...emptyStore(), ...partial };
}

const content = store({
  news: [post('jetzt'), post('weihnachten', '2026-12-24')],
  redirects: [
    { from: '/aktuelles/alt/', to: '/aktuelles/weihnachten/' },
    { from: '/aktuelles/frueher/', to: '/aktuelles/jetzt/' },
    { from: '/weihnacht', to: '/aktuelles/weihnachten' },
    { from: '/xmas/', to: 'https://www.tvbiefang1912.de/aktuelles/weihnachten/#gruss' },
  ],
  navigation: {
    main: [
      { label: 'Weihnachten', target: 'news:weihnachten' },
      { label: 'Jetzt', target: 'news:jetzt' },
    ],
    footer: [],
  },
});

describe('isPreviewBuild', () => {
  it('is true only when SITE_PREVIEW is 1', () => {
    expect(isPreviewBuild({ SITE_PREVIEW: '1' })).toBe(true);
    expect(isPreviewBuild({ SITE_PREVIEW: '0' })).toBe(false);
    expect(isPreviewBuild({})).toBe(false);
  });
});

describe('publishedStore', () => {
  it('leaves a post and redirects to it out of a live build before its publishAt day', () => {
    const live = publishedStore(content, '2026-12-23', false);
    expect(live.news.map((n) => n.id)).toEqual(['jetzt']);
    expect(live.redirects).toEqual([{ from: '/aktuelles/frueher/', to: '/aktuelles/jetzt/' }]);
  });

  it('keeps the post on and after its publishAt day', () => {
    for (const today of ['2026-12-24', '2026-12-25']) {
      const live = publishedStore(content, today, false);
      expect(live.news.map((n) => n.id)).toEqual(['jetzt', 'weihnachten']);
      expect(live.redirects).toHaveLength(4);
    }
  });

  it('keeps everything in a preview build', () => {
    expect(publishedStore(content, '2026-12-23', true)).toBe(content);
  });

  it('drops menu items and highlights that point to a scheduled post', () => {
    const live = publishedStore(content, '2026-12-23', false);
    expect(siteMenu(live).main.map((item) => item.label)).toEqual(['Jetzt']);
    expect(highlightCard(live, 'news:weihnachten')).toBeUndefined();
    expect(
      highlightCard(publishedStore(content, '2026-12-24', false), 'news:weihnachten'),
    ).toBeDefined();
  });
});

describe('scheduledBadge', () => {
  it('marks a post before its publishAt day only', () => {
    expect(scheduledBadge(post('w', '2026-12-24'), '2026-12-23')).toEqual({
      label: 'Geplant für 24.12.2026',
      tone: 'warning',
    });
    expect(scheduledBadge(post('w', '2026-12-24'), '2026-12-24')).toBeUndefined();
    expect(scheduledBadge(post('w'), '2026-12-23')).toBeUndefined();
  });

  it('marks a highlighted scheduled post in a preview build', () => {
    const preview = publishedStore(content, '2026-12-23', true);
    expect(highlightCard(preview, 'news:weihnachten', '2026-12-23')?.badge?.label).toBe(
      'Geplant für 24.12.2026',
    );
    expect(highlightCard(preview, 'news:jetzt', '2026-12-23')?.badge).toBeUndefined();
  });
});

describe('scheduledOnlyMedia', () => {
  const withMedia = store({
    news: [
      { ...post('jetzt'), image: { file: 'media/geteilt.webp', alt: 'Geteilt' } },
      {
        ...post('weihnachten', '2026-12-24'),
        image: { file: 'media/baum.webp', alt: 'Baum' },
        gallery: [
          { file: 'media/geteilt.webp', alt: 'Geteilt' },
          { file: 'media/stern.webp', alt: 'Stern' },
        ],
        body: '[Programm](/media/programm.pdf)',
      },
    ],
    media: ['media/baum.webp', 'media/geteilt.webp', 'media/stern.webp', 'media/programm.pdf'],
  });

  it('names files that only scheduled posts use, in a live build before the date', () => {
    expect([...scheduledOnlyMedia(withMedia, '2026-12-23', false)].toSorted()).toEqual([
      'media/baum.webp',
      'media/programm.pdf',
      'media/stern.webp',
    ]);
  });

  it('names nothing on the publishAt day or in a preview build', () => {
    expect(scheduledOnlyMedia(withMedia, '2026-12-24', false).size).toBe(0);
    expect(scheduledOnlyMedia(withMedia, '2026-12-23', true).size).toBe(0);
  });
});
