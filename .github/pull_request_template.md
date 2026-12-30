## What & why

## Security checklist
- [ ] All new inputs validated with a `.strict()` zod schema
- [ ] New endpoints have `requireAuth` + `requireRole` (deny by default)
- [ ] No secrets, tokens or personal data in code, logs, tests or fixtures (synthetic data only)
- [ ] SQL is parameterised; new tables have RLS / least-privilege grants
- [ ] Security-relevant actions emit an audit event
- [ ] Tests added / updated
