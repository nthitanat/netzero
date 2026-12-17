const { parseYoutubeKey } = require('./youtube');

const KEY = 'dQw4w9WgXcQ';

test('normalizes YouTube URLs', () => {
  for (const input of [
    `https://youtu.be/${KEY}`,
    `https://www.youtube.com/watch?v=${KEY}&t=1`,
    `https://youtube.com/watch?feature=share&v=${KEY}`,
    `https://m.youtube.com/watch?v=${KEY}`,
    `https://www.youtube.com/shorts/${KEY}`,
    `https://www.youtube.com/embed/${KEY}?start=3`,
    `https://www.youtube-nocookie.com/embed/${KEY}`,
    `http://youtu.be/${KEY}?si=abc`,
    `youtu.be/${KEY}`,
    `  ${KEY}  `,
    KEY
  ]) {
    expect(parseYoutubeKey(input)).toBe(KEY);
  }
});

test('anything else is null', () => {
  for (const input of [
    'https://vimeo.com/1',
    `https://vimeo.com/${KEY}`,
    `https://evil.example/watch?v=${KEY}`,
    `https://youtube.com.evil.example/watch?v=${KEY}`,
    `https://notyoutu.be/${KEY}`,
    `https://user:pw@youtu.be/${KEY}`,
    `https://youtu.be/${KEY}x`,
    'https://youtu.be/short',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/playlist?list=abc',
    `javascript:alert(1)//youtu.be/${KEY}`,
    `ftp://youtu.be/${KEY}`,
    'tooshort',
    'toolongtoolong',
    'has space 1',
    '',
    '   ',
    null,
    undefined,
    42,
    {}
  ]) {
    expect(parseYoutubeKey(input)).toBeNull();
  }
});
