# FM-Web — Stylized Broadcast 3D Match Preview (Roadmap Spec)

**Date:** 2026-12-27  
**Status:** Approved for Future Milestone (after Milestone 3 merge & EA FC 13-league pyramid expansion)

## Goal
Add an optional client-side **Stylized Broadcast 3D** match preview view inside `MatchDayPage.tsx`, keeping **2D PixiJS v8** as the fast tactical default and letting the manager switch **`2D` | `3D`** seamlessly mid-match over the exact same WebSocket `MatchTickFrame` stream.

## Architecture & Scope
- **Zero Match Engine Changes:** Consumes existing `MatchTickFrame` (`x, y, z, vx, vy, vz` ball physics + 22 player positions/velocities/shirt numbers/hasBall/condition).
- **Zero Extra Server CPU:** Purely client-side WebGL renderer (Three.js recommended for mature camera/shadow/stadium tooling).
- **Visual Style:** Clean stylized broadcast miniature — mowed 3D pitch with lines/goals/nets, stadium bowl/stands/floodlights, directional sunlight + grounded contact shadows, real 3D lob/cross arcs from ball `z` height, kit-colored stylized players oriented along velocity with bob/run cadence, shirt numbers, and subtle rain/wind atmosphere.
- **Camera Switcher:** `Broadcast` (TV side), `Tactical` (elevated wide), `Behind Goal`, and `Ball Cam` (smoothly tracking play).
- **Performance Target:** Smooth 60 fps on laptops and modern phones/tablets over Cloudflare Tunnel / Tailscale with procedural geometry (no heavy external textures or rigged glTF bundles required).
