jest.mock('../config/database', () => ({ pool: { execute: jest.fn() } }));

const { pool } = require('../config/database');
const CourseCurriculum = require('./CourseCurriculum');

test('a lesson whose section is not in the loaded set is skipped, not thrown on', async () => {
  pool.execute
    .mockResolvedValueOnce([
      [
        {
          id: 1,
          section_key: 'a',
          title_th: 'บท',
          title_en: null,
          duration_label: null,
          sort_order: 1
        }
      ]
    ])
    .mockResolvedValueOnce([
      [
        {
          id: 10,
          section_id: 1,
          lesson_key: 'one',
          lesson_type: 'video',
          is_preview: 1,
          sort_order: 1
        },
        {
          id: 11,
          section_id: 99,
          lesson_key: 'lost',
          lesson_type: 'video',
          is_preview: 0,
          sort_order: 1
        }
      ]
    ]);
  const sections = await CourseCurriculum.listPublished(5);
  expect(sections).toHaveLength(1);
  expect(sections[0].lessons.map((lesson) => lesson.lessonKey)).toEqual(['one']);
});
