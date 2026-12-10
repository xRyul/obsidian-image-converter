import { describe, it, expect } from 'vitest';
import { decodedAddress, drawnPath, samePath, withoutCode, writtenImages } from '../../../src/ImageCaptionSource';

const tag = '<img src="https://example.com/a.png" alt="A">';
const lines = (...text: string[]) => text.join('\n');
/** The images written, as kind, address and alt text, with the line each starts on */
const written = (markdown: string) => writtenImages(markdown).map(({ line, kind, address, alt }) => `${line} ${kind} ${address} ${alt}`);
/** The fastest of three runs, in milliseconds, at least one */
const fastest = (run: () => void) => Math.max(1, Math.min(...[0, 1, 2].map(() => {
  const start = performance.now();
  run();
  return performance.now() - start;
})));

describe('withoutCode: <img> tags written as code are text, not tags', () => {
  it('empties a code block, and keeps the lines around it and the line numbers', () => {
    expect(withoutCode(lines('before', '```html', tag, '```', 'after'))).toBe(lines('before', '', '', '', 'after'));
  });

  it('empties a ~~~ code block, and one in a callout, whose ">" markers it leaves out', () => {
    expect(withoutCode(lines('~~~', tag, '~~~', 'after'))).toBe(lines('', '', '', 'after'));
    expect(withoutCode(lines('> [!note]', '> ```', `> ${tag}`, '> ```', '> after'))).toBe(lines('[!note]', '', '', '', 'after'));
  });

  it('ends a code block only at a fence as long as its own, or longer, of the same character', () => {
    expect(withoutCode(lines('````', '```', tag, '~~~~', '`````', 'after'))).toBe(lines('', '', '', '', '', 'after'));
  });

  it('ends a code block in a callout or quote where the callout ends, unclosed', () => {
    expect(withoutCode(lines('> [!note]', '> ```', '> code', '', tag))).toBe(lines('[!note]', '', '', '', tag));
    expect(withoutCode(lines('> > ```', '> > code', '>', `> ${tag}`))).toBe(lines('', '', '', tag));
  });

  it('ends a code block in a list item where the item ends, unclosed', () => {
    expect(withoutCode(lines('- item', '  ```', `  ${tag}`, `- next ${tag}`))).toBe(lines('- item', '', '', `- next ${tag}`));
    // Inside the item, a line indented less than the fence is still code
    expect(withoutCode(lines('- item', '    ```', `  ${tag}`, '    ```', 'after'))).toBe(lines('- item', '', '', '', 'after'));
  });

  it('empties an indented code block, after a blank line, in the note and in a callout', () => {
    expect(withoutCode(lines('text', '', `    ${tag}`, '', `\t${tag}`, 'after'))).toBe(lines('text', '', '', '', '', 'after'));
    expect(withoutCode(lines('> [!note]', '>', `>     ${tag}`))).toBe(lines('[!note]', '', ''));
  });

  it('keeps an indented line that goes on with a paragraph, or is a list item\'s, or is inside an HTML block', () => {
    expect(withoutCode(lines('text', `    ${tag}`))).toBe(lines('text', `    ${tag}`));
    expect(withoutCode(lines('- item', '', `    ${tag}`))).toBe(lines('- item', '', `    ${tag}`));
    expect(withoutCode(lines('<div>', `    ${tag}`, '</div>'))).toBe(lines('<div>', `    ${tag}`, '</div>'));
  });

  it('empties inline code, %% comments and HTML comments, and keeps their line breaks', () => {
    expect(withoutCode(`a \`${tag}\` b \`\`${tag}\`\` c %%${tag}%% d <!-- ${tag} --> e`)).toBe('a  b  c  d  e');
    expect(withoutCode(lines('a %%', tag, '%% b'))).toBe(lines('a ', '', ' b'));
  });

  it('keeps a tag that is not code', () => {
    expect(withoutCode(`text ${tag}`)).toBe(`text ${tag}`);
  });

  it('empties inline code that goes on to the next line of its paragraph', () => {
    expect(withoutCode(`a \`code\n${tag}\` b`)).toBe('a \n b');
    expect(withoutCode(`> a \`code\n> ${tag}\` b`)).toBe('a \n b');
  });

  it('keeps a tag after a backtick with no partner in its paragraph, which is no inline code', () => {
    const markdown = lines('Press the ` key.', '', '> [!note]', `> ${tag}`, '', 'Run `npm test`.');
    expect(withoutCode(markdown)).toBe(lines('Press the ` key.', '', '[!note]', tag, '', 'Run .'));
  });

  it('ends inline code at a blank line in a callout or quote, and at one with spaces in it', () => {
    expect(withoutCode(lines('> Press the ` key.', '>', `> ${tag}`, '>', '> Run `npm test`.'))).toContain(tag);
    expect(withoutCode(lines('> > Press the ` key.', '> >', `> > ${tag} \`x\``))).toContain(tag);
    expect(withoutCode(lines('Press the ` key.', ' \t', `${tag} \`x\``))).toContain(tag);
    expect(withoutCode(lines('Press the ` key.\r', '\r', `${tag} \`x\`\r`))).toContain(tag);
  });

  it('pairs the backticks after a stray one with each other: their code left out, the text between kept', () => {
    const other = tag.replace('a.png', 'b.png');
    expect(withoutCode(lines('A stray ` here.', '', `Use \`${tag}\` and ${other} and \`y\`.`))).toBe(lines('A stray ` here.', '', `Use  and ${other} and .`));
  });

  it('pairs a run of backticks only with a run as long', () => {
    expect(withoutCode(`a \`\`x \` ${tag}\`\` b`)).toBe('a  b');
    expect(withoutCode(`a \`\`\` ${tag} \` b`)).toBe(`a \`\`\` ${tag} \` b`);
  });

  it('ends inline code with its list item, which needs no blank line before the next', () => {
    expect(withoutCode(lines('- Press ` to toggle', `- ${tag}`, '- Run `npm test`'))).toBe(lines('- Press ` to toggle', `- ${tag}`, '- Run '));
    expect(withoutCode(lines('> - Press ` to toggle', `> - ${tag}`, '> - Run `npm test`'))).toContain(tag);
    // A line of the item that is not a new item goes on with its paragraph
    expect(withoutCode(lines('- a `code', `  ${tag}\``, '- b'))).toBe(lines('- a ', '', '- b'));
  });

  it('ends inline code with its heading, and with its table cell and row', () => {
    expect(withoutCode(lines('# The ` key', `${tag} \`x\``))).toBe(lines('# The ` key', `${tag} `));
    expect(withoutCode(lines('| Key | Image |', '| --- | --- |', `| \` | ${tag} |`, '| `x` | b |'))).toBe(lines('| Key | Image |', '| --- | --- |', `| \` | ${tag} |`, '|  | b |'));
    expect(withoutCode(lines('> | Key | Image | Code |', '> | - | :-: | -: |', `> | \` | ${tag} | \`x\` |`))).toContain(tag);
    // A "|" a backslash escapes is in its cell, as is a table's in an image's alt text
    expect(withoutCode(lines('| A | B |', '|---|---|', '| `a \\| b` | c |'))).toBe(lines('| A | B |', '|---|---|', '|  | c |'));
  });

  it('ends inline code at a setext heading\'s underline, === or ---, which ends its paragraph', () => {
    for (const underline of ['---', '===', '  -', '====  ']) {
      expect(withoutCode(lines('Press the ` key', underline, `${tag} \`x\``))).toBe(lines('Press the ` key', underline, `${tag} `));
    }
    expect(withoutCode(lines('- Press the ` key', '  ---', `  ${tag} \`x\``))).toContain(tag);
  });

  it('ends inline code at a thematic break, ***, ___ or ---, also in a callout and after one', () => {
    for (const rule of ['***', '___', '* * *', '_ _ _', '- - -', ' ***  ']) {
      expect(withoutCode(lines('Press the ` key', rule, `${tag} \`x\``))).toBe(lines('Press the ` key', rule, `${tag} `));
    }
    expect(withoutCode(lines('> Press the ` key', '> ***', `> ${tag} \`x\``))).toBe(lines('Press the ` key', '***', `${tag} `));
    // No lazy line of the callout: a thematic break after it
    expect(withoutCode(lines('> Press the ` key', '---', `${tag} \`x\``))).toBe(lines('Press the ` key', '---', `${tag} `));
    // A thematic break is no paragraph: a line of "=" right after it is text, whose paragraph goes on
    expect(withoutCode(lines('***', '===', '`a', 'b`'))).toBe(lines('***', '===', '', ''));
  });

  it('goes on with a paragraph at a line of "=" a quote\'s paragraph takes lazily, and at "**" or "--"', () => {
    expect(withoutCode(lines('> a `code', '===', `${tag}\` b`))).toBe(lines('a ', '', ' b'));
    expect(withoutCode(lines('a `code', '**', `${tag}\` b`))).toBe(lines('a ', '', ' b'));
    expect(withoutCode(lines('`code', '--', '', `${tag}\``))).toBe(lines('`code', '--', '', `${tag}\``));
  });

  it('reads lines with "|" that are not under a delimiter row with as many cells as one paragraph', () => {
    expect(withoutCode(lines('a | ` | b', `${tag} | \`x\``))).toBe(lines('a | ', 'x`'));
    expect(withoutCode(lines('a | `', '| --- | --- | --- |', `${tag} \``))).toBe(lines('a | ', '', ''));
  });

  it('takes a backslash in inline code as itself, so `C:\\` is code, and one before a backtick outside code as an escape', () => {
    expect(withoutCode(`Root is \`C:\\\` and ${tag} then \`x\``)).toBe(`Root is  and ${tag} then `);
    expect(withoutCode(`Not code: \\\`, ${tag}, \`x\``)).toBe(`Not code: \\\`, ${tag}, `);
    // An escaped backslash escapes nothing after it
    expect(withoutCode(`a \\\\\`${tag}\` b`)).toBe('a \\\\ b');
    // A backtick escaped leaves the rest of its run, which opens code
    expect(withoutCode(`a \\\`\`\`${tag}\`\` b`)).toBe('a \\` b');
  });

  it('ends a code block only at a fence indented less than four spaces more than its block', () => {
    const markdown = lines('```markdown', '- item', '    ```js', '    code', '    ```', '```', '', tag);
    expect(withoutCode(markdown)).toBe(lines('', '', '', '', '', '', '', tag));
    expect(withoutCode(lines('- item', '  ```', '  code', '     ```', '  ```', tag))).toBe(lines('- item', '', '', '', '', tag));
    expect(withoutCode(lines('```', 'code', '   ```', tag))).toBe(lines('', '', '', tag));
  });

  it('reads a long table in a time that grows with its length, not faster', () => {
    const table = (rows: number) => lines('| A | B |', '| --- | --- |', ...Array.from({ length: rows }, () => '| `a` ` | `b` |'));
    const [short, long] = [table(2000), table(16000)];
    // Quadratic, 8 times the rows took about 64 times as long; linear, about 8 times
    expect(fastest(() => withoutCode(long))).toBeLessThan(fastest(() => withoutCode(short)) * 30);
  });

  it('reads a long paragraph of inline code in a time that grows with its length, not faster', () => {
    const paragraph = (spans: number) => Array.from({ length: spans }, (_, n) => (n % 2 ? '`a` ' : '`` ` ')).join('');
    const [short, long] = [paragraph(4000), paragraph(32000)];
    expect(fastest(() => withoutCode(long))).toBeLessThan(fastest(() => withoutCode(short)) * 30);
  });
});

