# Gradient Background Capsule

Flowing gradient background with grain overlay.

## Usage

Add this capsule at the top of your page template:

```html
<drop capsule="gradient-background" data-animated="true"></drop>
```

## Features

- Gradient uses theme's accent color
- Grain overlay for texture
- z-index ensures behind all content
- Full viewport span
- Drifts in ten small steps a second, too fine to see on something this soft
- Settles in place, for the rest of the session, on a machine that can't draw those steps in time or on Firefox without a GPU

## Customization

The gradient uses CSS variables from your theme:

- `--accent-hue`: Controls the base hue of the gradient (defaults to 205)

You can modify the intensity of the grain by adjusting the opacity in the CSS.

## Example

```html
<body>
  <drop capsule="gradient-background" data-animated="true"></drop>
  <drop capsule="header"></drop>
  <!-- Rest of your content -->
</body>
```
