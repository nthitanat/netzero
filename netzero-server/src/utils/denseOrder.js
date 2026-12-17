const TABLE_NAME = /^[a-z_]+$/;

// One UPDATE that numbers the given ids 1..n in order. Callers validate the id set first; rows
// outside `ids` (or in another community) are left alone. `extraWhere` is a constant fragment.
function denseOrderStatement({ table, communityId, ids, extraWhere = '' }) {
  if (!TABLE_NAME.test(table)) throw new Error('Invalid table name');
  const cases = ids.map(() => 'WHEN ? THEN ?').join(' ');
  const placeholders = ids.map(() => '?').join(', ');
  return {
    sql:
      `UPDATE ${table} SET display_position = CASE id ${cases} END ` +
      `WHERE community_id = ? ${extraWhere} AND id IN (${placeholders})`,
    values: [...ids.flatMap((id, index) => [id, index + 1]), communityId, ...ids]
  };
}

module.exports = { denseOrderStatement };
