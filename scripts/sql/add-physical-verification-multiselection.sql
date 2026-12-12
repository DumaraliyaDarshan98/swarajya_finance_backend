-- UAT #61: add Multiselection verification type (safe to re-run)
INSERT IGNORE INTO physical_verification_types (id, name, is_active) VALUES
  ('a1000001-0001-4000-8000-000000000008', 'Multiselection', 1);

INSERT IGNORE INTO physical_verification_sub_categories (id, verification_type_id, name, is_active)
SELECT UUID(), 'a1000001-0001-4000-8000-000000000008', v.name, 1
FROM (
  SELECT 'Combined Selection' AS name
  UNION ALL SELECT 'Multiple Locations'
  UNION ALL SELECT 'Mixed Verification'
) v
WHERE NOT EXISTS (
  SELECT 1
  FROM physical_verification_sub_categories s
  WHERE s.verification_type_id = 'a1000001-0001-4000-8000-000000000008'
    AND s.name = v.name
);
