import { describe, expect, it } from 'vitest';
import {
  defaultLocale,
  getMessages,
  getMessagesSubset,
  i18n,
  type Locale,
  supportedLocales,
  t,
} from '../src/index';

describe('i18n', () => {
  it('exposes zh-CN as default locale with all five namespaces', () => {
    expect(defaultLocale).toBe('zh-CN');
    expect(supportedLocales).toContain('zh-CN');
    const messages = getMessages();
    expect(Object.keys(messages).sort()).toEqual([
      'admin',
      'common',
      'home',
      'site',
      'tools',
    ]);
  });

  it('resolves dotted keys across all namespaces and keeps t/i18n equivalent', () => {
    expect(t('home.title')).toBe('Myon');
    expect(i18n('home.title')).toBe('Myon');
    expect(t('common.actions.all')).toBe('全部');
    expect(t('common.chapters.articles')).toBe(
      getMessages().common.chapters.articles,
    );
    expect(t('site.articles.title')).toBe('文章');
    expect(t('tools.index.title')).toBe('工具');
    expect(t('admin.layout.nav.overview')).toBe('总览');
  });

  it('interpolates {param} placeholders and leaves missing placeholders untouched', () => {
    expect(
      t('site.articles.footRange', { page: 2, totalPages: 5, total: 42 }),
    ).toBe('第 2 / 5 页 · 共 42 篇');
    expect(t('common.nav.homeAria', { name: 'Myon' })).toBe('Myon 首页');
    expect(t('common.nav.homeAria')).toBe('{name} 首页');
  });

  it('supports passing locale as second or third argument and falls back to default', () => {
    expect(t('home.title', 'zh-CN')).toBe('Myon');
    expect(t('common.nav.homeAria', { name: 'Myon' }, 'zh-CN')).toBe(
      'Myon 首页',
    );
    expect(getMessages('en-US' as Locale)).toEqual(getMessages('zh-CN'));
    expect(t('non.existent.key')).toBe('non.existent.key');
  });

  it('returns only requested namespaces from getMessagesSubset', () => {
    const subset = getMessagesSubset(['common', 'site']);
    expect(Object.keys(subset).sort()).toEqual(['common', 'site']);
    expect(subset.common.actions.save).toBe('保存');
    expect(subset.site.gallery.title).toBe('展柜');
  });
});
