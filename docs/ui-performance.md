# Speed of the project screen

The budget of issue #55, how it is checked, and what was measured.

## Before (2026-12-15)

The app as it was, production build, seven visits, load average 9 to 12.

| Item | Budget | Before |
|---|---|---|
| Gallery usable after opening the project | 2,000 ms | 675 ms |
| Longest task while scrolling the gallery | 50 ms | none over 50 ms |
| Longest task while dragging the compare slider | 50 ms | none over 50 ms |
| First image in the viewer | 150 ms | **398 ms** |
| Layout shift when the sharper image comes in | 0 | 0 (there was one image, at working size) |
| Layout shift while the gallery loads | 0 | 0 |
| Components rendered again outside the assistant's column by a turn of 25 chat events | 0 | **875** |
| Components rendered again outside the parts that show progress, by 14 progress events | 0 | **616** |
| Widest file of a gallery image, against its box | 2 | 1.79 |
