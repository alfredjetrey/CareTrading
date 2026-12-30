-- =============================================================================
-- 006 - Single sign-on (OpenID Connect) identities
-- A user is EITHER local (password) OR federated (issuer + subject from the
-- identity provider). Federated users never have a password here, and no
-- e-mail address is stored (data minimisation, PIPEDA principle 4.4).
-- =============================================================================
ALTER TABLE auth.users
  ADD COLUMN identity_provider text NOT NULL DEFAULT 'local' CHECK (identity_provider IN ('local', 'oidc')),
  ADD COLUMN external_issuer   text,
  ADD COLUMN external_subject  text,
  ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE auth.users ADD CONSTRAINT users_identity_shape CHECK (
  (identity_provider = 'local' AND password_hash IS NOT NULL AND external_issuer IS NULL AND external_subject IS NULL)
  OR (identity_provider = 'oidc' AND password_hash IS NULL AND external_issuer IS NOT NULL AND external_subject IS NOT NULL)
);

-- One account per (issuer, subject). Accounts are never matched by username or
-- e-mail, which would allow account takeover.
CREATE UNIQUE INDEX users_external_identity_uq ON auth.users (external_issuer, external_subject)
  WHERE identity_provider = 'oidc';
