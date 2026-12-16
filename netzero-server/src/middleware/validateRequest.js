function validateRequest(schemas = {}) {
  return (req, res, next) => {
    const validated = {};
    for (const key of ['params', 'query', 'body']) {
      if (!schemas[key]) continue;
      const { value, error } = schemas[key].validate(req[key], {
        abortEarly: false,
        convert: true,
        allowUnknown: true,
        stripUnknown: true
      });
      if (error) {
        const invalidRequest = new Error(error.details.map((detail) => detail.message).join('; '));
        invalidRequest.statusCode = 400;
        return next(invalidRequest);
      }
      validated[key] = value;
    }
    req.validated = validated;
    next();
  };
}

module.exports = { validateRequest };
