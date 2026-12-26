# Icons

## Kupa Code

`kupa/kupa-icon.svg` is the source of the Kupa Code icon. Every PNG and ICO in `kupa/`, and the copies in `apps/web/public`, are generated from it. Edit the SVG, then run `vp run icons:export` from the repository root. `vp run icons:check` compares the files without changing them.

`kupa/kupa-icon-small.svg` has the same shapes moved onto whole pixels. It draws everything up to 32 px, where the full icon turns blurry, and the logo inside the app. Change both files together.

`apps/web/src/components/KupaMark.tsx` is the one-color version for tool rows.

## iOS

The mobile apps are not part of a Kupa Code release and still use the upstream icons. Their Icon Composer projects are `dev/app-icon.icon`, `nightly/app-icon.icon` and `prod/app-icon.icon`. `vp run icons:export:ios` exports them.

Exporting requires Icon Composer 2 or newer on macOS. The script selects the newest compatible exporter from Xcode or a standalone Icon Composer installation and pins design generation 26. Set `ICON_COMPOSER_TOOL` to the full path of `Icon Composer.app/Contents/Executables/ictool` to override automatic discovery.

## Android launcher artwork

Android masks the central 72dp of a 108dp adaptive canvas, so the Icon Composer exports cannot be
used directly: their rounded-square silhouette gets framed again and the wordmark is cropped. The
Android artwork is instead rendered from the same Icon Composer SVG sources by
`vp run icons:export:android`:

- `apps/mobile/assets/android-icon-foreground.png` and `android-icon-mark.png`: the shared
  transparent wordmark, sized to stay inside the safe zone for both the adaptive foreground and
  Android's monochrome themed icon
- `apps/mobile/assets/android-icon-background-dev.png` and `-nightly.png`: full-bleed variant
  artwork (blueprint grid and annotations; night sky and clouds). Production uses a solid color.

Rerun the export after changing a layer SVG.
