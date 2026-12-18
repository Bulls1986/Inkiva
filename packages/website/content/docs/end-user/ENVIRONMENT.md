# Environment

| Name                         | Description                                                 |
| ---------------------------- | ----------------------------------------------------------- |
| `INKIVA_DEBUG`             | Enable debug mode.                                          |
| `INKIVA_DEBUG_KEYBOARD`    | Print more keyboard information when debug mode is enabled. |
| `INKIVA_ERROR_INTERACTION` | Never show the error dialog to report bugs.                 |
| `INKIVA_PANDOC`            | Overwrite the pandoc path.                                  |
| `INKIVA_RIPGREP_PATH`      | Override the bundled ripgrep executable path.               |
| `INKIVA_D2`                | Override the local `d2` CLI executable path.                |
| `INKIVA_PLANTUML`          | Override the local `plantuml` CLI executable path.          |
| `INKIVA_TYPST`             | Override the local `typst` CLI executable path.             |
| `INKIVA_PYTHON`            | Override the Python executable path for opt-in code blocks. |
| `INKIVA_BASH`              | Override the Bash executable path for opt-in code blocks.   |
| `INKIVA_SH`                | Override the `sh` executable path for opt-in code blocks.   |
| `INKIVA_NODE`              | Override the Node.js executable path for opt-in code blocks.|

## Development

| Name                     | Description                                                  |
| ------------------------ | ------------------------------------------------------------ |
| `INKIVA_EXIT_ON_ERROR` | Exit on the first error or exception that occurs.            |
| `INKIVA_IS_STABLE`     | **Please don't use this!** Used to identify stable releases. |
