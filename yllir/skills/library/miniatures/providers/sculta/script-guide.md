# Writing model.sculta

For the main agent. Write the script ONLY from the public part of the sheet, the sheet size (`height_mm`, `base_mm`, `base_thickness_mm`) and the starting image (`reference`, read with the Read tool). Never put master-only text in the script. Write it with the Write tool to the `script` path of the first call.

## Units and frame

- Units are mm. Z is up.
- The figure stands on a round base disc: diameter `base_mm`, thickness `base_thickness_mm`.
- The lowest point is exactly z = 0. The total height is exactly `height_mm`.
- The footprint (the larger of the x and y sizes) must be 70% to 105% of `base_mm`. Keep arms and cloaks inside the base diameter.
- The figure is ONE connected solid: every part overlaps the base or another part.
- Primitives are centred on the origin: `cyl(12.5, 2)` spans z -1 to 1. Place a part with `move(x, y, z)`, or put its bottom on z = 0 with `align(z,min,0)`.

## Syntax

- One statement per line: `name = expr | op | op`.
- `#` starts a comment. No `let`, no imports, no file access.
- Primitives: `box(sx,sy,sz)`, `cyl(r,h,segs=32)`, `cone(r0,r1,h,segs=32)` (r0 is the bottom radius, r1 the top), `sphere(r,segs=32)`.
- Operations: `move(x,y,z)`, `rot(rx,ry,rz)`, `scale(sx,sy,sz)`, `align(z,min,0)`, `add(part)`, `cut(part)`, `mirror(x)`.
- The LAST named part is the one exported. Build the parts, then join them: `fig = base | add(part1) | add(part2)`. The script must end with that final part.

## Print rules

- Minimum wall 0.8 mm. Limbs at least 1.2 mm across.
- Avoid overhangs steeper than 45 degrees: use cones that widen downwards; fold wings; hold weapons against the body.
- A simplified, readable silhouette beats detail.
- Proportions come from the starting image.

## Worked example

This example was run through the program (`-u mm --profile print --strict`): it prints OK, is watertight with one component, and measures 25.00 x 25.00 x 29.50 mm. Replace the numbers with the sheet's `base_mm`, `base_thickness_mm` and `height_mm`, and scale the parts to match.

```
# A small humanoid on a 25 mm base, 29.5 mm tall
base = cyl(12.5, 2) | align(z,min,0)
legs = cone(3.0, 2.0, 10, segs=24) | move(0, 0, 7)
torso = cone(4.0, 3.0, 12, segs=24) | move(0, 0, 18)
head = sphere(3.0, segs=24) | move(0, 0, 26.5)
arm = cyl(1.2, 9, segs=16) | move(4.0, 0, 16)
fig = base | add(legs) | add(torso) | add(head) | add(arm)
```

## Error codes

The second call prints `error` and `message`. Correct only what the code names, then run the second call again. At most 3 corrections in total.

| Code | Meaning | What to change |
|---|---|---|
| script-missing | The script is not at the `script` path | Write it there |
| script-error | The program rejected the script | `message` is its error line: fix that line |
| not-closed | Parts do not form one solid | Make each part overlap the base or another part |
| not-on-ground | The lowest point is not z = 0 | Put the bottom on z = 0 (`align(z,min,0)`) |
| wrong-height | The total height is off by more than 5% | Scale or move the parts so the height is `height_mm` |
| wrong-base | The footprint is outside 70% to 105% of `base_mm` | Resize the base disc or the widest part |
| preview-failed, inspect-failed, not-installed, job-missing | Not a script fault | Do not correct the script: use the fallback |
