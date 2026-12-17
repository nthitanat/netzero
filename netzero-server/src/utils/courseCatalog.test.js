const {
  LEVELS,
  DELIVERY_TYPES,
  IMAGE_ROLES,
  LESSON_TYPES,
  COURSE_PUBLIC_ID_PATTERN,
  isCoursePublicId,
  isCourseCategorySlug,
  courseUrlProblem,
  instructorLinkProblem
} = require('./courseCatalog');

const problem = (value) => expect(courseUrlProblem(value)).toEqual(expect.any(String));

test('the constants match the schema enums', () => {
  expect(LEVELS).toEqual(['beginner', 'intermediate', 'advanced']);
  expect(DELIVERY_TYPES).toEqual(['mini', 'local', 'external']);
  expect(IMAGE_ROLES).toEqual(['thumbnail', 'banner', 'video_thumbnail']);
  expect(LESSON_TYPES).toEqual(['video', 'reading', 'quiz']);
  expect(COURSE_PUBLIC_ID_PATTERN).toBeInstanceOf(RegExp);
});

describe('isCoursePublicId', () => {
  test.each(['course-001', 'chulaxl-CXLHUB00003', 'a', 'A1-b2-C3'])('accepts %s', (value) => {
    expect(isCoursePublicId(value)).toBe(true);
  });

  test.each(['', '-a', 'a-', 'a--b', 'a/b', '..', 'a b', 'a_b', 'course-001\n', '\ncourse-001'])(
    'refuses %j',
    (value) => {
      expect(isCoursePublicId(value)).toBe(false);
    }
  );

  test('accepts 80 characters and refuses 81', () => {
    expect(isCoursePublicId('a'.repeat(80))).toBe(true);
    expect(isCoursePublicId('a'.repeat(81))).toBe(false);
  });

  test.each([undefined, null, 1, {}, [], ['course-001']])('refuses the non-string %j', (value) => {
    expect(isCoursePublicId(value)).toBe(false);
  });
});

describe('isCourseCategorySlug', () => {
  test('accepts a community-style slug', () => {
    expect(isCourseCategorySlug('languages')).toBe(true);
    expect(isCourseCategorySlug('climate-action')).toBe(true);
  });

  test.each(['', 'a--b', '-a', 'Languages', 'a/b', '123', 'my', 'languages\n', 'a'.repeat(81)])(
    'refuses %j',
    (value) => {
      expect(isCourseCategorySlug(value)).toBe(false);
    }
  );

  test.each([undefined, null, 1, {}])('refuses the non-string %j', (value) => {
    expect(isCourseCategorySlug(value)).toBe(false);
  });
});

describe('courseUrlProblem', () => {
  test('accepts an https URL', () => {
    expect(courseUrlProblem('https://chulaxlhub.com/courses/CXLHUB00003')).toBeNull();
  });

  test.each([
    ['a tab inside the scheme', 'java\tscript:alert(1)'],
    ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,x'],
    ['http', 'http://example.org'],
    ['credentials', 'https://user:pw@example.org'],
    ['a bare handle', '@handle'],
    ['a leading space', ' https://example.org'],
    ['a trailing newline', 'https://example.org\n'],
    ['an empty string', ''],
    ['a non-string', undefined],
    ['501 characters', `https://example.org/${'a'.repeat(481)}`]
  ])('refuses %s', (_name, value) => {
    problem(value);
  });

  test('accepts exactly 500 characters', () => {
    expect(courseUrlProblem(`https://example.org/${'a'.repeat(480)}`)).toBeNull();
  });
});

describe('instructorLinkProblem', () => {
  const url = 'https://example.org/profile';

  test.each(['website', 'facebook', 'instagram', 'line', 'line_oa', 'youtube', 'tiktok', 'learn_more', 'other'])(
    'accepts the %s kind with an https url',
    (kind) => {
      expect(instructorLinkProblem({ kind, url })).toBeNull();
    }
  );

  test.each(['email', 'phone'])('refuses the %s kind even with an https url', (kind) => {
    expect(instructorLinkProblem({ kind, url })).toEqual(expect.any(String));
  });

  test('refuses unknown kinds', () => {
    expect(instructorLinkProblem({ kind: 'telegram', url })).toEqual(expect.any(String));
    expect(instructorLinkProblem({ kind: undefined, url })).toEqual(expect.any(String));
  });

  test('refuses a LINE handle that is not a URL', () => {
    expect(instructorLinkProblem({ kind: 'line', url: '@handle' })).toEqual(expect.any(String));
  });

  test.each(['http://example.org', 'javascript:alert(1)', 'java\tscript:alert(1)', '', undefined])(
    'refuses the url %j',
    (value) => {
      expect(instructorLinkProblem({ kind: 'website', url: value })).toEqual(expect.any(String));
    }
  );

  test('refuses a missing link', () => {
    expect(instructorLinkProblem(undefined)).toEqual(expect.any(String));
    expect(instructorLinkProblem(null)).toEqual(expect.any(String));
  });
});
