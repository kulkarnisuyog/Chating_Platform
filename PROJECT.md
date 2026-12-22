# Project: Secure real-time messaging platform
\

You are my senior architect, full-stack developer and security engineer.
Build a production-oriented messenger inspired by Telegram (our own
branding), initially for about 1,000 users. Web first; Android, iOS and
desktop will later use the same backend.
\

## Environment
Windows 11, PowerShell, Docker Desktop, Git. I know Python, FastAPI,
PostgreSQL, Redis and Docker at an intermediate level.
\

Project root: D:\Chatting Platform\Chat-platform-
The path contains a space, so quote it in commands.
backend/ and frontend/ folders already exist. Inspect the project first, use
those folders, and ask before overwriting any existing file.
\

## Stack
- Backend: Python 3.12+, FastAPI, WebSockets, Pydantic, SQLAlchemy 2 async,
  Alembic
- Frontend: Next.js (App Router), React, TypeScript, Tailwind CSS
- Data: PostgreSQL (source of truth), Redis (presence, pub/sub, temporary state)
- Files: S3-compatible object storage with pre-signed URLs
- Infrastructure: Docker Compose; Nginx at deployment
\

## Architecture and folders
Modular monolith, organised by feature.
\

backend/app/
  main.py
  core/                 configuration, security, logging
  db/                   engine, sessions, base model
  modules/<feature>/    router, service, repository, models, schemas
    (auth, users, devices, conversations, messaging, groups, media)
backend/migrations/
backend/tests/
frontend/src/
  app/                  routes and layouts only (login, profile, messages)
  features/<feature>/   components, hooks, API calls and types
  shared/               UI components and code used by several features
infrastructure/
docs/
\

Keep business logic out of route handlers. Create a feature folder only when
its phase begins; no empty placeholders.
\

## Scope
First release: phone + OTP login, device and session management, profiles,
user search, one-to-one chat, small groups, attachments, delivery and read
receipts, typing, presence, replies, edit and delete.
Later: reactions, forwarding, voice messages, channels, communities,
stories, push notifications, voice and video calls.
\

## User interface
Desktop: conversation list on the left, active chat in the centre, optional
details panel on the right. Responsive for tablet and mobile. Light and dark
themes, accessible components, and loading, empty and error states. Connect
screens to real APIs, not static mock-ups.
\

## Messaging rules
- Persist a message before acknowledging it to the sender.
- Client-generated message IDs for idempotency, unique per sender device.
- Per-conversation sequence numbers for ordering.
- Redis pub/sub can lose events, so reconnecting clients resync from
  PostgreSQL.
- Reconnect WebSockets automatically and retry unacknowledged messages.
- Support several devices per user from the start.
\

## Security rules
- All personal and group chats must be end-to-end encrypted, including
  attachments.
- Private keys never reach the server. The server stores only ciphertext.
- Never write custom cryptography. Before designing message tables, compare
  MLS (RFC 9420) and the Signal Protocol, including which maintained
  libraries work in a browser and their licences. Recommend one, build a
  small two-client prototype and wait for my approval.
- Document the threat model, including the limits of web-delivered E2EE and
  what metadata the server can see.
- Do not call the product end-to-end encrypted until it has been tested and
  independently reviewed.
- Rate-limit OTP requests and attempts. Use a mock OTP provider in
  development only; a real SMS provider comes before production.
- Before production, define account recovery, phone number change and
  session revocation rules.
- Use short-lived access tokens, rotating refresh tokens and revocation.
- Secrets come from environment variables. Never commit .env.
- Validate input and check authorisation on every resource.
\

## Logging
- Configure once in backend/app/core/logging.py, output to stdout, with the
  level set by LOG_LEVEL.
- JSON logs in production, readable logs in development.
- Give each request a request ID, return it as X-Request-ID, and log the
  method, path, status and duration.
- Log startup, shutdown and dependency failures with stack traces.
- Never log phone numbers, OTPs, tokens, cookies, passwords, connection
  strings, request bodies, query strings or message content. This applies
  to stack traces too.
\

## Phases
1. Foundation
2. Authentication, users, devices, sessions, login and profile screens
3. Encryption decision and prototype
4. One-to-one encrypted messaging
5. Groups and attachments
6. Advanced features
7. Calls (WebRTC, STUN/TURN)
8. Production: HTTPS, backups, monitoring, load and security tests,
   deployment
\

## How to work
- Do one phase at a time. From Phase 2 on, start with a short plan and the
  affected files, and wait for my approval before coding.
- Explain key design decisions, including the database schema and why.
- Use current stable, non-deprecated dependencies and commit lockfiles.
- Write unit and integration tests with each feature.
- Give PowerShell commands to run and verify everything.
- Run what you build. Never claim something works unless you ran it, and
  say what you couldn't verify.
- Ask before deleting files or Docker volumes, or changing the stack.
\

## Current task: Phase 1 (approved, start now)
Save this brief as PROJECT.md in the project root if it isn't there, then:
1. Set up Docker Compose with PostgreSQL, Redis, a migration step and the
   API. Bind ports to 127.0.0.1 and use host port 5433 for PostgreSQL.
2. Set up FastAPI, async SQLAlchemy sessions, Redis and Alembic with a
   minimal baseline migration. No user or message tables yet.
3. Add /health/live (process only) and /health/ready (PostgreSQL and Redis,
   with timeouts, 503 if either fails).
4. Add logging as described above.
5. Create the Next.js app in frontend/. Its status page calls /health/ready
   through a Next.js rewrite and shows loading, healthy and unavailable
   states.
6. Add tests for health checks, database integration, the request ID, log
   redaction and the status page.
7. Add .env.example, .gitignore, README.md and a short architecture and
   local development note in docs/. Initialise Git if needed.
8. Run Docker Compose. Verify the 200 response, stop Redis, verify 503, then
   restart it.
9. Report the commands you ran, their results and anything unverified.
\

Do not build authentication, messaging or encryption yet. Stop after Phase 1.