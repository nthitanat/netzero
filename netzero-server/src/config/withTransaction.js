function createTransactionRunner(pool) {
  return async function withTransaction(operation) {
    const connection = await pool.getConnection();
    let primaryError;
    let discard = false;
    try {
      await connection.beginTransaction();
      const result = await operation(connection);
      await connection.commit();
      return result;
    } catch (error) {
      primaryError = error;
      try { await connection.rollback(); } catch (rollbackError) {
        error.rollbackError = rollbackError;
        discard = true;
        try { connection.destroy(); } catch (destroyError) { error.destroyError = destroyError; }
      }
      throw error;
    } finally {
      try { if (!discard) await connection.release(); } catch (releaseError) {
        if (primaryError) primaryError.releaseError = releaseError;
        else throw releaseError;
      }
    }
  };
}
module.exports = { createTransactionRunner };
