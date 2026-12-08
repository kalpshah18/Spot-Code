# Spot Code brand

Tagline: **Code it. Learn it.**

| Token | Hex | Used for |
|---|---|---|
| `--spot-cream` | `#F0EFE0` | Icon background |
| `--spot-cyan` | `#83D7EA` | Chevrons on dark themes (navy is too dark there) |
| `--spot-blue` | `#4688BD` | The dot |
| `--spot-navy` | `#304B8E` | Chevrons on light themes, marketplace banner |
| `--spot-ring` | `#A5C0D4` | The ring (sampled from the logo; not in the four-colour palette) |

Palette source: colorhunt.co/palette/f0efe083d7ea4688bd304b8e. The tokens are defined in
`roo-code/webview-ui/src/index.css`; everything else in the UI follows the user's VS Code theme.

## Files

- `spot-icon.svg`: square icon on cream (source of `roo-code/src/assets/icons/icon.png`, 128 px).
- `spot-mark.svg`: the mark alone, transparent background.
- `spot-mark-light.svg`, `spot-mark-dark.svg`: square variants for light and dark themes (sources of `panel_light.png`, `panel_dark.png`, 30 px).
- `roo-code/src/assets/icons/icon.svg`: one-colour activity-bar icon (VS Code tints it with the theme).

These SVGs are a redraw of the supplied logo PNGs. The wordmark ("Spot-Code" with the tagline) is not redrawn; add the
original files here when available.
