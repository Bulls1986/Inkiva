// Key bindings for Windows.

// NOTE: Avoid `Ctrl+Alt` and `AltGr` shortcuts on Windows because these are used to produce alternative characters.
//       Unlike Linux, `Ctrl+Alt` is an alias to `AltGr` on Windows and will produce alternative characters too.
//       We'll should try bind no keys to `Alt` "modifiers" because there are only a few key bindings available.

const keybindings: Map<string, string> = new Map([
  // MarkText menu on macOS only
  ['mt.hide', ''],
  ['mt.hide-others', ''],

  // File menu
  ['file.new-window', 'Ctrl+N'],
  ['file.new-tab', 'Ctrl+T'],
  ['file.open-file', 'Ctrl+O'],
  ['file.open-folder', ''],
  ['view.workspace-switcher', 'Ctrl+Shift+O'],
  ['file.save', 'Ctrl+S'],
  ['file.save-as', 'Ctrl+Shift+S'],
  ['file.reload-from-disk', ''],
  ['file.move-file', ''],
  ['file.rename-file', ''],
  ['file.print', 'Ctrl+P'],
  ['file.preferences', 'Ctrl+,'],
  ['file.close-tab', 'Ctrl+W'],
  ['file.reopen-closed-tab', 'Ctrl+Shift+T'],
  ['file.close-window', 'Ctrl+Shift+W'],
  ['file.quit', 'Ctrl+Q'],

  // File > Export submenu
  ['file.export-file.pdf', 'Ctrl+Alt+E'],

  // Edit menu
  ['edit.undo', 'Ctrl+Z'],
  ['edit.redo', 'Ctrl+Shift+Z'],
  ['edit.cut', 'Ctrl+X'],
  ['edit.copy', 'Ctrl+C'],
  ['edit.paste', 'Ctrl+V'],
  ['edit.copy-as-rich', 'Ctrl+Shift+C'],
  ['edit.copy-as-plain-text', ''],
  ['edit.copy-as-markdown', ''],
  ['edit.copy-as-html', ''],
  ['edit.paste-as-plaintext', 'Ctrl+Shift+V'],
  ['edit.select-all', 'Ctrl+A'],
  ['edit.duplicate', 'Ctrl+Alt+D'],
  ['edit.create-paragraph', 'Ctrl+Shift+N'],
  ['edit.delete-paragraph', 'Ctrl+Shift+D'],
  ['edit.find', 'Ctrl+F'],
  ['edit.find-next', 'F3'],
  ['edit.find-previous', 'Shift+F3'],
  ['edit.replace', 'Ctrl+R'],
  ['edit.find-in-folder', 'Ctrl+Shift+F'],
  ['edit.screenshot', ''], // macOS only

  // Paragraph menu
  // NOTE: We cannot set a default value for heading size because `Ctrl+Alt` is an alias
  //       to `AltGr` on Windows and `Ctrl+Shift+1` is mapped to the underlying character.
  ['paragraph.heading-1', ''],
  ['paragraph.heading-2', ''],
  ['paragraph.heading-3', ''],
  ['paragraph.heading-4', ''],
  ['paragraph.heading-5', ''],
  ['paragraph.heading-6', ''],
  ['paragraph.upgrade-heading', 'Ctrl+Plus'],
  ['paragraph.degrade-heading', 'Ctrl+-'],
  ['paragraph.bulk-promote-headings', ''],
  ['paragraph.bulk-demote-headings', ''],
  ['paragraph.table', 'Ctrl+Alt+T'],
  ['paragraph.code-fence', 'Ctrl+Shift+K'],
  ['paragraph.quote-block', 'Ctrl+Shift+Q'],
  ['paragraph.math-formula', 'Ctrl+Alt+N'],
  ['paragraph.html-block', 'Ctrl+Alt+H'],
  ['paragraph.order-list', 'Ctrl+G'],
  ['paragraph.bullet-list', 'Ctrl+H'],
  ['paragraph.task-list', 'Ctrl+Alt+X'],
  ['paragraph.loose-list-item', 'Ctrl+Alt+L'],
  ['paragraph.paragraph', 'Ctrl+Shift+0'],
  ['paragraph.horizontal-line', 'Ctrl+Shift+U'],
  ['paragraph.page-break', ''],
  ['paragraph.front-matter', 'Ctrl+Alt+Y'],

  // Format menu
  ['format.strong', 'Ctrl+B'],
  ['format.emphasis', 'Ctrl+I'],
  ['format.underline', 'Ctrl+U'],
  ['format.superscript', ''],
  ['format.subscript', ''],
  ['format.highlight', 'Ctrl+Shift+H'],
  ['format.inline-code', 'Ctrl+`'],
  ['format.inline-math', 'Ctrl+Shift+M'],
  ['format.strike', 'Ctrl+D'],
  ['format.hyperlink', 'Ctrl+K'],
  ['format.image', 'Ctrl+Shift+I'],
  ['format.clear-format', 'Ctrl+Shift+R'],

  // Window menu
  ['window.minimize', 'Ctrl+M'],
  ['window.toggle-always-on-top', ''],
  ['window.zoomIn', ''],
  ['window.zoomOut', ''],
  ['window.toggle-full-screen', 'F11'],

  // View menu
  ['view.command-palette', 'Ctrl+Shift+P'],
  ['view.source-code-mode', 'Ctrl+E'],
  ['view.typewriter-mode', 'Ctrl+Shift+G'],
  ['view.focus-mode', 'Ctrl+Shift+J'],
  ['view.toggle-read-only', ''],
  ['view.toggle-sidebar', 'Ctrl+J'],
  ['view.toggle-split-editor', 'Ctrl+Shift+\\'],
  ['view.toggle-toc', ''],
  ['view.pin-outline-right', ''],
  ['view.toggle-tabbar', 'Ctrl+Shift+B'],
  ['view.toggle-statusbar', ''],
  ['view.toggle-section-fold', 'Ctrl+['],
  ['view.fold-all', 'Ctrl+Alt+Shift+['],
  ['view.unfold-all', 'Ctrl+Alt+Shift+]'],
  ['view.navigate-back', 'Alt+Left'],
  ['view.navigate-forward', 'Alt+Right'],
  ['view.toggle-dev-tools', 'Ctrl+Alt+I'],
  ['view.dev-reload', 'Ctrl+F5'],
  ['view.reload-images', 'F5'],

  // ======== Not included in application menu ========================
  ['tabs.cycleForward', 'Ctrl+Tab'],
  ['tabs.cycleBackward', 'Ctrl+Shift+Tab'],
  ['tabs.switchToLeft', 'Ctrl+PageUp'],
  ['tabs.switchToRight', 'Ctrl+PageDown'],
  ['tabs.switchToFirst', 'Ctrl+1'],
  ['tabs.switchToSecond', 'Ctrl+2'],
  ['tabs.switchToThird', 'Ctrl+3'],
  ['tabs.switchToFourth', 'Ctrl+4'],
  ['tabs.switchToFifth', 'Ctrl+5'],
  ['tabs.switchToSixth', 'Ctrl+6'],
  ['tabs.switchToSeventh', 'Ctrl+7'],
  ['tabs.switchToEighth', 'Ctrl+8'],
  ['tabs.switchToNinth', 'Ctrl+9'],
  ['tabs.switchToTenth', 'Ctrl+0'],
  ['file.quick-open', 'Ctrl+P']
])

export default keybindings
