# Profiles and search

Use `/onboarding` to claim a username, `/profile` to edit the display name and bio, and `/search` to find people. Search waits for a pause in typing and loads ten results at a time. Select a result to open `/users/{id}`. The browser only renders text returned by the public profile endpoint on that page.

Send a [bearer token](authentication.md) on every request. Missing or invalid authorization returns 401. Responses use no-store. Render user content as plain text.

| Route under `/api/v1/users` | Behavior |
| --- | --- |
| GET `/me` | Returns id, phone_number, username, display_name, bio, is_active and onboarding_required. |
| PATCH `/me` | Submit username and display_name together for first setup. Later edits can change display_name and bio. Returns the updated private profile. |
| GET `/search?q=@ali&limit=20` | Case-insensitive username prefix of 3–32 ASCII letters, digits or literal underscores, optionally prefixed with @. Returns items with id, username and display_name, ordered by username excluding the viewer. Pass next_cursor back as cursor with the same prefix until null. Page size is 1–20. |
| GET `/{user_id}` | UUID lookup returns the same public fields plus bio. Missing, inactive and incomplete accounts all return 404 and never appear in search. |

Search and public lookup require completed onboarding (403 otherwise). Phone numbers are private and cannot be searched.

Usernames are lowercase after normalization and permanent. Use 5–32 ASCII letters, digits or underscores. Taken, reserved or changed usernames return 409. The [database guard](../backend/migrations/versions/0004_username_guard.py) ignores underscores and digits when checking staff names such as admin, support, relay and moderator, including selected prefixes and suffixes. The Frap-E usernames `frape` and `frap_e` are also reserved. This can block legitimate names and cannot catch every lookalike. Display names do not prove authority.

Display names allow up to 64 Unicode code points. Optional bios allow 160 and can be cleared with null or an empty string. These fields and device names require visible single-line text when set. Outer whitespace is trimmed. Control characters and bidirectional formatting controls are rejected. Joiners and non-joiners are preserved in visible text. Invalid fields or extra body properties return 422.

## Per-account quotas

Set positive integers in `.env`. All devices of the same account share rolling windows.

| Action | Short window | Rolling 24 hours |
| --- | --- | --- |
| Search | SEARCH_PER_MINUTE = 30 | SEARCH_PER_DAY = 300 |
| Public profile | LOOKUP_PER_MINUTE = 60 | LOOKUP_PER_DAY = 600 |
| Profile edits including onboarding | PROFILE_EDITS_PER_15M = 10 | — |
| Device renames | DEVICE_RENAMES_PER_15M = 10 | — |

Redis checks all applicable windows atomically per action. Each admitted attempt counts, including additional pages, misses and edits that subsequently fail validation. A blocked request returns 429 with Retry-After in seconds. Losing quota data resets the counts. During a Redis outage these routes return 503. Reading your own profile and [revoking access](devices.md) remain available.
