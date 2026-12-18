# Image support

Inkiva stores image references as **standard Markdown**. It does not create a proprietary asset database. A typical image looks like `![Diagram](./assets/diagram.png)`, with its path resolved relative to the Markdown document.

## Insert an image

You can use an image command, type the Markdown syntax, paste an image or its path, or drag an image into the editor. When an image is imported, the configured insertion action determines how its file or URL is handled:

- **Copy to a local folder:** store a new local file and insert a portable relative Markdown path where possible.
- **Keep the original location:** preserve a local path without moving that source image. Absolute paths may work on the current computer but are less portable.
- **Upload:** use an explicitly configured [PicGo uploader](IMAGE_UPLOADER_CONFIGRATION.md) when you want a remote image URL.

Configure these options in **Preferences → Image**. A failed save, paste or drop must not leave a permanent `loading-*` placeholder in your document. Try again after correcting write permissions, the destination directory or the selected source.

## Blocking remote images (privacy mode)

**Preferences → General → Privacy & Security** offers **Block remote images (offline privacy mode)** (key `blockRemoteImages`, off by default). When it is on, Inkiva cancels outbound network requests for remote http(s) images in the main process and renders a lightweight "Remote image blocked" placeholder instead; local images keep rendering normally, and your Markdown source is never modified.

The editor keeps you in control without touching the document:

- **Counted banner**: a top banner reports how many remote images were blocked ("this session only, source unchanged").
- **Allow once per tab**: **Allow remote images for this session** temporarily allows remote images for the current document; blocking resumes when the tab closes, and **Restore blocking** re-blocks immediately.
- **Status bar pill**: dismissing the banner collapses it; the status bar keeps a 🛡 blocked-count pill that reopens the banner.

Exporting interacts with this mode too: see [Export a document](EXPORT.md) for the export-time warning and placeholder behavior.

## Relative asset folders

When relative image placement is enabled, Inkiva can place new images in a folder relative to the document. Common examples are:

- `assets` — a sibling assets directory
- `../assets` — a directory one level above the document
- `.` — the document's current directory
- `assets/123` — a nested directory
- `assets_${filename}` — a name derived from the current document

The destination must be writable. If a saved file needs a relative asset, Inkiva resolves that destination from **that file's directory**, not from the application's working directory. When the document is untitled, a relative image source without a reliable document anchor cannot be resolved: save the Markdown file first or choose an available absolute/local-storage insertion action.

For imported files, Inkiva uses collision-safe creation so repeated pastes of similarly named images do not silently overwrite an existing asset. Configure **Preferences → Image** to choose a paste naming preset or custom template (`${filename}`, `${date}`, `${timestamp}`, `${hash8}`), or enable optional rename prompting on paste. When you rename or move a Markdown document whose matching `.assets` folder has local references, Inkiva can rename the asset folder before atomically updating relative image links. An image reference is inserted only after its file operation succeeds.

## Edit, resize or repair an image

Select an image in the formatted editor to access its existing image controls. Standalone images (`![alt](src "title")`) render their caption below the image when `showImageCaption` is enabled (with optional `fallbackImageCaptionToAlt` in [Preferences](PREFERENCES.md)), and clicking the image or caption opens the 3-field edit popover (**Alt**, **Caption / Title**, and **Link**). In HTML and PDF exports, captioned standalone images serialize semantically as `<figure>` and `<figcaption>`. Depending on the selected image, you can also replace its source using **Choose Image**, or drag the resize control. A missing image can be selected to open the edit/relink tool.

- To **relink** a missing image, select the failed image. In the tested Windows v0.8.0 interface, click its image placeholder, select **Embed Image**, replace the existing relative path and confirm **Embed Image**. Other insertion modes may expose a **Choose Image** control. A failed import leaves the original Markdown intact and provides feedback so you can retry.

![Real Windows v0.8.0 missing-image state showing the Load image failed placeholder and Embed Image replacement controls](../assets/inkiva-image-failure.png)

![Real Windows v0.8.0 image successfully relinked to an existing local file with the updated relative Markdown path](../assets/inkiva-image-relinked.png)

An isolated real-app test changed `![Broken image](./missing.png)` to `![Broken image](./correct.png)`; the image entered `mu-image-success` state and the new Markdown source was saved to disk without a permanent loading placeholder.
- Changing only alt text or title does not require re-importing or duplicating an unchanged local file.
- An in-progress replacement should not overwrite a newer edit made while the image operation was running.
- Switch to **View → Source Code Mode** to inspect or edit the exact `![alt](path)` syntax if the visual preview does not resolve.

Images use the normal Markdown history and save/reopen flow. The editor does **not** automatically crawl or delete unused assets in the background, and **Broken Markdown Links** diagnostics check relative Markdown *document* targets rather than missing images. When you want to reclaim unused local image files intentionally, run **File → Clean Unused Images** (also available via the **Command Palette** and **Links** sidebar): the fail-closed scanner checks both on-disk files and open unsaved tabs, ignores fenced code blocks and dynamic path expressions, skips unreadable files, and moves only explicitly confirmed unused assets to the OS Trash / Recycle Bin.

## Portability and troubleshooting

If an image is visible on one computer but missing on another, inspect its Markdown path, verify the file was included when you copied the document, and prefer a relative `assets/` folder beside your Markdown when sharing files. If you use cloud-uploaded URLs, their availability depends on the chosen external provider.

For Markdown link/backlink behavior, see [Basics](BASICS.md) and [Editing in depth](EDITING.md).

## Edge resize, WebP paste, EXIF stripping, Lightbox redaction & offline OCR (v0.15.0)

- **Drag resize & WebP compression (`BL-061`)**: Drag image edges to resize; optionally compress pasted images to WebP (`imageWebpCompressionEnabled`, `imageWebpCompressionQuality`, `imageWebpCompressionMaxWidth`), localize remote images (SSRF-safe), or convert to Base64.
- **EXIF/GPS auto-stripping (`BL-129`)**: Strip location and camera EXIF metadata cleanly from local assets.
- **Lightbox mosaic/arrow redaction (`BL-110`)**: Double-click an image to open `ImageLightbox`, draw mosaic masks or red-box/arrow annotations, and write back atomically. **Disabled in read-only or encrypted documents.**
- **Native offline OCR capsule (`BL-100`)**: Extract text or fill `alt` descriptions offline via macOS Vision or Windows WinRT. The capsule auto-dismisses after `4000ms` and is **skipped in read-only or encrypted documents**.
- **Vector whiteboard (`.svg`, `BL-117`) & `.assets` archiving (`BL-086`)**: Save `.svg` whiteboards and PDF/media resources into `.assets` with rename protection.
