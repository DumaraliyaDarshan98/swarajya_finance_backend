-- Drop legacy `code` column from physical_verification_types.
-- Safe to re-run: checks are not used; ignore errors if already migrated.

-- Prefer unique name for identity
ALTER TABLE physical_verification_types
  ADD UNIQUE KEY uq_physical_verification_types_name (name);

-- Remove code uniqueness + column
ALTER TABLE physical_verification_types
  DROP INDEX uq_physical_verification_types_code;

ALTER TABLE physical_verification_types
  DROP COLUMN code;
