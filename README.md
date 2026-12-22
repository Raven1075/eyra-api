# EYRA API

Backend foundation for EYRA, a workspace-based personal productivity and business management platform.

## Stack
- Node.js 20+
- Express 5 and TypeScript
- MongoDB Atlas with Mongoose
- Zod environment validation
- Helmet, CORS and rate limiting

## Local setup
1. Copy `.env.example` to `.env`.
2. Set `MONGODB_URI` and a random `JWT_ACCESS_SECRET` of at least 32 characters.
3. Run `npm install`.
4. Run `npm run dev`.

The API defaults to port 4000. Health endpoint: `GET /api/v1/health`.

## Workspace security
- Business resources must be scoped by `workspaceId` and, where applicable, `shopId`.
- Client-supplied workspace IDs must be checked against active membership.
- Enforce permissions on the server.
- Keep the existing M&M Luxe House production backend isolated during EYRA development and migration.

## Foundation status
This repository is being initialised. Authentication issuance, refresh-token rotation, verification, password reset, 2FA, automated tests and deployment configuration must be completed before production use.
