# EYRA API

Backend foundation for EYRA, a workspace-based personal productivity and business management platform.

## Stack
- Node.js 20+
- Express 5 and TypeScript
- MongoDB Atlas with Mongoose
- Argon2id password hashing
- JWT access tokens and rotating opaque refresh tokens
- Resend-compatible transactional email delivery

## Local setup
1. Copy `.env.example` to `.env`.
2. Set `MONGODB_URI` and a random `JWT_ACCESS_SECRET` of at least 32 characters.
3. Configure `RESEND_API_KEY` and a verified `EMAIL_FROM` before sending real account emails.
4. Run `npm install`.
5. Run `npm run dev`.

The API defaults to port 4000. Health endpoint: `GET /api/v1/health`.

## Authentication endpoints
- `POST /api/v1/auth/register`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/verify-email`
- `POST /api/v1/auth/resend-verification`
- `POST /api/v1/auth/forgot-password`
- `POST /api/v1/auth/reset-password`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout`

Passwords require at least 12 characters. Access tokens are short-lived. Refresh tokens are stored only as SHA-256 hashes and rotated on use; detected reuse revokes the token family. Mobile clients should store tokens in platform-secure storage and send refresh tokens only over HTTPS.

## Account and workspace endpoints
- `GET /api/v1/account/me`
- `PATCH /api/v1/account/me`
- `GET /api/v1/workspaces` — list active memberships
- `POST /api/v1/workspaces` — create a business workspace
- `GET /api/v1/workspaces/current` — requires `x-workspace-id`
- `GET /api/v1/workspaces/members` — requires `x-workspace-id`
- `PATCH /api/v1/workspaces/members/:userId` — owner/admin
- `DELETE /api/v1/workspaces/members/:userId` — owner/admin
- `POST /api/v1/workspaces/invitations` — owner/admin; sends a 7-day invitation
- `POST /api/v1/workspaces/invitations/accept` — authenticated, verified invited account

Workspace selection is client-side: send the selected workspace ID in the `x-workspace-id` header on workspace-scoped requests. The server verifies active membership; a client cannot gain access by changing the header.

## Workspace security
- Business resources must be scoped by `workspaceId` and, where applicable, `shopId`.
- Client-supplied workspace IDs must be checked against active membership.
- Enforce permissions on the server.
- Workspace owner membership cannot be changed or revoked through member-management endpoints.
- Ownership transfer is not implemented yet. Invitation acceptance requires the signed-in account email to match the invitation address.
- Keep the existing M&M Luxe House production backend isolated during EYRA development and migration.

## Current limitations
- Email delivery requires Resend configuration and a verified sender.
- Email verification and password-reset links currently target the configured `APP_URL`; the mobile deep-link/web handling still needs implementation.
- Two-factor authentication, session/device management UI, automated tests, monitoring and deployment configuration are not yet implemented. Workspace invitation email delivery requires the configured Resend sender.
- This code has not yet been built or integration-tested against a live MongoDB instance. Complete testing and security review before production use.
