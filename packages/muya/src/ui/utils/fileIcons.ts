import '@marktext/file-icons/build/index.css';

interface IFileIcon {
    getClass: (colourMode?: number, asObject?: boolean) => string;
}

interface IFileIcons {
    matchName: (name: string) => IFileIcon | null;
    matchLanguage: (lang: string) => IFileIcon | null;
}

// The ~260 KB icon dataset ships as a lazy chunk (mirrors the desktop-side
// `sideBar/icon.vue` loader): language pickers render without an icon until it
// resolves, then swap the class in on the next render.
let fileIcons: IFileIcons | null = null;

void Promise.all([
    import('@marktext/file-icons'),
    import('@marktext/file-icons/build/index.css'),
]).then(([icons]) => {
    fileIcons = icons.default;
});

export function getClassByLanguage(lang: string): string | null {
    if (!fileIcons)
        return null;
    const icon = fileIcons.matchLanguage(lang);
    return icon
        ? icon.getClass(0, false)
        : null;
}

export function getClassByName(name: string): string | null {
    if (!fileIcons)
        return null;
    const icon = fileIcons.matchName(name);
    return icon
        ? icon.getClass(0, false)
        : null;
}
