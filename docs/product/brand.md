# SupMail brand

## Name

**SupMail**: one word, with a capital **S** and a capital **M**.

| Right   | Wrong                               |
| ------- | ----------------------------------- |
| SupMail | Supmail, SUPMAIL, Sup Mail, supMail |

Lower case is used only where code needs it: package names (`@supmail/api`), URLs, cookie and metric names.

"Sup" is a casual hello. SupMail is the friendly way to say hello to the right people at the right time.

## Logo

![SupMail logo](../assets/brand/supmail-logo-light.svg)

**Mark.** An envelope that is also a speech bubble. Its flap is drawn as a smile, so the mark says "sup!". The tile is a blue-to-teal gradient, taken from our primary and secondary colours.

**Wordmark.** "SupMail" set in Manrope ExtraBold (800) with tight tracking (−3.5 %), drawn as paths so it looks the same everywhere. "Sup" is in the text colour and "Mail" is in primary blue, so the two capitals stand out.

| File                                       | Use                                  |
| ------------------------------------------ | ------------------------------------ |
| `docs/assets/brand/supmail-mark.svg`       | Favicon, app icon, avatar            |
| `docs/assets/brand/supmail-mark-512.png`   | Places that need a bitmap            |
| `docs/assets/brand/supmail-logo-light.svg` | Mark + wordmark on light backgrounds |
| `docs/assets/brand/supmail-logo-dark.svg`  | Mark + wordmark on dark backgrounds  |
| `apps/web/components/Logo.tsx`             | `Logo` (wordmark), `LogoTile` (mark) |
| `apps/web/app/icon.svg`                    | Browser tab icon                     |

Rules:

- Leave clear space around the mark of at least a quarter of its width.
- The smallest size is 16 px for the mark and 14 px high for the wordmark.
- Do not stretch, recolour, rotate or add effects to the mark. Do not put the wordmark on a busy picture.

## Colours

| Role         | Hex       | Where                            |
| ------------ | --------- | -------------------------------- |
| Primary      | `#2a6bef` | "Mail", buttons, links, tile top |
| Smile        | `#1747c1` | The flap in the mark             |
| Teal         | `#1f8f86` | Tile bottom                      |
| Ink          | `#010715` | Text on light                    |
| Paper        | `#fafafa` | Text on dark                     |
| Mail on dark | `#88b7fd` | "Mail" in the dark logo          |

The full UI colour scale is in `apps/web/app/globals.css`.

## Type

Manrope for everything: the UI, docs pages and the wordmark. The UI uses weights 400–700, and the wordmark uses 800 only.

## Voice

- Short, plain sentences. Say what happened and what to do next.
- Friendly, not cute. "Sup" is in the name, so the copy does not need jokes.
- Never promise inbox placement, reply rates or results. Show only numbers we measured.
- No upgrade, plan or credit wording anywhere: SupMail is free.

Examples:

| Instead of                        | Write                                                                       |
| --------------------------------- | --------------------------------------------------------------------------- |
| "Oops! Something went wrong 😅"   | "Could not save the campaign. Check your connection and try again."         |
| "Boost your reply rates by 300%!" | "Write the first email. You can add follow-ups after."                      |
| "Email failed"                    | "The mail server refused this address (550). It is now on your block list." |
