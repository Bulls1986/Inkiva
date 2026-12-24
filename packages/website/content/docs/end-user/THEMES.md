# Appearances

Inkiva has three focused application appearances: **Inkiva Light**, **Inkiva Dark**, and **Inkiva Paper**. They share the same writing-first design language while adapting surface, contrast, and syntax colors to different environments.

The names below match the labels shown in the **Theme** menu. The appearance IDs are `light`, `dark`, and `paper`.

## Inkiva Light

The default appearance: a clean white editor surface, restrained gray chrome, and Inkiva blue for focus and interaction states.

## Inkiva Dark

A charcoal editor surface with softened contrast, designed for comfortable long sessions without turning the whole interface into a high-contrast panel.

## Inkiva Paper

A warm paper surface with quiet beige chrome and dark ink-colored text, intended for reading and writing in softer ambient light.

## Switching appearances

You can switch appearances in several ways:

1. **Menu**: Open `Theme` and select Inkiva Light, Inkiva Dark, or Inkiva Paper.
2. **Preferences**: Open `Preferences` → `Theme` to preview and select an appearance.
3. **Follow System**: Enable `Follow System Theme` to switch between Inkiva Light and Inkiva Dark with your operating system. Inkiva Paper remains an intentional manual choice.

Markdown styling and application chrome use separate design layers, so the writing surface stays consistent while the application remains calm and legible. Mermaid diagrams adapt automatically to `light`, `dark`, and `paper` appearances for consistent readability in both the editor and exports (`BL-141`). Custom CSS is an optional, explicit override applied after the selected appearance.

The Theme preferences page provides a visual preview of the three built-in appearances:

![Real Windows v0.8.0 Theme preferences with Light, Dark, and Paper previews](../assets/inkiva-settings-theme.png)
