async function verifyPipelineReadiness({ tx, imageRetirementEnabled }) {
  try {
    await tx.execute('SELECT organizer_user_id FROM events LIMIT 0');
    const [keys] = await tx.execute(
      'SELECT INDEX_NAME FROM information_schema.STATISTICS ' +
        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_events' AND NON_UNIQUE = 0 " +
        "GROUP BY INDEX_NAME HAVING GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) = 'user_id,event_id'"
    );
    if (!keys.length) throw new Error('Event membership uniqueness is required');
    await tx.execute('SELECT community_id FROM products LIMIT 0');
    await tx.execute('SELECT community_id FROM events LIMIT 0');
    await tx.execute('SELECT slug FROM communities LIMIT 0');
    await tx.execute('SELECT added_by, photo_image_id FROM community_members LIMIT 0');
    await tx.execute('SELECT tagline_th FROM community_profiles LIMIT 0');
    await tx.execute('SELECT relative_path FROM community_images LIMIT 0');
    await tx.execute('SELECT period_label FROM community_timeline_items LIMIT 0');
    await tx.execute('SELECT video_key FROM community_videos LIMIT 0');
    await tx.execute('SELECT kind FROM community_links LIMIT 0');
    await tx.execute(
      'SELECT price_on_request, price_note_th, unit_th, materials_th, certifications ' +
        'FROM products LIMIT 0'
    );
    await tx.execute('SELECT unit_en FROM product_glocal_listings LIMIT 0');
    await tx.execute('SELECT slug FROM course_categories LIMIT 0');
    await tx.execute('SELECT public_id FROM courses LIMIT 0');
    await tx.execute('SELECT relative_path FROM course_images LIMIT 0');
    await tx.execute('SELECT banner_image_id FROM course_details LIMIT 0');
    await tx.execute('SELECT language_code FROM course_languages LIMIT 0');
    await tx.execute('SELECT section_key FROM course_sections LIMIT 0');
    await tx.execute('SELECT lesson_key FROM course_lessons LIMIT 0');
    await tx.execute('SELECT content_type FROM course_lesson_contents LIMIT 0');
    await tx.execute('SELECT video_key FROM course_mini_contents LIMIT 0');
    await tx.execute('SELECT display_name, contact_line_id FROM line_account_links LIMIT 0');
    await tx.execute('SELECT copied_contact_fields FROM line_link_changes LIMIT 0');
    if (imageRetirementEnabled) {
      await tx.execute(
        'SELECT resource, resource_id, delete_after, needs_review FROM image_retirements LIMIT 0'
      );
    }
  } catch (cause) {
    const error = new Error('NetZero API storage is not ready', { cause });
    error.code = 'PIPELINE_SCHEMA_NOT_READY';
    throw error;
  }
}

module.exports = { verifyPipelineReadiness };
