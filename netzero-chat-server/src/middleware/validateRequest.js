function validateRequest(schemas) {
  return function validateInput(req, res, next) {
    try {
      const validated = { ...req.validated };
      for (const [location, schema] of Object.entries(schemas)) {
        validated[location] = schema(req[location]);
      }
      req.validated = validated;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { validateRequest };