describe('writtenImages', () => {
  it('gives Markdown images and HTML <img> tags in their order, with their lines', () => {
    expect(written(lines(
      '![First|200](https://example.com/a.png) <img src="https://example.com/b.png" alt="HTML">',
      '',
      '> [!note]',
      '> ![Callout](https://example.com/c.png "A title")',
    ))).toEqual([
      '0 markdown https://example.com/a.png First',
      '0 html https://example.com/b.png HTML',
      '3 markdown https://example.com/c.png Callout',
    ]);
  });

  it('reads an <img> tag on two lines of a callout, and a ">" in a quoted value', () => {
    expect(written(lines('> [!note]', '> <img src="https://example.com/a.png"', '> alt="Split > alt" width="120">'))).toEqual([
      '1 html https://example.com/a.png Split > alt',
    ]);
  });

  it('reads the tags after a <textarea>, <style> or <script> left open', () => {
    expect(written(lines('A <textarea> left open', '', '<style>', '', tag))).toEqual(['4 html https://example.com/a.png A']);
  });

  it('leaves out the images written in code', () => {
    expect(written(lines('`![Code](https://example.com/a.png)`', '', '    ![Indented](https://example.com/b.png)', '', '```', tag, '```'))).toEqual([]);
  });

  it('decodes entities and escapes as the browser and Markdown do, and URI-decodes the address', () => {
    expect(written(lines(
      '<img src="https://example.com/a.png?x=1&amp;y=2" alt="A &amp; B">',
      '![Tom \\& Jerry\\|120](<https://example.com/my photo.png>)',
      '![Encoded](https://example.com/my%20photo.png)',
    ))).toEqual([
      '0 html https://example.com/a.png?x=1&y=2 A & B',
      '1 markdown https://example.com/my photo.png Tom & Jerry',
      '2 markdown https://example.com/my photo.png Encoded',
    ]);
  });

  it('gives a reference-style image the address of its definition', () => {
    expect(written(lines('![Logo][logo] ![Shortcut] ![Collapsed][]', '', '[logo]: https://example.com/logo.png', '[shortcut]: <https://example.com/s.png>', '[Collapsed]: https://example.com/c.png'))).toEqual([
      '0 markdown https://example.com/logo.png Logo',
      '0 markdown https://example.com/s.png Shortcut',
      '0 markdown https://example.com/c.png Collapsed',
    ]);
  });

  it('gives no image for a wiki link embed, a reference without a definition, or a link that is not an image', () => {
    expect(written('![[photo.png|Caption]] ![Nothing][missing] [Link](https://example.com/a.png)')).toEqual([]);
  });

  it('gives a file on this device the path to compare: a file: address\'s, an HTML tag\'s, not a Markdown vault path\'s', () => {
    const images = writtenImages(lines(
      '![Device](file:///C:/Users/Me/Pictures/Holiday%20photo.png)',
      '<img src="attachments/a.png" alt="Vault HTML">',
      '![Vault](attachments/b.png)',
      '![Web](https://example.com/c.png)',
    ));
    expect(images.map(({ localPath }) => localPath)).toEqual(['c:/users/me/pictures/holiday photo.png', 'attachments/a.png', null, null]);
  });

  it('reads an address whose brackets are in each other, or that goes on to the next line, as Obsidian does', () => {
    expect(written(lines(
      '![Plot](https://example.org/fig(a(b)).png)',
      '![Next line](',
      '  https://example.com/b.png',
      ')',
      '> ![Callout](',
      '> https://example.com/c.png "Title"',
      '> )',
      '![Title on the next line](https://example.com/d.png',
      '"Title")',
    ))).toEqual([
      '0 markdown https://example.org/fig(a(b)).png Plot',
      '1 markdown https://example.com/b.png Next line',
      '4 markdown https://example.com/c.png Callout',
      '7 markdown https://example.com/d.png Title on the next line',
    ]);
  });

  it('gives no image for an address after a blank line, or with a "(" not closed', () => {
    expect(written(lines('![Blank](', '', 'https://example.com/a.png)', '![Open](https://example.com/b(.png)'))).toEqual([]);
  });

  it('reads a reference definition whose address is on the next line', () => {
    expect(written(lines('![Plot][p]', '', '[p]:', '  https://example.com/p.png', '', '> [q]:', '> https://example.com/q.png', '', '![Q][q]'))).toEqual([
      '0 markdown https://example.com/p.png Plot',
      '8 markdown https://example.com/q.png Q',
    ]);
  });

  it('gives no image for a "!" or "<" a backslash escapes, which Markdown shows as text', () => {
    expect(written('\\![Logo](https://example.com/l.png) \\<img src="https://example.com/h.png" alt="HTML">')).toEqual([]);
    expect(written('!\\[Logo](https://example.com/l.png)')).toEqual([]);
    // An escaped backslash escapes nothing after it
    expect(written('\\\\![Logo](https://example.com/l.png)')).toEqual(['0 markdown https://example.com/l.png Logo']);
  });

  it('decodes an address with a "%" on its own as Reading view\'s, which gives it as "%25"', () => {
    expect(written('![A](https://example.com/100%/my%20figure.png)')).toEqual(['0 markdown https://example.com/100%/my figure.png A']);
    expect(decodedAddress('https://example.com/100%25/my%20figure.png')).toBe('https://example.com/100%/my figure.png');
    // What decodeURI() leaves encoded stays so, and bytes that are not UTF-8 stay encoded
    expect(decodedAddress('a%2Fb%3Fc%23d%20e')).toBe('a%2Fb%3Fc%23d e');
    expect(decodedAddress('%E2%82%AC %FF %E2%82')).toBe('€ %FF %E2%82');
  });

  it('gives no image for a note without one', () => {
    expect(writtenImages('Just text, `code` and [a link](https://example.com).')).toEqual([]);
  });
});

describe('drawnPath and samePath: a file\'s address in Reading view and the path the Markdown gives', () => {
  it('compares an app:// address with a file: address\'s path and a vault path', () => {
    const drawn = drawnPath('app://0123abcd/C:/Users/Me/Pictures/Holiday%20photo.png');
    expect(drawn).toBe('/c:/users/me/pictures/holiday photo.png');
    expect(samePath(drawn, 'c:/users/me/pictures/holiday photo.png')).toBe(true);
    expect(samePath(drawn, 'pictures/holiday photo.png')).toBe(true);
    expect(samePath(drawn, 'photo.png')).toBe(false);
  });

  it('compares a Linux path, and gives none for an address it cannot read', () => {
    expect(samePath(drawnPath('app://0123abcd/home/me/pic.jpg'), 'home/me/pic.jpg')).toBe(true);
    expect(drawnPath('not an address')).toBe('');
  });
});
