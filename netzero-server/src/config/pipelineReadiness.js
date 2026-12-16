async function verifyPipelineReadiness({ tx, productImageRetirementEnabled }) {
  try {
    await tx.execute('SELECT organizer_user_id FROM events LIMIT 0');
    const [keys] = await tx.execute(
      'SELECT INDEX_NAME FROM information_schema.STATISTICS ' +
        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_events' AND NON_UNIQUE = 0 " +
        "GROUP BY INDEX_NAME HAVING GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) = 'user_id,event_id'"
    );
    if (!keys.length) throw new Error('Event membership uniqueness is required');
    if (productImageRetirementEnabled) {
      await tx.execute('SELECT delete_after, needs_review FROM product_image_retirements LIMIT 0');
    }
  } catch (cause) {
    const error = new Error('NetZero API storage is not ready', { cause });
    error.code = 'PIPELINE_SCHEMA_NOT_READY';
    throw error;
  }
}

module.exports = { verifyPipelineReadiness };
