# Buttons Capsule

88x31 button grid with glass-effect hover.

## Usage

```html
<drop capsule="buttons">
  <img src="/media/buttons/example.gif" alt="Example" />
</drop>
```

## Features

- Wraps to next row when full (7 per row)
- Hover lifts and scales image
- CSS-only, no JS
- Animated GIFs go in a `<picture>` with a static frame for
  `prefers-reduced-motion: reduce`:

```html
<picture>
  <source
    srcset="/media/buttons/example-static.png"
    media="(prefers-reduced-motion: reduce)"
  />
  <img src="/media/buttons/example.gif" alt="Example" />
</picture>
```
