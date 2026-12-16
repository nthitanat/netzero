-- Apply before enabling CHAT_SURVEY_IDEMPOTENCY_ENABLED.
ALTER TABLE products_survey_response
  ADD COLUMN operation_key binary(32) DEFAULT NULL,
  ADD COLUMN input_hash binary(32) DEFAULT NULL,
  ADD UNIQUE KEY uq_product_survey_operation_key (operation_key),
  ADD KEY idx_product_survey_review (status, created_at);
