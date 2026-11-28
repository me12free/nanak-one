-- The HMIS is the system of record and does hold double registrations that share an ID number.
-- They must be imported as they are so the duplicate scan can flag them for a person to review.
DROP INDEX IF EXISTS patients_national_id_bidx_uq;
DROP INDEX IF EXISTS patients_sha_bidx_uq;
CREATE INDEX IF NOT EXISTS patients_national_id_bidx_idx ON patients(national_id_bidx) WHERE national_id_bidx IS NOT NULL;
CREATE INDEX IF NOT EXISTS patients_sha_bidx_idx ON patients(sha_bidx) WHERE sha_bidx IS NOT NULL;
