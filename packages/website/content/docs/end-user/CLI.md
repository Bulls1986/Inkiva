# Command Line Interface

```
Usage: inkiva [commands] [path ...]

  Available commands:

        --debug                   Enable debug mode
        --safe                    Disable plugins and other user configuration
    -n, --new-window              Open a new window on second-instance
        --user-data-dir           Change the user data directory
        --disable-gpu             Disable GPU hardware acceleration
        --disable-spellcheck      Disable the spell checker for this session
    -v, --verbose                 Be verbose
        --version                 Print version information
    -h, --help                    Print this help message
```

`inkiva` should point to your installation of Inkiva. You can pass a file path with an optional line and column suffix (`file.md:line` or `file.md:line:col`, e.g. `inkiva README.md:42:5`) to open the document and scroll directly to that position; if the target file does not exist, Inkiva falls back safely without crashing. The exact binary location varies by platform. On macOS, you can create a convenient alias like:

```sh
alias inkiva="/Applications/Inkiva.app/Contents/MacOS/Inkiva"
```
