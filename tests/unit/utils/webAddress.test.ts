import { describe, expect, it } from 'vitest';
import { isWebUrl, olderWebAddressKeys, webAddressKey } from '../../../src/utils/webAddress';

const site = 'http://127.0.0.1:8080/';

// An address as a Markdown link writes it, and as Obsidian 1.16.2 draws it in Live Preview and in Reading view
const drawn: Array<[written: string, livePreview: string, readingView: string]> = [
  ['a.png?x=1&y=2', 'a.png?x=1&y=2', 'a.png?x=1&y=2'],
  ['a.png?x=1&amp;y=2', 'a.png?x=1&amp;y=2', 'a.png?x=1&y=2'],
  ['a.png?x=1&#38;y=2', 'a.png?x=1&#38;y=2', 'a.png?x=1&y=2'],
  ['100%/a.png', '100%/a.png', '100%25/a.png'],
  ['100%zz.png', '100%zz.png', '100%25zz.png'],
  ['é.png', '%C3%A9.png', '%C3%A9.png'],
  ['a.png?q=é', 'a.png?q=%C3%A9', 'a.png?q=%C3%A9'],
  ['日本.png', '%E6%97%A5%E6%9C%AC.png', '%E6%97%A5%E6%9C%AC.png'],
  ['my fig.png', 'my%20fig.png', 'my%20fig.png'],
  ['a[b].png', 'a[b].png', 'a%5Bb%5D.png'],
  ['a.png?q=a|b', 'a.png?q=a|b', 'a.png?q=a%7Cb'],
  ['a{b}^c.png', 'a%7Bb%7D%5Ec.png', 'a%7Bb%7D%5Ec.png'],
  ["a.png?q='b'", 'a.png?q=%27b%27', "a.png?q='b'"],
  ['x/../a.png', 'a.png', 'x/../a.png'],
];

describe('webAddressKey', () => {
  it.each(drawn)('gives %s one key, as written and as each view draws it', (written, livePreview, readingView) => {
    const key = webAddressKey(site + written);
    expect(webAddressKey(site + livePreview)).toBe(key);
    expect(webAddressKey(site + readingView)).toBe(key);
    expect(webAddressKey(key)).toBe(key);
  });

  it('ignores the capitals of a host, which Live Preview does not keep, but not those of a path', () => {
    expect(webAddressKey('https://Example.com/Pic.png')).toBe('https://example.com/Pic.png');
  });

  // So the alignments saved for them so far keep their key
  it.each([
    'https://example.com/my%20figure%20(3).png?w=200&h=100#part',
    'https://example.com/%C3%A9.png',
    'https://example.com/%c3%a9.png',
    'https://example.com/caf%E9.png',
    'https://example.com/a%5Bb%5D.png?u=https%3A%2F%2Fx.test%2Fa%20b.png',
    'https://example.com/a.png?x=1&copy=2',
  ])('leaves %s as it is', (address) => {
    expect(webAddressKey(address)).toBe(address);
    expect(olderWebAddressKeys(address)).not.toContain(address);
  });

  it.each(['http://', 'http://[::1]/a.png', 'https://example.com/a.png?x=&#x110000;'])('gives %s, which it cannot read, as it is', (address) => {
    expect(webAddressKey(address)).toBe(address);
  });
});

describe('olderWebAddressKeys', () => {
  it('gives the address as Live Preview drew it, for one Reading view draws', () => {
    expect(olderWebAddressKeys(`${site}a.png?x=1&y=2`)).toContain(`${site}a.png?x=1&amp;y=2`);
    expect(olderWebAddressKeys(`${site}100%25/a%5Bb%5D.png?q=1%7C2`)).toContain(`${site}100%/a[b].png?q=1|2`);
  });

  it.each(drawn)('gives %s as written, unless that is its key, and only addresses with the same key', (written) => {
    const key = webAddressKey(site + written);
    const older = olderWebAddressKeys(site + written);
    expect([key, ...older]).toContain(site + written);
    expect(older).not.toContain(key);
    expect(older.map(webAddressKey)).toEqual(older.map(() => key));
  });
});

describe('isWebUrl', () => {
  it('takes http:// and https:// addresses only', () => {
    expect(['http://a.test/b.png', 'https://a.test/b.png', 'data:image/png;base64,AA==', 'app://local/a.png', 'img/http.png'].map(isWebUrl)).toEqual([true, true, false, false, false]);
  });
});
