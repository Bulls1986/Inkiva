# Spelling

Inkiva can check spelling as you type and offer corrections from the active dictionary. Spell checking is disabled by default. Enable it in **Preferences → Spelling**, then choose the default language.

![Real Windows v0.8.0 Preferences window on the Spelling page](../assets/inkiva-spelling-settings.png)

## Features

When spell checking is enabled, misspelled words are underlined and the editor's context menu can offer corrections. Use **Change Language** from the spelling commands or click the status-bar language indicator on Windows to manage checked languages. `spellcheckerLanguages` stores enabled BCP-47 language tags for parallel spell checking alongside `spellcheckerLanguage`, with automatic CJK token exemption. On Windows, the 26px status-bar popover supports multi-language selection and shows `.bdic` dictionary readiness; macOS relies on the system's native `NSSpellChecker` language detection.

If you prefer a clean writing surface, enable **Don't underline misspelled words**. Spell checking remains available, but the editor does not draw underlines for detected errors.

## Manage dictionaries

Dictionary availability depends on the spell-checking provider and operating system. On macOS and Windows, install additional system language dictionaries through the operating system's language settings. If a Hunspell dictionary provider is available in the spelling preferences, use its language list to download and activate additional dictionaries; an internet connection may be required.

Right-click a misspelled word to ignore it or add it to the active dictionary when the provider exposes that action.
