# 2D Graphics Renderer

## Overview

2D hardware-accelerated graphics renderer based on PixiJS, managing stage scene graphs, backgrounds, multi-character sprites, transform animations, and layout positioning.

## Interface

- `GameRenderer`: PixiJS rendering coordinator (`init(containerElement, options)`, `resizeToContainer(container)`, `setResolution(width, height)`, `setBackground(assetIdOrInstr, transition, assetResolver)`, `showCharacter(instr, assetResolver, isProp)`, `hideCharacter(characterId, durationSec)`, `syncStateCatchUp(catchUp, assetResolver, isPropChecker)`, `captureThumbnail(targetWidth, targetHeight)`, `getCurrentBackgroundId()`, `hasCharacter(characterId)`, `destroy()`)
- `resolveCharacterCoordinates(pos, baseWidth, baseHeight)`: Maps named presets (`left`, `center`, `right`) and fractional coordinates to pixel offsets
- `computeTargetScale(scale, scaleX, scaleY, flipX, flipY)`: Resolves compound scale factors and flip inversions
- `computeTargetRotation(rotateDeg)`: Converts degrees to radians
- `EASING_FUNCTIONS`: Standard easing function lookup table (`linear`, `ease_in`, `ease_out`, `ease_in_out`, `bounce`, `elastic`)
- Types: `RendererOptions`, `AssetGraphicResolver`, `CatchUpVisualState`, `CharacterPlacement`, `EasingFunction`

## Invariants

- `showSprite`/`showCharacter` and `syncStateCatchUp` read only `targetId` and `variant`; the removed legacy fields `character`/`sprite` are ignored.
- Unidirectional data flow: Consumes instructions and catch-up states (`CatchUpVisualState`) emitted by the VM; never mutates internal VMState directly.
- Missing asset resiliency: If graphic assets fail to resolve, automatically generates Swiss-style wireframe placeholder textures with asset label text, preventing engine crashes.
- Aspect ratio preservation: Maintains the `baseWidth:baseHeight` aspect ratio (default 1920x1080, set by constructor `{ width, height }` or `setResolution`) through letterbox/pillarbox responsive scaling.
- `setResolution(width, height)`: no-op for the current size; otherwise updates `baseWidth/baseHeight`, calls `app.renderer.resize` when initialized (before `init`, `init` uses the new size), drops size-dependent background placeholder textures (`bg_*`) and clears the current background id so the next `setBackground`/catch-up rebuilds the background at the new size. Sprites are re-laid out by the next catch-up.

## Side Effects

- DOM manipulation: Appends and resizes WebGL canvas in DOM container elements.
- Animation frame scheduling: Invokes `requestAnimationFrame` for sprite and camera transition tweens.
- WebGL context & texture allocations: Allocates and destroys PixiJS textures, sprites, and stage containers.

## Verification

- Run: `pnpm --filter @vn-engine/renderer test`
